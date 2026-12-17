import type { NewWordOrder, StudyMixMode, WordItem } from '../types';
import { getLocalDateKey } from '../utils/date';
import type { QueueItemKind, StudyQueueItem } from './sessionQueue';

const STORAGE_KEY = 'remory-study-session-v1';

export interface StudySessionStats {
  reviewed: number;
  newLearned: number;
  reinforced: number;
  weakFlagged: number;
}

interface PersistedStudySessionItem {
  uid: string;
  wordKey: string;
  isNew: boolean;
  kind: QueueItemKind;
  attempt: number;
  passCount?: number;
  requiredPasses?: number;
  missCount?: number;
}

interface PersistedStudySession {
  version: 1;
  date: string;
  wordbookId: string;
  mixMode: StudyMixMode;
  newWordOrder: NewWordOrder;
  reviewOnlyMode: boolean;
  currentIndex: number;
  sessionStats: StudySessionStats;
  items: PersistedStudySessionItem[];
  /** True when the session finished cleanly; acts as a timestamped tombstone for cloud sync */
  cleared?: boolean;
  updatedAt: number;
}

export interface StudySessionMatchCriteria {
  date: string;
  wordbookId: string;
  mixMode: StudyMixMode;
  newWordOrder: NewWordOrder;
  reviewOnlyMode: boolean;
}

function readRawCheckpoint(): PersistedStudySession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStudySession>;
    if (
      parsed.version !== 1 ||
      parsed.cleared === true ||
      typeof parsed.date !== 'string' ||
      typeof parsed.wordbookId !== 'string' ||
      !Array.isArray(parsed.items) ||
      parsed.items.length === 0 ||
      typeof parsed.currentIndex !== 'number'
    ) {
      return null;
    }
    return parsed as PersistedStudySession;
  } catch {
    return null;
  }
}

function matchesCriteria(
  saved: PersistedStudySession,
  criteria: StudySessionMatchCriteria
): boolean {
  return (
    saved.date === criteria.date &&
    saved.wordbookId === criteria.wordbookId &&
    saved.mixMode === criteria.mixMode &&
    saved.newWordOrder === criteria.newWordOrder &&
    saved.reviewOnlyMode === criteria.reviewOnlyMode
  );
}

export function clearStudySessionCheckpoint(options?: { onlyIfActive?: boolean }): void {
  if (typeof window === 'undefined') return;
  try {
    if (options?.onlyIfActive && !readRawCheckpoint()) {
      return;
    }
    const tombstone: PersistedStudySession = {
      version: 1,
      date: getLocalDateKey(),
      wordbookId: '',
      mixMode: 'mixed',
      newWordOrder: 'random',
      reviewOnlyMode: false,
      currentIndex: 0,
      sessionStats: { reviewed: 0, newLearned: 0, reinforced: 0, weakFlagged: 0 },
      items: [],
      cleared: true,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tombstone));
  } catch {
    // Ignore storage errors
  }
}

export function saveStudySessionCheckpoint(params: {
  criteria: StudySessionMatchCriteria;
  queue: StudyQueueItem[];
  currentIndex: number;
  sessionStats: StudySessionStats;
}): void {
  if (typeof window === 'undefined') return;
  const { criteria, queue, currentIndex, sessionStats } = params;
  if (queue.length === 0 || currentIndex >= queue.length) {
    clearStudySessionCheckpoint();
    return;
  }

  const payload: PersistedStudySession = {
    version: 1,
    date: criteria.date,
    wordbookId: criteria.wordbookId,
    mixMode: criteria.mixMode,
    newWordOrder: criteria.newWordOrder,
    reviewOnlyMode: criteria.reviewOnlyMode,
    currentIndex,
    sessionStats,
    items: queue.map((item) => ({
      uid: item.uid,
      wordKey: item.word.wordKey,
      isNew: item.isNew,
      kind: item.kind,
      attempt: item.attempt,
      passCount: item.passCount,
      requiredPasses: item.requiredPasses,
      missCount: item.missCount,
    })),
    updatedAt: Date.now(),
  };

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStudySessionCheckpoint(params: {
  criteria: StudySessionMatchCriteria;
  bookWords: WordItem[];
  extraPlanDueReviews?: WordItem[];
  extraPlanNewWords?: WordItem[];
}): {
  queue: StudyQueueItem[];
  currentIndex: number;
  sessionStats: StudySessionStats;
} | null {
  const saved = readRawCheckpoint();
  if (!saved || !matchesCriteria(saved, params.criteria)) {
    return null;
  }

  const wordByKey = new Map(params.bookWords.map((w) => [w.wordKey, w]));
  const hydrated: StudyQueueItem[] = [];
  let adjustedIndex = saved.currentIndex;

  saved.items.forEach((item, originalIdx) => {
    const word = wordByKey.get(item.wordKey);
    if (!word) {
      if (originalIdx < saved.currentIndex) {
        adjustedIndex = Math.max(0, adjustedIndex - 1);
      }
      return;
    }
    hydrated.push({
      uid: item.uid,
      word,
      isNew: item.isNew,
      kind: item.kind,
      attempt: item.attempt,
      passCount: item.passCount,
      requiredPasses: item.requiredPasses,
      missCount: item.missCount,
    });
  });

  if (hydrated.length === 0 || adjustedIndex >= hydrated.length) {
    clearStudySessionCheckpoint();
    return null;
  }

  // Append newly arrived due reviews (e.g. pulled via cloud sync or unlocked after switching/upgrading wordbook)
  // and newly unlocked unseen words (if dailyNewWords increased) without disturbing current position.
  const scheduledKeys = new Set(hydrated.map((i) => i.word.wordKey));

  if (params.extraPlanDueReviews && params.extraPlanDueReviews.length > 0) {
    const reviewAdditions = params.extraPlanDueReviews.filter(
      (w) => !scheduledKeys.has(w.wordKey)
    );
    reviewAdditions.forEach((word, idx) => {
      scheduledKeys.add(word.wordKey);
      hydrated.push({
        uid: `rev-ext-${word.wordKey}-${Date.now()}-${idx}`,
        word,
        isNew: false,
        kind: 'card',
        attempt: 1,
      });
    });
  }

  if (params.extraPlanNewWords && params.extraPlanNewWords.length > 0) {
    const additions = params.extraPlanNewWords.filter((w) => !scheduledKeys.has(w.wordKey));
    additions.forEach((word, idx) => {
      scheduledKeys.add(word.wordKey);
      hydrated.push({
        uid: `new-ext-${word.wordKey}-${Date.now()}-${idx}`,
        word,
        isNew: true,
        kind: 'card',
        attempt: 1,
      });
    });
  }

  return {
    queue: hydrated,
    currentIndex: Math.max(0, Math.min(adjustedIndex, hydrated.length - 1)),
    sessionStats: {
      reviewed: saved.sessionStats?.reviewed ?? 0,
      newLearned: saved.sessionStats?.newLearned ?? 0,
      reinforced: saved.sessionStats?.reinforced ?? 0,
      weakFlagged: saved.sessionStats?.weakFlagged ?? 0,
    },
  };
}

export function getSavedStudySessionSummary(
  criteria: StudySessionMatchCriteria
): { currentIndex: number; total: number; remaining: number } | null {
  const saved = readRawCheckpoint();
  if (!saved || !matchesCriteria(saved, criteria)) return null;
  const total = saved.items.length;
  if (total === 0 || saved.currentIndex <= 0 || saved.currentIndex >= total) {
    return null;
  }
  return {
    currentIndex: saved.currentIndex,
    total,
    remaining: total - saved.currentIndex,
  };
}
