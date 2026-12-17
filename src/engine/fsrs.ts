import type {
  DailyLog,
  FsrsCard,
  FsrsRating,
  NewWordOrder,
  UserWordProgress,
  WordItem,
} from '../types';

/**
 * Standard FSRS-5 default 19 parameters (trained on open-source Anki review datasets).
 */
const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655,
  0.6621,
] as const;

const DECAY = -0.5;
const FACTOR = 19 / 81;
const REQUEST_RETENTION = 0.9;
const MAXIMUM_INTERVAL_DAYS = 36500;
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function createEmptyCard(nowMs: number = Date.now()): FsrsCard {
  return {
    due: nowMs,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: 0,
  };
}

export function forgettingCurve(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

function initStability(rating: FsrsRating): number {
  return Math.max(0.1, W[rating - 1]);
}

function initDifficulty(rating: FsrsRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function meanReversion(initialD: number, currentD: number): number {
  return W[7] * initialD + (1 - W[7]) * currentD;
}

function nextDifficulty(currentD: number, rating: FsrsRating): number {
  const delta = -W[6] * (rating - 3);
  const linearDamping = currentD + (delta * (10 - currentD)) / 9;
  const reverted = meanReversion(initDifficulty(4), linearDamping);
  return clamp(reverted, 1, 10);
}

function shortTermStability(stability: number, rating: FsrsRating): number {
  return Math.max(0.1, stability * Math.exp(W[17] * (rating - 3 + W[18])));
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: FsrsRating
): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const factor =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(s, -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + factor));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const nextS =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return Math.max(0.1, Math.min(nextS, s));
}

function nextIntervalDays(stability: number): number {
  const raw = (stability / FACTOR) * (Math.pow(REQUEST_RETENTION, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAXIMUM_INTERVAL_DAYS);
}

export function scheduleCard(
  card: FsrsCard,
  rating: FsrsRating,
  nowMs: number = Date.now()
): FsrsCard {
  const elapsedDays =
    card.state === 0 || !card.lastReview
      ? 0
      : Math.max(0, (nowMs - card.lastReview) / MS_PER_DAY);

  const next: FsrsCard = {
    ...card,
    elapsedDays,
    lastReview: nowMs,
    reps: card.reps + 1,
  };

  if (card.state === 0) {
    // New card
    next.difficulty = initDifficulty(rating);
    next.stability = initStability(rating);

    if (rating === 1) {
      next.state = 1; // Learning
      next.scheduledDays = 0;
      next.due = nowMs + 1 * MS_PER_MINUTE;
    } else if (rating === 2) {
      next.state = 1;
      next.scheduledDays = 0;
      next.due = nowMs + 5 * MS_PER_MINUTE;
    } else if (rating === 3) {
      const ivl = nextIntervalDays(next.stability);
      next.state = 2; // Graduated cleanly to spaced review
      next.scheduledDays = ivl;
      next.due = nowMs + ivl * MS_PER_DAY;
    } else {
      const ivl = nextIntervalDays(next.stability);
      next.state = 2; // Review
      next.scheduledDays = ivl;
      next.due = nowMs + ivl * MS_PER_DAY;
    }
    return next;
  }

  if (card.state === 1 || card.state === 3) {
    // Learning or Relearning
    const s = shortTermStability(Math.max(0.1, card.stability), rating);
    const d = nextDifficulty(card.difficulty || initDifficulty(3), rating);
    next.stability = s;
    next.difficulty = d;

    if (rating === 1) {
      next.state = card.state;
      next.scheduledDays = 0;
      next.due = nowMs + 5 * MS_PER_MINUTE;
    } else if (rating === 2) {
      next.state = card.state;
      next.scheduledDays = 0;
      next.due = nowMs + 10 * MS_PER_MINUTE;
    } else if (rating === 3) {
      const ivl = nextIntervalDays(s);
      next.state = 2;
      next.scheduledDays = ivl;
      next.due = nowMs + ivl * MS_PER_DAY;
    } else {
      const ivl = Math.max(nextIntervalDays(s) + 1, 2);
      next.state = 2;
      next.scheduledDays = ivl;
      next.due = nowMs + ivl * MS_PER_DAY;
    }
    return next;
  }

  // Review state (state === 2)
  const r = forgettingCurve(elapsedDays, Math.max(0.1, card.stability));
  const d = nextDifficulty(card.difficulty, rating);
  next.difficulty = d;

  if (rating === 1) {
    next.lapses = card.lapses + 1;
    next.stability = nextForgetStability(d, Math.max(0.1, card.stability), r);
    next.state = 3; // Relearning
    next.scheduledDays = 0;
    next.due = nowMs + 5 * MS_PER_MINUTE;
    return next;
  }

  const s = nextRecallStability(d, Math.max(0.1, card.stability), r, rating);
  next.stability = s;
  let hardIvl = nextIntervalDays(
    nextRecallStability(d, Math.max(0.1, card.stability), r, 2)
  );
  let goodIvl = nextIntervalDays(
    nextRecallStability(d, Math.max(0.1, card.stability), r, 3)
  );
  let easyIvl = nextIntervalDays(
    nextRecallStability(d, Math.max(0.1, card.stability), r, 4)
  );

  hardIvl = Math.min(hardIvl, goodIvl);
  goodIvl = Math.max(goodIvl, hardIvl + 1);
  easyIvl = Math.max(easyIvl, goodIvl + 1);

  const chosenIvl = rating === 2 ? hardIvl : rating === 3 ? goodIvl : easyIvl;
  next.state = 2;
  next.scheduledDays = chosenIvl;
  next.due = nowMs + chosenIvl * MS_PER_DAY;
  return next;
}

export function previewRatings(
  card: FsrsCard,
  nowMs: number = Date.now()
): Record<FsrsRating, FsrsCard> {
  return {
    1: scheduleCard(card, 1, nowMs),
    2: scheduleCard(card, 2, nowMs),
    3: scheduleCard(card, 3, nowMs),
    4: scheduleCard(card, 4, nowMs),
  };
}

export const WEAK_WORD_SCORE_THRESHOLD = 3;

export function isWeakWordProgress(
  progress?: Pick<UserWordProgress, 'isLeech' | 'weakScore'>
): boolean {
  if (!progress) return false;
  return progress.isLeech || progress.weakScore >= WEAK_WORD_SCORE_THRESHOLD;
}

export function updateWeakScore(
  prevWeakScore: number,
  rating: FsrsRating,
  lapses: number
): { weakScore: number; isLeech: boolean } {
  let nextScore = prevWeakScore;
  if (rating === 1) nextScore = Math.min(10, prevWeakScore + 2);
  else if (rating === 2) nextScore = Math.min(10, prevWeakScore + 1);
  else if (rating === 3) nextScore = Math.max(0, prevWeakScore - 0.5);
  else if (rating === 4) nextScore = Math.max(0, prevWeakScore - 1.5);

  const normalizedScore = Number(nextScore.toFixed(1));
  const isLeech =
    normalizedScore >= WEAK_WORD_SCORE_THRESHOLD ||
    (lapses >= 3 && normalizedScore >= 1.5);
  return { weakScore: normalizedScore, isLeech };
}

export type MasteryBucket = 'unseen' | 'learning' | 'familiar' | 'mastered';

export function classifyMastery(progress?: UserWordProgress): MasteryBucket {
  if (!progress || progress.fsrsCard.reps === 0) return 'unseen';
  const { state, stability, scheduledDays } = progress.fsrsCard;
  if (state === 2 && (stability >= 21 || scheduledDays >= 21)) {
    return 'mastered';
  }
  if (state === 2 && (stability >= 5 || scheduledDays >= 5)) {
    return 'familiar';
  }
  return 'learning';
}

export interface DailyPlanResult {
  dueReviews: WordItem[];
  newWords: WordItem[];
  totalDueCount: number;
  cappedDueCount: number;
  remainingNewTarget: number;
}

/**
 * Deterministic 32-bit FNV-1a + Murmur3 avalanche hash so random word order
 * spreads uniformly across A-Z while remaining stable across page refreshes.
 */
function deterministicWordShuffleScore(wordbookId: string, wordKey: string): number {
  const input = `${wordbookId}:${wordKey}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function buildDailyStudyPlan(params: {
  bookWords: WordItem[];
  progressMap: Map<string, UserWordProgress>;
  todayLog?: DailyLog;
  dailyNewWords: number;
  dailyReviewCap: number;
  reviewOnlyMode: boolean;
  newWordOrder?: NewWordOrder;
  nowMs?: number;
}): DailyPlanResult {
  const {
    bookWords,
    progressMap,
    todayLog,
    dailyNewWords,
    dailyReviewCap,
    reviewOnlyMode,
    newWordOrder = 'random',
    nowMs = Date.now(),
  } = params;

  const dueCandidates: Array<{ word: WordItem; priority: number }> = [];
  const unseenCandidates: WordItem[] = [];
  const studiedTodayKeys = new Set<string>([
    ...(todayLog?.newLearnedWords ?? []),
    ...(todayLog?.reviewedWords ?? []),
  ]);

  // Day-level cutoff: any review due before the end of today (local 23:59:59) is ready
  // from morning onward, while words already studied today will not loop back as fake reviews.
  const endOfToday = new Date(nowMs);
  endOfToday.setHours(23, 59, 59, 999);
  const dueCutoffMs = endOfToday.getTime();

  for (const word of bookWords) {
    const progress = progressMap.get(word.wordKey);
    if (!progress || progress.fsrsCard.reps === 0) {
      unseenCandidates.push(word);
      continue;
    }

    if (studiedTodayKeys.has(word.wordKey)) {
      continue;
    }

    if (progress.fsrsCard.due <= dueCutoffMs) {
      // Lower priority number = study sooner
      const stateBias =
        progress.fsrsCard.state === 3 || progress.fsrsCard.state === 1 ? -100 : 0;
      const leechBias = progress.isLeech ? -40 : -progress.weakScore * 3;
      const elapsedDays = progress.fsrsCard.lastReview
        ? (nowMs - progress.fsrsCard.lastReview) / MS_PER_DAY
        : 1;
      const retrievability = forgettingCurve(
        elapsedDays,
        Math.max(0.1, progress.fsrsCard.stability)
      );
      dueCandidates.push({
        word,
        priority: stateBias + leechBias + retrievability * 10,
      });
    }
  }

  dueCandidates.sort((a, b) => a.priority - b.priority);

  const totalDueCount = dueCandidates.length;
  const effectiveCap = Math.max(0, dailyReviewCap);
  const cappedDueReviews = dueCandidates.slice(0, effectiveCap).map((item) => item.word);

  const alreadyLearnedNewToday = todayLog?.newLearnedWords.length ?? 0;
  const remainingNewTarget = reviewOnlyMode
    ? 0
    : Math.max(0, dailyNewWords - alreadyLearnedNewToday);

  const orderedUnseen =
    newWordOrder === 'random'
      ? [...unseenCandidates].sort(
          (a, b) =>
            deterministicWordShuffleScore(a.wordbookId, a.wordKey) -
            deterministicWordShuffleScore(b.wordbookId, b.wordKey)
        )
      : unseenCandidates;

  const newWords = orderedUnseen.slice(0, remainingNewTarget);

  return {
    dueReviews: cappedDueReviews,
    newWords,
    totalDueCount,
    cappedDueCount: Math.max(0, totalDueCount - cappedDueReviews.length),
    remainingNewTarget,
  };
}
