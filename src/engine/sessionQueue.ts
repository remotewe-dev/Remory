import type { FsrsRating, StudyMixMode, StudyMode, WordItem } from '../types';

export type QueueItemKind = 'card' | 'quiz_choice' | 'quiz_spelling';

export interface StudyQueueItem {
  uid: string;
  word: WordItem;
  isNew: boolean;
  kind: QueueItemKind;
  attempt: number;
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
 * Advances the study queue after rating a recall card.
 * In scientific mode, words rated Again (1) or Hard (2) get re-inserted 2-3 steps later
 * as an active quiz (multiple choice or spelling) until answered correctly.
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
  const offset = Math.min(3, nextQueue.length - currentIndex);
  const insertAt = Math.min(nextQueue.length, currentIndex + Math.max(1, offset));

  nextQueue.splice(insertAt, 0, {
    uid: `reinforce-${current.word.wordKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    word: current.word,
    isNew: current.isNew,
    kind: quizKind,
    attempt: current.attempt + 1,
  });

  return nextQueue;
}

/**
 * If the user misses a reinforcement quiz, re-insert one more time shortly after.
 */
export function reinsertFailedQuiz(
  queue: StudyQueueItem[],
  currentIndex: number
): StudyQueueItem[] {
  const current = queue[currentIndex];
  if (!current) return queue;
  const nextQueue = [...queue];
  const insertAt = Math.min(nextQueue.length, currentIndex + 2);
  nextQueue.splice(insertAt, 0, {
    ...current,
    uid: `retry-${current.word.wordKey}-${Date.now()}`,
    attempt: current.attempt + 1,
  });
  return nextQueue;
}

export interface QuizChoiceOption {
  wordKey: string;
  label: string;
  isCorrect: boolean;
}

export function buildMultipleChoiceOptions(
  target: WordItem,
  pool: WordItem[]
): QuizChoiceOption[] {
  const formatMeaning = (item: WordItem) =>
    item.meanings
      .slice(0, 2)
      .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.zh}`)
      .join('；');

  const correctLabel = formatMeaning(target);
  const distractors = pool
    .filter((w) => w.wordKey !== target.wordKey && formatMeaning(w) !== correctLabel)
    .sort(() => Math.random() - 0.5)
    .slice(0, 3)
    .map((w) => ({
      wordKey: w.wordKey,
      label: formatMeaning(w),
      isCorrect: false,
    }));

  const fallbackPool = ['暂时的；短暂的', '显著地提升', '维持平衡状态', '深入分析问题'];
  while (distractors.length < 3) {
    distractors.push({
      wordKey: `fallback-${distractors.length}`,
      label: fallbackPool[distractors.length],
      isCorrect: false,
    });
  }

  return [
    {
      wordKey: target.wordKey,
      label: correctLabel,
      isCorrect: true,
    },
    ...distractors,
  ].sort(() => Math.random() - 0.5);
}
