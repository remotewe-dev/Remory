import {
  CLOUD_WORDBOOK_CATALOG,
  downloadAndInstallCloudWordbook,
} from '../db/cloudWordbooks';
import { sanitizeSettingsForBackup, type SafeBackupSettings } from '../db/pure';
import { db } from '../db/schema';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type {
  AppSettings,
  CloudSyncConfig,
  DailyLog,
  FoundationLesson,
  FoundationLessonProgress,
  PhraseUnit,
  PracticeSession,
  SpeakingSession,
  UserPhraseProgress,
  UserWordProgress,
  Wordbook,
  WordItem,
} from '../types';
import { getLocalDateKey } from '../utils/date';
import { isNativeApp, nativeAwareFetch } from '../utils/platform';

const DEFAULT_NATIVE_SYNC_ENDPOINT = 'https://remory.dpdns.org/api/sync';
const STUDY_CHECKPOINT_KEY = 'remory-study-session-v1';
const FOUNDATION_PROGRESS_KEY = 'remory-foundation-progress-v1';
const CUSTOM_FOUNDATION_LESSONS_KEY = 'remory-foundation-custom-v1';
const SYNC_TOMBSTONES_KEY = 'remory-sync-tombstones-v1';
const MAX_TOMBSTONES = 500;
const CLOUD_BOOK_IDS = new Set(CLOUD_WORDBOOK_CATALOG.map((b) => b.id));

export type DeletableCollectionKey =
  | 'practiceSessions'
  | 'speakingSessions'
  | 'customWordbooks'
  | 'customPhraseUnits'
  | 'customFoundationLessons';

export type SyncTombstoneMap = Record<string, number>;

function normalizeTombstoneMap(raw?: SyncTombstoneMap | null): SyncTombstoneMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw).filter(
    ([key, ts]) => typeof key === 'string' && key.includes(':') && typeof ts === 'number' && ts > 0
  );
  // Keep the most recent tombstones if map ever grows large, then sort keys for stable signatures
  entries.sort((a, b) => b[1] - a[1]);
  const trimmed = entries.slice(0, MAX_TOMBSTONES);
  trimmed.sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(trimmed);
}

export function readLocalTombstones(): SyncTombstoneMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SYNC_TOMBSTONES_KEY);
    if (!raw) return {};
    return normalizeTombstoneMap(JSON.parse(raw) as SyncTombstoneMap);
  } catch {
    return {};
  }
}

function writeLocalTombstones(map: SyncTombstoneMap): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeTombstoneMap(map);
    window.localStorage.setItem(SYNC_TOMBSTONES_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors
  }
}

function mergeTombstones(
  localMap?: SyncTombstoneMap,
  remoteMap?: SyncTombstoneMap
): SyncTombstoneMap {
  const combined: SyncTombstoneMap = {};
  for (const [k, ts] of Object.entries(localMap ?? {})) {
    if (typeof ts === 'number' && ts > 0) combined[k] = ts;
  }
  for (const [k, ts] of Object.entries(remoteMap ?? {})) {
    if (typeof ts === 'number' && ts > 0) {
      combined[k] = Math.max(combined[k] ?? 0, ts);
    }
  }
  return normalizeTombstoneMap(combined);
}

function isRecordDeleted(
  tombstones: SyncTombstoneMap,
  collection: DeletableCollectionKey,
  id: string,
  itemCreatedAt?: number
): boolean {
  const deletedAt = tombstones[`${collection}:${id}`];
  return typeof deletedAt === 'number' && deletedAt >= (itemCreatedAt ?? 0);
}

export function recordSyncDeletions(
  collection: DeletableCollectionKey,
  ids: string[]
): void {
  if (ids.length === 0) return;
  const now = Date.now();
  const map = readLocalTombstones();
  let changed = false;
  for (const id of ids) {
    const clean = id.trim();
    if (!clean) continue;
    map[`${collection}:${clean}`] = now;
    changed = true;
  }
  if (changed) {
    writeLocalTombstones(map);
    scheduleAutoSync(1200);
  }
}

export interface CloudSyncPayload {
  schemaVersion: 3;
  appName: 'Remory';
  exportedAt: string;
  settingsUpdatedAt: number;
  settings: SafeBackupSettings;
  installedCloudWordbookIds: string[];
  customWordbooks: Wordbook[];
  customWords: WordItem[];
  userWordProgress: UserWordProgress[];
  dailyLogs: DailyLog[];
  practiceSessions: PracticeSession[];
  customPhraseUnits: PhraseUnit[];
  phraseProgress: UserPhraseProgress[];
  speakingSessions: SpeakingSession[];
  foundationProgress?: Record<string, FoundationLessonProgress>;
  customFoundationLessons?: FoundationLesson[];
  deletedRecords?: SyncTombstoneMap;
  studyCheckpoint?: string | null;
}

export interface CloudSyncResult {
  status: 'pushed' | 'merged_and_pushed' | 'pulled' | 'up_to_date';
  wordProgressCount: number;
  dailyLogCount: number;
  revision: number;
  syncedAt: number;
}

export function resolveSyncEndpoint(config: CloudSyncConfig): string {
  const custom = (config.endpointUrl || '').trim().replace(/\/+$/, '');
  if (custom) {
    return custom.endsWith('/api/sync') ? custom : `${custom}/api/sync`;
  }
  return isNativeApp() ? DEFAULT_NATIVE_SYNC_ENDPOINT : '/api/sync';
}

export function generateSyncPassphrase(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `remory-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function assertWebCrypto(): SubtleCrypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('当前环境不支持端到端加密（请使用 HTTPS 网址打开 Remory）');
  }
  return crypto.subtle;
}

async function sha256Hex(text: string): Promise<string> {
  const subtle = assertWebCrypto();
  const data = new TextEncoder().encode(text);
  const digest = await subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function deriveVaultCredentials(passphrase: string): Promise<{
  vaultId: string;
  authHash: string;
  aesKey: CryptoKey;
}> {
  const clean = passphrase.trim();
  if (clean.length < 6) {
    throw new Error('同步口令至少需要 6 个字符');
  }
  const subtle = assertWebCrypto();
  const [vaultId, authHash] = await Promise.all([
    sha256Hex(`remory-sync-vault-v1:${clean}`),
    sha256Hex(`remory-sync-auth-v1:${clean}`),
  ]);

  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(clean),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode('remory-e2e-salt-v1'),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  return { vaultId, authHash, aesKey };
}

async function encryptSyncPayload(
  payload: CloudSyncPayload,
  aesKey: CryptoKey
): Promise<{ iv: string; ciphertext: string }> {
  const subtle = assertWebCrypto();
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);
  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptSyncPayload(
  ivB64: string,
  cipherB64: string,
  aesKey: CryptoKey
): Promise<CloudSyncPayload> {
  const subtle = assertWebCrypto();
  try {
    const iv = base64ToBytes(ivB64);
    const cipherBytes = base64ToBytes(cipherB64);
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      aesKey,
      cipherBytes.buffer as ArrayBuffer
    );
    const text = new TextDecoder().decode(plainBuf);
    const parsed = JSON.parse(text) as CloudSyncPayload;
    if (!parsed || parsed.appName !== 'Remory') {
      throw new Error('云端数据结构异常');
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.message.includes('云端数据结构')) {
      throw err;
    }
    throw new Error('同步口令不匹配，无法解密云端数据（请确认手机和电脑口令完全一致）');
  }
}

async function collectLocalSyncPayload(settings: AppSettings): Promise<CloudSyncPayload> {
  const [
    allWordbooks,
    userWordProgress,
    dailyLogs,
    practiceSessions,
    allPhraseUnits,
    phraseProgress,
    speakingSessions,
  ] = await Promise.all([
    db.wordbooks.toArray(),
    db.userWordProgress.toArray(),
    db.dailyLogs.toArray(),
    db.practiceSessions.toArray(),
    db.phraseUnits.toArray(),
    db.phraseProgress.toArray(),
    db.speakingSessions.toArray(),
  ]);

  const installedCloudWordbookIds: string[] = [];
  const customWordbooks: Wordbook[] = [];

  for (const book of allWordbooks) {
    if (CLOUD_BOOK_IDS.has(book.id)) {
      if (book.totalWords > 100) {
        installedCloudWordbookIds.push(book.id);
      }
    } else if (!book.isBuiltin) {
      customWordbooks.push(book);
    }
  }

  const customBookIds = new Set(customWordbooks.map((b) => b.id));
  const customWords =
    customBookIds.size > 0
      ? (await db.words.toArray()).filter((w) => customBookIds.has(w.wordbookId))
      : [];

  const customPhraseUnits = allPhraseUnits.filter((u) => !u.isBuiltin);

  let studyCheckpoint: string | null = null;
  let foundationProgress: Record<string, FoundationLessonProgress> = {};
  let customFoundationLessons: FoundationLesson[] = [];
  if (typeof window !== 'undefined') {
    try {
      studyCheckpoint = window.localStorage.getItem(STUDY_CHECKPOINT_KEY);
    } catch {
      studyCheckpoint = null;
    }
    try {
      const rawFoundation = window.localStorage.getItem(FOUNDATION_PROGRESS_KEY);
      if (rawFoundation) {
        const parsed = JSON.parse(rawFoundation) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const entries = Object.entries(parsed as Record<string, FoundationLessonProgress>).sort(
            ([a], [b]) => a.localeCompare(b)
          );
          foundationProgress = Object.fromEntries(entries);
        }
      }
    } catch {
      foundationProgress = {};
    }
    try {
      const rawCustomLessons = window.localStorage.getItem(CUSTOM_FOUNDATION_LESSONS_KEY);
      if (rawCustomLessons) {
        const parsed = JSON.parse(rawCustomLessons) as unknown;
        if (Array.isArray(parsed)) {
          customFoundationLessons = (parsed as FoundationLesson[])
            .filter((l) => l && typeof l.id === 'string')
            .sort((a, b) => a.id.localeCompare(b.id));
        }
      }
    } catch {
      customFoundationLessons = [];
    }
  }

  return {
    schemaVersion: 3,
    appName: 'Remory',
    exportedAt: new Date().toISOString(),
    settingsUpdatedAt: settings.settingsUpdatedAt ?? 0,
    settings: sanitizeSettingsForBackup(settings),
    installedCloudWordbookIds: Array.from(new Set(installedCloudWordbookIds)).sort(),
    customWordbooks: [...customWordbooks].sort((a, b) => a.id.localeCompare(b.id)),
    customWords: [...customWords].sort((a, b) => a.id.localeCompare(b.id)),
    userWordProgress: [...userWordProgress].sort((a, b) => a.wordKey.localeCompare(b.wordKey)),
    dailyLogs: [...dailyLogs].sort((a, b) => a.date.localeCompare(b.date)),
    practiceSessions: [...practiceSessions].sort((a, b) => a.id.localeCompare(b.id)),
    customPhraseUnits: [...customPhraseUnits].sort((a, b) => a.id.localeCompare(b.id)),
    phraseProgress: [...phraseProgress].sort((a, b) => a.phraseId.localeCompare(b.phraseId)),
    speakingSessions: [...speakingSessions].sort((a, b) => a.id.localeCompare(b.id)),
    foundationProgress,
    customFoundationLessons,
    deletedRecords: readLocalTombstones(),
    studyCheckpoint,
  };
}

function mergeProgressRecord<
  T extends { lastReviewedAt?: number; firstLearnedDate?: string; fsrsCard: { reps: number } },
>(a: T, b: T): T {
  const aTime = a.lastReviewedAt ?? 0;
  const bTime = b.lastReviewedAt ?? 0;
  const winner =
    bTime > aTime || (bTime === aTime && b.fsrsCard.reps > a.fsrsCard.reps) ? b : a;
  const firstDates = [a.firstLearnedDate, b.firstLearnedDate].filter(
    (d): d is string => Boolean(d)
  );
  firstDates.sort();
  return {
    ...winner,
    firstLearnedDate: firstDates[0] ?? winner.firstLearnedDate,
  };
}

function mergeDailyLog(a: DailyLog, b: DailyLog): DailyLog {
  return {
    date: a.date,
    newLearnedWords: Array.from(new Set([...a.newLearnedWords, ...b.newLearnedWords])),
    reviewedWords: Array.from(new Set([...a.reviewedWords, ...b.reviewedWords])),
    weakWords: Array.from(new Set([...a.weakWords, ...b.weakWords])),
    completedContextStudio: Boolean(a.completedContextStudio || b.completedContextStudio),
    studySeconds: Math.max(a.studySeconds ?? 0, b.studySeconds ?? 0),
    quizTotal: Math.max(a.quizTotal ?? 0, b.quizTotal ?? 0),
    quizCorrect: Math.max(a.quizCorrect ?? 0, b.quizCorrect ?? 0),
  };
}

function mergePracticeSession(a: PracticeSession, b: PracticeSession): PracticeSession {
  const base = b.createdAt >= a.createdAt ? b : a;
  return {
    ...base,
    clozeCompleted: Boolean(a.clozeCompleted || b.clozeCompleted),
    clozeScore:
      a.clozeScore !== undefined || b.clozeScore !== undefined
        ? Math.max(a.clozeScore ?? 0, b.clozeScore ?? 0)
        : undefined,
    grammarAnswers: {
      ...(a.grammarAnswers ?? {}),
      ...(b.grammarAnswers ?? {}),
    },
    writingSubmissions: {
      ...(a.writingSubmissions ?? {}),
      ...(b.writingSubmissions ?? {}),
    },
  };
}

function mergeSpeakingSession(a: SpeakingSession, b: SpeakingSession): SpeakingSession {
  const winner = b.messages.length >= a.messages.length ? b : a;
  return {
    ...winner,
    usedExpressions: Array.from(new Set([...a.usedExpressions, ...b.usedExpressions])),
  };
}

function mergeStudyCheckpoint(
  localRaw?: string | null,
  remoteRaw?: string | null
): string | null {
  const today = getLocalDateKey();
  const parse = (
    raw?: string | null
  ): { date: string; updatedAt: number; cleared: boolean; raw: string } | null => {
    if (!raw) return null;
    try {
      const p = JSON.parse(raw) as {
        date?: string;
        updatedAt?: number;
        cleared?: boolean;
        items?: unknown[];
      };
      if (p.date !== today || typeof p.updatedAt !== 'number') return null;
      const cleared = Boolean(p.cleared) || !Array.isArray(p.items) || p.items.length === 0;
      return { date: p.date, updatedAt: p.updatedAt, cleared, raw };
    } catch {
      return null;
    }
  };
  const l = parse(localRaw);
  const r = parse(remoteRaw);
  if (l && r) {
    if (r.updatedAt > l.updatedAt) return r.raw;
    if (l.updatedAt > r.updatedAt) return l.raw;
    return l.cleared ? l.raw : r.cleared ? r.raw : l.raw;
  }
  return l?.raw ?? r?.raw ?? null;
}

function mergeFoundationProgress(
  localMap?: Record<string, FoundationLessonProgress>,
  remoteMap?: Record<string, FoundationLessonProgress>
): Record<string, FoundationLessonProgress> {
  const keys = Array.from(
    new Set([...Object.keys(localMap ?? {}), ...Object.keys(remoteMap ?? {})])
  ).sort((a, b) => a.localeCompare(b));
  const merged: Record<string, FoundationLessonProgress> = {};
  for (const key of keys) {
    const a = localMap?.[key];
    const b = remoteMap?.[key];
    if (a && b) {
      const newer = (b.completedAt ?? 0) >= (a.completedAt ?? 0) ? b : a;
      merged[key] = {
        lessonId: key,
        completedAt: Math.max(a.completedAt ?? 0, b.completedAt ?? 0),
        bestScore: Math.max(a.bestScore ?? 0, b.bestScore ?? 0),
        totalExercises: Math.max(a.totalExercises ?? 0, b.totalExercises ?? 0),
        completedDate: newer.completedDate ?? a.completedDate ?? b.completedDate,
      };
    } else if (a) {
      merged[key] = a;
    } else if (b) {
      merged[key] = b;
    }
  }
  return merged;
}

export function mergeSyncPayloads(
  local: CloudSyncPayload,
  remote: CloudSyncPayload
): { merged: CloudSyncPayload; remoteSettingsWon: boolean } {
  const mergedTombstones = mergeTombstones(local.deletedRecords, remote.deletedRecords);

  const wordProgressMap = new Map<string, UserWordProgress>();
  for (const item of local.userWordProgress ?? []) {
    wordProgressMap.set(item.wordKey, item);
  }
  for (const item of remote.userWordProgress ?? []) {
    const existing = wordProgressMap.get(item.wordKey);
    wordProgressMap.set(
      item.wordKey,
      existing ? mergeProgressRecord(existing, item) : item
    );
  }

  const phraseProgressMap = new Map<string, UserPhraseProgress>();
  for (const item of local.phraseProgress ?? []) {
    phraseProgressMap.set(item.phraseId, item);
  }
  for (const item of remote.phraseProgress ?? []) {
    const existing = phraseProgressMap.get(item.phraseId);
    phraseProgressMap.set(
      item.phraseId,
      existing ? mergeProgressRecord(existing, item) : item
    );
  }

  const dailyLogMap = new Map<string, DailyLog>();
  for (const log of local.dailyLogs ?? []) {
    dailyLogMap.set(log.date, log);
  }
  for (const log of remote.dailyLogs ?? []) {
    const existing = dailyLogMap.get(log.date);
    dailyLogMap.set(log.date, existing ? mergeDailyLog(existing, log) : log);
  }

  const customWordMap = new Map<string, WordItem>();
  for (const w of local.customWords ?? []) {
    customWordMap.set(w.id, w);
  }
  for (const w of remote.customWords ?? []) {
    if (!customWordMap.has(w.id)) {
      customWordMap.set(w.id, w);
    }
  }
  const mergedCustomWords = Array.from(customWordMap.values());

  const customBookMap = new Map<string, Wordbook>();
  for (const b of local.customWordbooks ?? []) {
    if (!isRecordDeleted(mergedTombstones, 'customWordbooks', b.id, b.createdAt)) {
      customBookMap.set(b.id, b);
    }
  }
  for (const b of remote.customWordbooks ?? []) {
    if (isRecordDeleted(mergedTombstones, 'customWordbooks', b.id, b.createdAt)) continue;
    const existing = customBookMap.get(b.id);
    if (!existing || b.createdAt > existing.createdAt) {
      customBookMap.set(b.id, b);
    }
  }
  const survivingBookIds = new Set(customBookMap.keys());
  const filteredCustomWords = mergedCustomWords.filter((w) => survivingBookIds.has(w.wordbookId));
  const mergedCustomWordbooks = Array.from(customBookMap.values()).map((book) => {
    const count = filteredCustomWords.filter((w) => w.wordbookId === book.id).length;
    return { ...book, totalWords: Math.max(book.totalWords, count) };
  });

  const practiceMap = new Map<string, PracticeSession>();
  for (const s of local.practiceSessions ?? []) {
    if (!isRecordDeleted(mergedTombstones, 'practiceSessions', s.id, s.createdAt)) {
      practiceMap.set(s.id, s);
    }
  }
  for (const s of remote.practiceSessions ?? []) {
    if (isRecordDeleted(mergedTombstones, 'practiceSessions', s.id, s.createdAt)) continue;
    const existing = practiceMap.get(s.id);
    practiceMap.set(s.id, existing ? mergePracticeSession(existing, s) : s);
  }

  const phraseUnitMap = new Map<string, PhraseUnit>();
  for (const u of local.customPhraseUnits ?? []) {
    if (!isRecordDeleted(mergedTombstones, 'customPhraseUnits', u.id, u.createdAt)) {
      phraseUnitMap.set(u.id, u);
    }
  }
  for (const u of remote.customPhraseUnits ?? []) {
    if (isRecordDeleted(mergedTombstones, 'customPhraseUnits', u.id, u.createdAt)) continue;
    const existing = phraseUnitMap.get(u.id);
    if (!existing || u.items.length > existing.items.length || u.createdAt > existing.createdAt) {
      phraseUnitMap.set(u.id, u);
    }
  }

  const speakingMap = new Map<string, SpeakingSession>();
  for (const s of local.speakingSessions ?? []) {
    if (!isRecordDeleted(mergedTombstones, 'speakingSessions', s.id, s.createdAt)) {
      speakingMap.set(s.id, s);
    }
  }
  for (const s of remote.speakingSessions ?? []) {
    if (isRecordDeleted(mergedTombstones, 'speakingSessions', s.id, s.createdAt)) continue;
    const existing = speakingMap.get(s.id);
    speakingMap.set(s.id, existing ? mergeSpeakingSession(existing, s) : s);
  }

  const installedCloudWordbookIds = Array.from(
    new Set([
      ...(local.installedCloudWordbookIds ?? []),
      ...(remote.installedCloudWordbookIds ?? []),
    ])
  ).sort();

  const localTs = local.settingsUpdatedAt ?? 0;
  const remoteTs = remote.settingsUpdatedAt ?? 0;
  const remoteSettingsWon = remoteTs > localTs;

  const customFoundationMap = new Map<string, FoundationLesson>();
  for (const l of local.customFoundationLessons ?? []) {
    if (!isRecordDeleted(mergedTombstones, 'customFoundationLessons', l.id, l.createdAt)) {
      customFoundationMap.set(l.id, l);
    }
  }
  for (const l of remote.customFoundationLessons ?? []) {
    if (isRecordDeleted(mergedTombstones, 'customFoundationLessons', l.id, l.createdAt)) continue;
    const existing = customFoundationMap.get(l.id);
    if (!existing || (l.createdAt ?? 0) > (existing.createdAt ?? 0)) {
      customFoundationMap.set(l.id, l);
    }
  }

  const merged: CloudSyncPayload = {
    schemaVersion: 3,
    appName: 'Remory',
    exportedAt: new Date().toISOString(),
    settingsUpdatedAt: Math.max(localTs, remoteTs),
    settings: remoteSettingsWon ? remote.settings : local.settings,
    installedCloudWordbookIds,
    customWordbooks: [...mergedCustomWordbooks].sort((a, b) => a.id.localeCompare(b.id)),
    customWords: [...filteredCustomWords].sort((a, b) => a.id.localeCompare(b.id)),
    userWordProgress: Array.from(wordProgressMap.values()).sort((a, b) =>
      a.wordKey.localeCompare(b.wordKey)
    ),
    dailyLogs: Array.from(dailyLogMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    practiceSessions: Array.from(practiceMap.values()).sort((a, b) => a.id.localeCompare(b.id)),
    customPhraseUnits: Array.from(phraseUnitMap.values()).sort((a, b) => a.id.localeCompare(b.id)),
    phraseProgress: Array.from(phraseProgressMap.values()).sort((a, b) =>
      a.phraseId.localeCompare(b.phraseId)
    ),
    speakingSessions: Array.from(speakingMap.values()).sort((a, b) => a.id.localeCompare(b.id)),
    foundationProgress: mergeFoundationProgress(
      local.foundationProgress,
      remote.foundationProgress
    ),
    customFoundationLessons: Array.from(customFoundationMap.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    ),
    deletedRecords: mergedTombstones,
    studyCheckpoint: mergeStudyCheckpoint(local.studyCheckpoint, remote.studyCheckpoint),
  };

  return { merged, remoteSettingsWon };
}

function stablePayloadSignature(payload: CloudSyncPayload): string {
  const { exportedAt: _ignored, ...rest } = payload;
  return JSON.stringify(rest);
}

async function applyMergedPayloadToLocal(
  merged: CloudSyncPayload,
  remoteSettingsWon: boolean
): Promise<void> {
  const tombstones = merged.deletedRecords ?? {};
  const hasTombstones = Object.keys(tombstones).length > 0;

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
      if (hasTombstones) {
        const localPractice = await db.practiceSessions.toArray();
        for (const s of localPractice) {
          if (isRecordDeleted(tombstones, 'practiceSessions', s.id, s.createdAt)) {
            await db.practiceSessions.delete(s.id);
          }
        }

        const localSpeaking = await db.speakingSessions.toArray();
        for (const s of localSpeaking) {
          if (isRecordDeleted(tombstones, 'speakingSessions', s.id, s.createdAt)) {
            await db.speakingSessions.delete(s.id);
          }
        }

        const localBooks = await db.wordbooks.toArray();
        for (const b of localBooks) {
          if (!b.isBuiltin && isRecordDeleted(tombstones, 'customWordbooks', b.id, b.createdAt)) {
            await db.words.where('wordbookId').equals(b.id).delete();
            await db.wordbooks.delete(b.id);
          }
        }

        const localPhraseUnits = await db.phraseUnits.toArray();
        for (const u of localPhraseUnits) {
          if (!u.isBuiltin && isRecordDeleted(tombstones, 'customPhraseUnits', u.id, u.createdAt)) {
            await db.phraseUnits.delete(u.id);
            await db.phraseProgress.where('unitId').equals(u.id).delete();
          }
        }
      }

      if (merged.customWordbooks.length > 0) await db.wordbooks.bulkPut(merged.customWordbooks);
      if (merged.customWords.length > 0) await db.words.bulkPut(merged.customWords);
      if (merged.userWordProgress.length > 0) {
        await db.userWordProgress.bulkPut(merged.userWordProgress);
      }
      if (merged.dailyLogs.length > 0) await db.dailyLogs.bulkPut(merged.dailyLogs);
      if (merged.practiceSessions.length > 0) {
        await db.practiceSessions.bulkPut(merged.practiceSessions);
      }
      if (merged.customPhraseUnits.length > 0) {
        await db.phraseUnits.bulkPut(merged.customPhraseUnits);
      }
      if (merged.phraseProgress.length > 0) {
        await db.phraseProgress.bulkPut(merged.phraseProgress);
      }
      if (merged.speakingSessions.length > 0) {
        await db.speakingSessions.bulkPut(merged.speakingSessions);
      }
    }
  );

  if (hasTombstones) {
    writeLocalTombstones(tombstones);
  }

  if (typeof window !== 'undefined' && merged.studyCheckpoint) {
    try {
      window.localStorage.setItem(STUDY_CHECKPOINT_KEY, merged.studyCheckpoint);
    } catch {
      // Ignore storage error
    }
  }

  if (
    typeof window !== 'undefined' &&
    merged.foundationProgress &&
    Object.keys(merged.foundationProgress).length > 0
  ) {
    try {
      window.localStorage.setItem(
        FOUNDATION_PROGRESS_KEY,
        JSON.stringify(merged.foundationProgress)
      );
    } catch {
      // Ignore storage error
    }
  }

  if (
    typeof window !== 'undefined' &&
    Array.isArray(merged.customFoundationLessons) &&
    (merged.customFoundationLessons.length > 0 || hasTombstones)
  ) {
    try {
      window.localStorage.setItem(
        CUSTOM_FOUNDATION_LESSONS_KEY,
        JSON.stringify(merged.customFoundationLessons)
      );
    } catch {
      // Ignore storage error
    }
  }

  if (remoteSettingsWon && merged.settings) {
    useSettingsStore.getState().mergeImportedSettings({
      ...merged.settings,
      settingsUpdatedAt: merged.settingsUpdatedAt,
    });
  }

  // If the active wordbook is a cloud exam wordbook installed on the other device,
  // auto-download it quietly so this device gets the exact same full wordbook.
  const activeBookId = merged.settings?.activeWordbookId;
  if (
    activeBookId &&
    CLOUD_BOOK_IDS.has(activeBookId) &&
    merged.installedCloudWordbookIds.includes(activeBookId)
  ) {
    const localCount = await db.words.where('wordbookId').equals(activeBookId).count();
    if (localCount < 100) {
      void downloadAndInstallCloudWordbook(activeBookId).catch(() => {});
    }
  }
}

export async function pingCloudSyncServer(
  config: CloudSyncConfig
): Promise<{ configured: boolean; message: string }> {
  const endpoint = resolveSyncEndpoint(config);
  const res = await nativeAwareFetch(`${endpoint}?ping=1`, { method: 'GET' });
  const text = await res.text();
  let data: { configured?: boolean; ok?: boolean; error?: string } = {};
  try {
    data = JSON.parse(text) as { configured?: boolean; ok?: boolean; error?: string };
  } catch {
    // Non-JSON response
  }

  if (res.ok && data.configured) {
    return { configured: true, message: '云端 KV 服务已就绪，可以开始多端加密同步' };
  }
  if (res.status === 503 || data.configured === false) {
    return {
      configured: false,
      message: data.error || '云端 KV 尚未绑定（需要在 Cloudflare 创建并绑定 SYNC_KV）',
    };
  }
  return {
    configured: false,
    message: data.error || `云端同步接口返回异常状态（HTTP ${res.status}）`,
  };
}

let syncInFlight: Promise<CloudSyncResult> | null = null;
let autoSyncTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
let hasDirtyLocalChanges = false;

export async function syncNow(options: { silent?: boolean } = {}): Promise<CloudSyncResult> {
  if (syncInFlight) return syncInFlight;

  const task = (async (): Promise<CloudSyncResult> => {
    const settings = useSettingsStore.getState().settings;
    const syncConfig = settings.cloudSync;
    if (!syncConfig?.enabled || !syncConfig.passphrase.trim()) {
      throw new Error('请先在「设置 → 多端云同步」中开启同步并填入同步口令');
    }

    useAppStore.getState().setSyncState('syncing', null);
    try {
      const endpoint = resolveSyncEndpoint(syncConfig);
      const { vaultId, authHash, aesKey } = await deriveVaultCredentials(syncConfig.passphrase);
      const authHeaders = {
        'X-Sync-Vault': vaultId,
        'X-Sync-Auth': authHash,
      };

      const getRes = await nativeAwareFetch(endpoint, {
        method: 'GET',
        headers: authHeaders,
      });
      const getText = await getRes.text();
      let getJson: {
        configured?: boolean;
        exists?: boolean;
        updatedAt?: number;
        revision?: number;
        iv?: string;
        ciphertext?: string;
        error?: string;
      } = {};
      try {
        getJson = JSON.parse(getText);
      } catch {
        throw new Error(`云端同步接口响应异常（HTTP ${getRes.status}）`);
      }

      if (!getRes.ok) {
        throw new Error(getJson.error || `读取云端进度失败（HTTP ${getRes.status}）`);
      }

      const localPayload = await collectLocalSyncPayload(settings);

      if (!getJson.exists || !getJson.iv || !getJson.ciphertext) {
        // First upload to an empty vault
        const encrypted = await encryptSyncPayload(localPayload, aesKey);
        const putRes = await nativeAwareFetch(endpoint, {
          method: 'PUT',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            iv: encrypted.iv,
            ciphertext: encrypted.ciphertext,
            deviceId: syncConfig.deviceId,
          }),
        });
        const putText = await putRes.text();
        let putJson: {
          ok?: boolean;
          updatedAt?: number;
          revision?: number;
          error?: string;
        } = {};
        try {
          putJson = JSON.parse(putText);
        } catch {
          throw new Error(`上传云端响应异常（HTTP ${putRes.status}）`);
        }
        if (!putRes.ok || !putJson.ok) {
          throw new Error(putJson.error || `上传云端失败（HTTP ${putRes.status}）`);
        }

        const syncedAt = putJson.updatedAt ?? Date.now();
        const revision = putJson.revision ?? 1;
        useSettingsStore.getState().updateCloudSync({
          lastSyncedAt: syncedAt,
          lastRevision: revision,
        });
        hasDirtyLocalChanges = false;
        useAppStore.getState().setSyncState('idle', null);
        return {
          status: 'pushed',
          wordProgressCount: localPayload.userWordProgress.length,
          dailyLogCount: localPayload.dailyLogs.length,
          revision,
          syncedAt,
        };
      }

      // Remote vault exists -> decrypt & merge bidirectionally
      const remotePayload = await decryptSyncPayload(getJson.iv, getJson.ciphertext, aesKey);
      const { merged, remoteSettingsWon } = mergeSyncPayloads(localPayload, remotePayload);

      const localSig = stablePayloadSignature(localPayload);
      const remoteSig = stablePayloadSignature(remotePayload);
      const mergedSig = stablePayloadSignature(merged);

      if (mergedSig !== localSig) {
        await applyMergedPayloadToLocal(merged, remoteSettingsWon);
      }

      if (mergedSig === remoteSig) {
        // Cloud already has identical merged state: no KV write needed!
        const syncedAt = Date.now();
        const revision = getJson.revision ?? syncConfig.lastRevision ?? 1;
        useSettingsStore.getState().updateCloudSync({
          lastSyncedAt: syncedAt,
          lastRevision: revision,
        });
        hasDirtyLocalChanges = false;
        useAppStore.getState().setSyncState('idle', null);
        return {
          status: mergedSig !== localSig ? 'pulled' : 'up_to_date',
          wordProgressCount: merged.userWordProgress.length,
          dailyLogCount: merged.dailyLogs.length,
          revision,
          syncedAt,
        };
      }

      // Push merged state back to cloud
      const encrypted = await encryptSyncPayload(merged, aesKey);
      const putRes = await nativeAwareFetch(endpoint, {
        method: 'PUT',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          iv: encrypted.iv,
          ciphertext: encrypted.ciphertext,
          deviceId: syncConfig.deviceId,
        }),
      });
      const putText = await putRes.text();
      let putJson: {
        ok?: boolean;
        updatedAt?: number;
        revision?: number;
        error?: string;
      } = {};
      try {
        putJson = JSON.parse(putText);
      } catch {
        throw new Error(`写入云端响应异常（HTTP ${putRes.status}）`);
      }
      if (!putRes.ok || !putJson.ok) {
        throw new Error(putJson.error || `写入云端失败（HTTP ${putRes.status}）`);
      }

      const syncedAt = putJson.updatedAt ?? Date.now();
      const revision = putJson.revision ?? (getJson.revision ?? 0) + 1;
      useSettingsStore.getState().updateCloudSync({
        lastSyncedAt: syncedAt,
        lastRevision: revision,
      });
      hasDirtyLocalChanges = false;
      useAppStore.getState().setSyncState('idle', null);

      return {
        status: mergedSig !== localSig ? 'merged_and_pushed' : 'pushed',
        wordProgressCount: merged.userWordProgress.length,
        dailyLogCount: merged.dailyLogs.length,
        revision,
        syncedAt,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '云同步失败';
      useAppStore.getState().setSyncState('error', msg);
      if (options.silent) {
        // Silent background sync still rejects so callers can swallow cleanly
        throw err;
      }
      throw err;
    }
  })();

  syncInFlight = task.finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

export async function clearCloudVault(config: CloudSyncConfig): Promise<void> {
  if (!config.passphrase.trim()) {
    throw new Error('请先输入同步口令');
  }
  const endpoint = resolveSyncEndpoint(config);
  const { vaultId, authHash } = await deriveVaultCredentials(config.passphrase);
  const res = await nativeAwareFetch(endpoint, {
    method: 'DELETE',
    headers: {
      'X-Sync-Vault': vaultId,
      'X-Sync-Auth': authHash,
    },
  });
  const data = await res.json<{ ok?: boolean; error?: string }>();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `删除云端数据失败（HTTP ${res.status}）`);
  }
  useSettingsStore.getState().updateCloudSync({
    lastSyncedAt: undefined,
    lastRevision: undefined,
  });
}

export function scheduleAutoSync(delayMs: number = 4000): void {
  hasDirtyLocalChanges = true;
  const syncConfig = useSettingsStore.getState().settings.cloudSync;
  if (!syncConfig?.enabled || !syncConfig.autoSync || !syncConfig.passphrase.trim()) {
    return;
  }
  if (autoSyncTimer !== null) {
    globalThis.clearTimeout(autoSyncTimer);
  }
  autoSyncTimer = globalThis.setTimeout(() => {
    autoSyncTimer = null;
    void syncNow({ silent: true }).catch(() => {});
  }, delayMs);
}

export function flushPendingAutoSync(): void {
  if (!hasDirtyLocalChanges) return;
  const syncConfig = useSettingsStore.getState().settings.cloudSync;
  if (!syncConfig?.enabled || !syncConfig.autoSync || !syncConfig.passphrase.trim()) {
    return;
  }
  if (autoSyncTimer !== null) {
    globalThis.clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
  void syncNow({ silent: true }).catch(() => {});
}

export function pullCloudIfStale(minIntervalMs: number = 45000): void {
  const syncConfig = useSettingsStore.getState().settings.cloudSync;
  if (!syncConfig?.enabled || !syncConfig.autoSync || !syncConfig.passphrase.trim()) {
    return;
  }
  const last = syncConfig.lastSyncedAt ?? 0;
  if (Date.now() - last < minIntervalMs) return;
  void syncNow({ silent: true }).catch(() => {});
}
