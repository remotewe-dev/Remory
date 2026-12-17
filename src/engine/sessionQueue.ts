import type { FsrsRating, StudyMixMode, StudyMode, WordItem } from '../types';

export type QueueItemKind = 'card' | 'quiz_choice' | 'quiz_spelling';

export interface StudyQueueItem {
  uid: string;
  word: WordItem;
  isNew: boolean;
  kind: QueueItemKind;
  attempt: number;
  /** Number of correct reinforcement passes earned so far for this word in this session */
  passCount?: number;
  /** Total correct reinforcement passes required (2 for 不认识, 1 for 模糊) */
  requiredPasses?: number;
  /** Cumulative misses on the current quiz stage */
  missCount?: number;
}

export function createInitialStudyQueue(
  dueReviews: WordItem[],
  newWords: WordItem[],
  mixMode: StudyMixMode = 'mixed'
): StudyQueueItem[] {
  const reviewItems: StudyQueueItem[] = dueReviews.map((word, index) => ({
    uid: `rev-${word.wordKey}-${index}`,
    word,
    isNew: false,
    kind: 'card',
    attempt: 1,
  }));

  const newItems: StudyQueueItem[] = newWords.map((word, index) => ({
    uid: `new-${word.wordKey}-${index}`,
    word,
    isNew: true,
    kind: 'card',
    attempt: 1,
  }));

  if (mixMode === 'new_first') {
    return [...newItems, ...reviewItems];
  }

  if (mixMode === 'review_first') {
    return [...reviewItems, ...newItems];
  }

  // 'mixed': proportionally interleave new words and due reviews across the whole session
  const queue: StudyQueueItem[] = [];
  let rIdx = 0;
  let nIdx = 0;
  const totalR = reviewItems.length;
  const totalN = newItems.length;

  while (rIdx < totalR || nIdx < totalN) {
    if (rIdx >= totalR) {
      queue.push(newItems[nIdx++]);
    } else if (nIdx >= totalN) {
      queue.push(reviewItems[rIdx++]);
    } else {
      const rProgress = rIdx / totalR;
      const nProgress = nIdx / totalN;
      if (nProgress <= rProgress) {
        queue.push(newItems[nIdx++]);
      } else {
        queue.push(reviewItems[rIdx++]);
      }
    }
  }

  return queue;
}

/**
 * Advances the study queue after rating an initial recall card.
 * In scientific mode:
 * - Rating 1 (不认识): requires 2 passes -> Stage 1 choice (1/2) then Stage 2 spelling (2/2)
 * - Rating 2 (模糊): requires 1 pass -> spelling (1/1)
 * - Rating 3/4 (认识/熟悉): mastered immediately for this session
 */
export function advanceQueueAfterCardRating(params: {
  queue: StudyQueueItem[];
  currentIndex: number;
  rating: FsrsRating;
  studyMode: StudyMode;
}): StudyQueueItem[] {
  const { queue, currentIndex, rating, studyMode } = params;
  const current = queue[currentIndex];
  if (!current || studyMode === 'fast') {
    return queue;
  }

  if (rating !== 1 && rating !== 2) {
    return queue;
  }

  const nextQueue = [...queue];
  const quizKind: QueueItemKind = rating === 1 ? 'quiz_choice' : 'quiz_spelling';
  const requiredPasses = rating === 1 ? 2 : 1;
  const offset = Math.min(3, nextQueue.length - currentIndex);
  const insertAt = Math.min(nextQueue.length, currentIndex + Math.max(1, offset));

  nextQueue.splice(insertAt, 0, {
    uid: `reinforce-${current.word.wordKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    word: current.word,
    isNew: current.isNew,
    kind: quizKind,
    attempt: current.attempt + 1,
    passCount: 0,
    requiredPasses,
    missCount: 0,
  });

  return nextQueue;
}

export interface QuizPassResult {
  queue: StudyQueueItem[];
  wordMasteredThisSession: boolean;
  passCount: number;
  requiredPasses: number;
}

/**
 * Called when a user answers a reinforcement quiz correctly.
 * - Cleans up any redundant retry of the same stage queued ahead.
 * - If more passes are still required (e.g. 不认识 1/2), schedules Stage 2 (spelling) 2-3 cards ahead.
 * - If required passes are reached (1/1 or 2/2), marks the word mastered for this session.
 */
export function advanceQueueAfterQuizPass(
  queue: StudyQueueItem[],
  currentIndex: number
): QuizPassResult {
  const current = queue[currentIndex];
  if (!current) {
    return { queue, wordMasteredThisSession: true, passCount: 1, requiredPasses: 1 };
  }

  const requiredPasses = current.requiredPasses ?? 1;
  const nextPassCount = (current.passCount ?? 0) + 1;

  // Remove any pending duplicate retry of this exact stage ahead in the queue
  const nextQueue = queue.filter(
    (item, idx) =>
      idx <= currentIndex ||
      !(item.word.wordKey === current.word.wordKey && item.kind === current.kind)
  );

  if (nextPassCount >= requiredPasses) {
    return {
      queue: nextQueue,
      wordMasteredThisSession: true,
      passCount: nextPassCount,
      requiredPasses,
    };
  }

  // Schedule next progressive stage (Stage 2: spelling recall) 2-3 cards ahead
  const nextKind: QueueItemKind = 'quiz_spelling';
  const alreadyHasNextStage = nextQueue
    .slice(currentIndex + 1)
    .some((item) => item.word.wordKey === current.word.wordKey && item.kind === nextKind);

  if (!alreadyHasNextStage) {
    const remainingAhead = nextQueue.length - 1 - currentIndex;
    const offset = remainingAhead >= 3 ? 3 : Math.max(1, remainingAhead + 1);
    const insertAt = Math.min(nextQueue.length, currentIndex + offset);
    nextQueue.splice(insertAt, 0, {
      uid: `stage2-${current.word.wordKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      word: current.word,
      isNew: current.isNew,
      kind: nextKind,
      attempt: current.attempt + 1,
      passCount: nextPassCount,
      requiredPasses,
      missCount: 0,
    });
  }

  return {
    queue: nextQueue,
    wordMasteredThisSession: false,
    passCount: nextPassCount,
    requiredPasses,
  };
}

/**
 * If the user misses a reinforcement quiz, re-insert at most ONE pending retry
 * 2-3 cards ahead (deduplicated, preserving already-earned passCount).
 */
export function reinsertFailedQuiz(
  queue: StudyQueueItem[],
  currentIndex: number
): StudyQueueItem[] {
  const current = queue[currentIndex];
  if (!current) return queue;

  // Prevent stacking duplicate copies of the exact same word/quiz in the remaining queue
  const alreadyQueuedAhead = queue
    .slice(currentIndex + 1)
    .some((item) => item.word.wordKey === current.word.wordKey && item.kind === current.kind);
  if (alreadyQueuedAhead) {
    return queue;
  }

  const nextQueue = [...queue];
  const remainingAhead = nextQueue.length - 1 - currentIndex;
  const offset = remainingAhead >= 3 ? 3 : Math.max(1, remainingAhead + 1);
  const insertAt = Math.min(nextQueue.length, currentIndex + offset);
  nextQueue.splice(insertAt, 0, {
    ...current,
    uid: `retry-${current.word.wordKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    attempt: current.attempt + 1,
    missCount: (current.missCount ?? 0) + 1,
  });
  return nextQueue;
}

/**
 * Removes any pending retries of the current tough word from the remaining queue
 * when the user chooses "先标记薄弱，明天再战".
 */
export function removeRemainingRetriesForWord(
  queue: StudyQueueItem[],
  currentIndex: number,
  wordKey: string
): StudyQueueItem[] {
  return queue.filter(
    (item, idx) => idx <= currentIndex || item.word.wordKey !== wordKey
  );
}

const LEADING_POS_RE =
  /^(?:(?:n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int|aux|pl|abbr|det|modal)\.\s*)+/i;

function stripLeadingPos(text: string): string {
  return text.replace(LEADING_POS_RE, '').trim();
}

export interface QuizChoiceOption {
  wordKey: string;
  /** Original English word for this option (undefined for synthetic fallbacks) */
  wordText?: string;
  /** Concise POS tag(s) like "n." or "n./v." — revealed after answering */
  posLabel?: string;
  /** Pure Chinese meaning without POS prefix — shown before answering */
  label: string;
  /** Full meaning with POS prefix (e.g. "v. 区分；辨别") — revealed after answering */
  fullMeaning: string;
  isCorrect: boolean;
}

export function formatWordPosLabel(item: WordItem): string {
  const uniquePos = Array.from(
    new Set(
      item.meanings
        .slice(0, 2)
        .map((m) => (m.pos || '').trim())
        .filter(Boolean)
    )
  );
  return uniquePos.join('/');
}

export function formatWordFullMeaning(item: WordItem): string {
  return item.meanings
    .slice(0, 2)
    .map((m) => {
      const cleanZh = stripLeadingPos(m.zh);
      return m.pos ? `${m.pos} ${cleanZh}` : cleanZh;
    })
    .filter(Boolean)
    .join('；');
}

export function buildMultipleChoiceOptions(
  target: WordItem,
  pool: WordItem[]
): QuizChoiceOption[] {
  const formatPureZh = (item: WordItem) =>
    item.meanings
      .slice(0, 2)
      .map((m) => stripLeadingPos(m.zh))
      .filter(Boolean)
      .join('；');

  const correctLabel = formatPureZh(target);
  const correctFull = formatWordFullMeaning(target);
  const distractors: QuizChoiceOption[] = pool
    .filter((w) => {
      if (w.wordKey === target.wordKey) return false;
      const pure = formatPureZh(w);
      return Boolean(pure) && pure !== correctLabel;
    })
    .sort(() => Math.random() - 0.5)
    .slice(0, 3)
    .map((w) => ({
      wordKey: w.wordKey,
      wordText: w.word,
      posLabel: formatWordPosLabel(w) || undefined,
      label: formatPureZh(w),
      fullMeaning: formatWordFullMeaning(w),
      isCorrect: false,
    }));

  const fallbackPool = ['暂时的；短暂的', '显著地提升', '维持平衡状态', '深入分析问题'];
  while (distractors.length < 3) {
    const fb = fallbackPool[distractors.length];
    distractors.push({
      wordKey: `fallback-${distractors.length}`,
      label: fb,
      fullMeaning: fb,
      isCorrect: false,
    });
  }

  return [
    {
      wordKey: target.wordKey,
      wordText: target.word,
      posLabel: formatWordPosLabel(target) || undefined,
      label: correctLabel,
      fullMeaning: correctFull,
      isCorrect: true,
    },
    ...distractors,
  ].sort(() => Math.random() - 0.5);
}
