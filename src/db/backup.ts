import { db } from './schema';
import { sanitizeSettingsForBackup, type SafeBackupSettings } from './pure';
import type {
  AppSettings,
  DailyLog,
  PhraseUnit,
  PracticeSession,
  SpeakingSession,
  UserPhraseProgress,
  UserWordProgress,
  Wordbook,
  WordItem,
} from '../types';

export { sanitizeSettingsForBackup };

export interface LexiFlowBackupPayload {
  schemaVersion: 1 | 2;
  appName: 'Remory' | 'LexiFlow';
  exportedAt: string;
  settings: SafeBackupSettings;
  customWordbooks: Wordbook[];
  customWords: WordItem[];
  userWordProgress: UserWordProgress[];
  dailyLogs: DailyLog[];
  practiceSessions: PracticeSession[];
  customPhraseUnits?: PhraseUnit[];
  phraseProgress?: UserPhraseProgress[];
  speakingSessions?: SpeakingSession[];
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
  const allPhraseUnits = await db.phraseUnits.toArray();
  const customPhraseUnits = allPhraseUnits.filter((u) => !u.isBuiltin);
  const phraseProgress = await db.phraseProgress.toArray();
  const speakingSessions = await db.speakingSessions.toArray();

  return {
    schemaVersion: 2,
    appName: 'Remory',
    exportedAt: new Date().toISOString(),
    settings: sanitizeSettingsForBackup(settings),
    customWordbooks,
    customWords,
    userWordProgress,
    dailyLogs,
    practiceSessions,
    customPhraseUnits,
    phraseProgress,
    speakingSessions,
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
    (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2)
  ) {
    throw new Error('无效的 Remory 备份文件格式');
  }

  const customWordbooks = Array.isArray(parsed.customWordbooks) ? parsed.customWordbooks : [];
  const customWords = Array.isArray(parsed.customWords) ? parsed.customWords : [];
  const userWordProgress = Array.isArray(parsed.userWordProgress) ? parsed.userWordProgress : [];
  const dailyLogs = Array.isArray(parsed.dailyLogs) ? parsed.dailyLogs : [];
  const practiceSessions = Array.isArray(parsed.practiceSessions) ? parsed.practiceSessions : [];
  const customPhraseUnits = Array.isArray(parsed.customPhraseUnits) ? parsed.customPhraseUnits : [];
  const phraseProgress = Array.isArray(parsed.phraseProgress) ? parsed.phraseProgress : [];
  const speakingSessions = Array.isArray(parsed.speakingSessions) ? parsed.speakingSessions : [];

  await db.transaction(
    'rw',
    [
      db.wordbooks,
      db.words,
      db.userWordProgress,
      db.dailyLogs,
      db.practiceSessions,
      db.phraseUnits,
      db.phraseProgress,
      db.speakingSessions,
    ],
    async () => {
      if (mergeMode === 'replace') {
        await db.userWordProgress.clear();
        await db.dailyLogs.clear();
        await db.practiceSessions.clear();
        await db.phraseProgress.clear();
        await db.speakingSessions.clear();
        const existingCustom = await db.wordbooks.filter((b) => !b.isBuiltin).toArray();
        for (const b of existingCustom) {
          await db.words.where('wordbookId').equals(b.id).delete();
          await db.wordbooks.delete(b.id);
        }
        const existingCustomUnits = await db.phraseUnits.filter((u) => !u.isBuiltin).toArray();
        for (const u of existingCustomUnits) {
          await db.phraseUnits.delete(u.id);
        }
      }

      if (customWordbooks.length > 0) await db.wordbooks.bulkPut(customWordbooks);
      if (customWords.length > 0) await db.words.bulkPut(customWords);
      if (userWordProgress.length > 0) await db.userWordProgress.bulkPut(userWordProgress);
      if (dailyLogs.length > 0) await db.dailyLogs.bulkPut(dailyLogs);
      if (practiceSessions.length > 0) await db.practiceSessions.bulkPut(practiceSessions);
      if (customPhraseUnits.length > 0) await db.phraseUnits.bulkPut(customPhraseUnits);
      if (phraseProgress.length > 0) await db.phraseProgress.bulkPut(phraseProgress);
      if (speakingSessions.length > 0) await db.speakingSessions.bulkPut(speakingSessions);
    }
  );

  return {
    progressCount: userWordProgress.length + phraseProgress.length,
    dailyLogCount: dailyLogs.length,
    sessionCount: practiceSessions.length + speakingSessions.length,
    customWordbookCount: customWordbooks.length,
    safeSettings: parsed.settings,
  };
}
