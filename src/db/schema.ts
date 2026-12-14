import Dexie, { type EntityTable } from 'dexie';
import type {
  AudioCacheItem,
  DailyLog,
  PracticeSession,
  UserWordProgress,
  Wordbook,
  WordItem,
} from '../types';

export class LexiFlowDB extends Dexie {
  wordbooks!: EntityTable<Wordbook, 'id'>;
  words!: EntityTable<WordItem, 'id'>;
  userWordProgress!: EntityTable<UserWordProgress, 'wordKey'>;
  dailyLogs!: EntityTable<DailyLog, 'date'>;
  practiceSessions!: EntityTable<PracticeSession, 'id'>;
  audioCache!: EntityTable<AudioCacheItem, 'key'>;

  constructor() {
    super('LexiFlowDB');
    this.version(1).stores({
      wordbooks: 'id, category, cefrLevel, isBuiltin, createdAt',
      words: 'id, wordbookId, wordKey, [wordbookId+wordKey], frequencyRank',
      userWordProgress: 'wordKey, isLeech, lastReviewedAt, firstLearnedDate',
      dailyLogs: 'date, completedContextStudio',
      practiceSessions: 'id, date, genre, createdAt',
      audioCache: 'key, updatedAt',
    });
  }
}

export const db = new LexiFlowDB();
