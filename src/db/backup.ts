import { db } from './schema';
import { sanitizeSettingsForBackup, type SafeBackupSettings } from './pure';
import type {
  AppSettings,
  DailyLog,
  PracticeSession,
  UserWordProgress,
  Wordbook,
  WordItem,
} from '../types';

export { sanitizeSettingsForBackup };

export interface LexiFlowBackupPayload {
  schemaVersion: 1;
  appName: 'Remory' | 'LexiFlow';
  exportedAt: string;
  settings: SafeBackupSettings;
  customWordbooks: Wordbook[];
  customWords: WordItem[];
  userWordProgress: UserWordProgress[];
  dailyLogs: DailyLog[];
  practiceSessions: PracticeSession[];
}

export async function exportBackupData(settings: AppSettings): Promise<LexiFlowBackupPayload> {
  const allWordbooks = await db.wordbooks.toArray();
  const customWordbooks = allWordbooks.filter((b) => !b.isBuiltin);
  const customBookIds = new Set(customWordbooks.map((b) => b.id));
  const allWords = await db.words.toArray();
  const customWords = allWords.filter((w) => customBookIds.has(w.wordbookId));
  const userWordProgress = await db.userWordProgress.toArray();
  const dailyLogs = await db.dailyLogs.toArray();
  const practiceSessions = await db.practiceSessions.toArray();

  return {
    schemaVersion: 1,
    appName: 'Remory',
    exportedAt: new Date().toISOString(),
    settings: sanitizeSettingsForBackup(settings),
    customWordbooks,
    customWords,
    userWordProgress,
    dailyLogs,
    practiceSessions,
  };
}

export async function importBackupData(
  rawJson: string,
  mergeMode: 'merge' | 'replace' = 'merge'
): Promise<{
  progressCount: number;
  dailyLogCount: number;
  sessionCount: number;
  customWordbookCount: number;
  safeSettings?: LexiFlowBackupPayload['settings'];
}> {
  const parsed = JSON.parse(rawJson) as Partial<LexiFlowBackupPayload>;
  if (
    (parsed.appName !== 'Remory' && parsed.appName !== 'LexiFlow') ||
    parsed.schemaVersion !== 1
  ) {
    throw new Error('无效的 Remory 备份文件格式');
  }

  const customWordbooks = Array.isArray(parsed.customWordbooks) ? parsed.customWordbooks : [];
  const customWords = Array.isArray(parsed.customWords) ? parsed.customWords : [];
  const userWordProgress = Array.isArray(parsed.userWordProgress) ? parsed.userWordProgress : [];
  const dailyLogs = Array.isArray(parsed.dailyLogs) ? parsed.dailyLogs : [];
  const practiceSessions = Array.isArray(parsed.practiceSessions) ? parsed.practiceSessions : [];

  await db.transaction(
    'rw',
    [db.wordbooks, db.words, db.userWordProgress, db.dailyLogs, db.practiceSessions],
    async () => {
      if (mergeMode === 'replace') {
        await db.userWordProgress.clear();
        await db.dailyLogs.clear();
        await db.practiceSessions.clear();
        const existingCustom = await db.wordbooks.filter((b) => !b.isBuiltin).toArray();
        for (const b of existingCustom) {
          await db.words.where('wordbookId').equals(b.id).delete();
          await db.wordbooks.delete(b.id);
        }
      }

      if (customWordbooks.length > 0) await db.wordbooks.bulkPut(customWordbooks);
      if (customWords.length > 0) await db.words.bulkPut(customWords);
      if (userWordProgress.length > 0) await db.userWordProgress.bulkPut(userWordProgress);
      if (dailyLogs.length > 0) await db.dailyLogs.bulkPut(dailyLogs);
      if (practiceSessions.length > 0) await db.practiceSessions.bulkPut(practiceSessions);
    }
  );

  return {
    progressCount: userWordProgress.length,
    dailyLogCount: dailyLogs.length,
    sessionCount: practiceSessions.length,
    customWordbookCount: customWordbooks.length,
    safeSettings: parsed.settings,
  };
}
