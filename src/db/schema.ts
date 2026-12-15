import Dexie, { type EntityTable } from 'dexie';
import type {
  AudioCacheItem,
  DailyLog,
  PhraseUnit,
  PracticeSession,
  SpeakingSession,
  UserPhraseProgress,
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
  phraseUnits!: EntityTable<PhraseUnit, 'id'>;
  phraseProgress!: EntityTable<UserPhraseProgress, 'phraseId'>;
  speakingSessions!: EntityTable<SpeakingSession, 'id'>;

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
    this.version(2).stores({
      wordbooks: 'id, category, cefrLevel, isBuiltin, createdAt',
      words: 'id, wordbookId, wordKey, [wordbookId+wordKey], frequencyRank',
      userWordProgress: 'wordKey, isLeech, lastReviewedAt, firstLearnedDate',
      dailyLogs: 'date, completedContextStudio',
      practiceSessions: 'id, date, genre, createdAt',
      audioCache: 'key, updatedAt',
      phraseUnits: 'id, track, unitNumber, isBuiltin, createdAt',
      phraseProgress: 'phraseId, unitId, track, isLeech, lastReviewedAt',
      speakingSessions: 'id, date, scenarioId, createdAt',
    });
  }
}

export const db = new LexiFlowDB();
