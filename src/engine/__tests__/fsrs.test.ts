import { describe, expect, it } from 'vitest';
import {
  buildDailyStudyPlan,
  classifyMastery,
  createEmptyCard,
  forgettingCurve,
  isWeakWordProgress,
  previewRatings,
  scheduleCard,
  updateWeakScore,
} from '../fsrs';
import {
  advanceQueueAfterCardRating,
  createInitialStudyQueue,
} from '../sessionQueue';
import type { UserWordProgress, WordItem } from '../../types';

function makeWord(word: string, rank: number): WordItem {
  return {
    id: `book:${word}`,
    wordbookId: 'book',
    wordKey: word.toLowerCase(),
    word,
    meanings: [{ pos: 'n.', zh: `${word} 释义` }],
    examples: [],
    frequencyRank: rank,
  };
}

describe('FSRS-5 scheduling engine', () => {
  const baseTime = new Date('2026-12-14T08:00:00Z').getTime();

  it('orders intervals monotonically across Again < Hard < Good < Easy for a new card', () => {
    const card = createEmptyCard(baseTime);
    const previews = previewRatings(card, baseTime);

    expect(previews[1].due).toBeLessThan(previews[2].due);
    expect(previews[2].due).toBeLessThan(previews[3].due);
    expect(previews[3].due).toBeLessThan(previews[4].due);
    expect(previews[4].state).toBe(2);
    expect(previews[4].scheduledDays).toBeGreaterThanOrEqual(1);
  });

  it('grows stability after repeated Good reviews and resets state to Relearning on Again', () => {
    let card = createEmptyCard(baseTime);
    // Graduate new card via Easy
    card = scheduleCard(card, 4, baseTime);
    const firstInterval = card.scheduledDays;
    expect(firstInterval).toBeGreaterThanOrEqual(1);

    // Review right on due date with Good
    const secondReviewAt = card.due;
    const afterGood = scheduleCard(card, 3, secondReviewAt);
    expect(afterGood.scheduledDays).toBeGreaterThan(firstInterval);
    expect(afterGood.state).toBe(2);

    // Forget on next due date
    const afterForget = scheduleCard(afterGood, 1, afterGood.due);
    expect(afterForget.state).toBe(3);
    expect(afterForget.lapses).toBe(1);
    expect(afterForget.stability).toBeLessThan(afterGood.stability);
  });

  it('computes forgetting curve monotonically decreasing with elapsed days', () => {
    const r0 = forgettingCurve(0, 10);
    const r5 = forgettingCurve(5, 10);
    const r20 = forgettingCurve(20, 10);
    expect(r0).toBeCloseTo(1, 5);
    expect(r5).toBeLessThan(r0);
    expect(r20).toBeLessThan(r5);
  });

  it('tracks weakScore and flags leech words when forgotten repeatedly', () => {
    let state = updateWeakScore(0, 1, 1);
    expect(state.weakScore).toBe(2);
    expect(state.isLeech).toBe(false);
    expect(isWeakWordProgress(state)).toBe(false);

    state = updateWeakScore(state.weakScore, 2, 1);
    expect(state.weakScore).toBe(3);
    expect(state.isLeech).toBe(true);
    expect(isWeakWordProgress(state)).toBe(true);

    const recovered = updateWeakScore(state.weakScore, 4, 1);
    expect(recovered.weakScore).toBeLessThan(state.weakScore);
    expect(isWeakWordProgress(recovered)).toBe(false);

    // Even a historically lapsed word graduates out once weakScore recovers below 1.5
    const healedLapsed = updateWeakScore(2, 4, 4);
    expect(healedLapsed.weakScore).toBe(0.5);
    expect(healedLapsed.isLeech).toBe(false);
  });

  it('respects dailyReviewCap and reviewOnlyMode in buildDailyStudyPlan', () => {
    const words = Array.from({ length: 10 }, (_, i) => makeWord(`word${i + 1}`, i + 1));
    const progressMap = new Map<string, UserWordProgress>();

    // First 5 words are due reviews
    for (let i = 0; i < 5; i += 1) {
      progressMap.set(words[i].wordKey, {
        wordKey: words[i].wordKey,
        fsrsCard: {
          ...createEmptyCard(baseTime - 86400_000 * 3),
          due: baseTime - 1000,
          reps: 2,
          stability: 2,
          difficulty: 5,
          state: 2,
          lastReview: baseTime - 86400_000 * 2,
        },
        weakScore: i === 4 ? 4 : 0,
        isLeech: i === 4,
      });
    }

    const cappedPlan = buildDailyStudyPlan({
      bookWords: words,
      progressMap,
      dailyNewWords: 3,
      dailyReviewCap: 2,
      reviewOnlyMode: false,
      nowMs: baseTime,
    });

    expect(cappedPlan.dueReviews).toHaveLength(2);
    expect(cappedPlan.dueReviews[0].wordKey).toBe('word5'); // Leech prioritized first
    expect(cappedPlan.cappedDueCount).toBe(3);
    expect(cappedPlan.newWords).toHaveLength(3);

    const reviewOnlyPlan = buildDailyStudyPlan({
      bookWords: words,
      progressMap,
      dailyNewWords: 5,
      dailyReviewCap: 10,
      reviewOnlyMode: true,
      nowMs: baseTime,
    });

    expect(reviewOnlyPlan.newWords).toHaveLength(0);
    expect(reviewOnlyPlan.dueReviews).toHaveLength(5);
  });

  it('supports deterministic random shuffle vs sequential order for new words', () => {
    const words = Array.from({ length: 20 }, (_, i) => makeWord(`alpha${i + 1}`, i + 1));
    const emptyProgress = new Map<string, UserWordProgress>();

    const seqPlan = buildDailyStudyPlan({
      bookWords: words,
      progressMap: emptyProgress,
      dailyNewWords: 10,
      dailyReviewCap: 50,
      reviewOnlyMode: false,
      newWordOrder: 'sequential',
      nowMs: baseTime,
    });
    expect(seqPlan.newWords.map((w) => w.wordKey)).toEqual(
      words.slice(0, 10).map((w) => w.wordKey)
    );

    const randPlanA = buildDailyStudyPlan({
      bookWords: words,
      progressMap: emptyProgress,
      dailyNewWords: 10,
      dailyReviewCap: 50,
      reviewOnlyMode: false,
      newWordOrder: 'random',
      nowMs: baseTime,
    });
    const randPlanB = buildDailyStudyPlan({
      bookWords: words,
      progressMap: emptyProgress,
      dailyNewWords: 10,
      dailyReviewCap: 50,
      reviewOnlyMode: false,
      newWordOrder: 'random',
      nowMs: baseTime,
    });

    // Stable across reloads yet shuffled relative to sequential order
    expect(randPlanA.newWords.map((w) => w.wordKey)).toEqual(
      randPlanB.newWords.map((w) => w.wordKey)
    );
    expect(randPlanA.newWords.map((w) => w.wordKey)).not.toEqual(
      seqPlan.newWords.map((w) => w.wordKey)
    );
  });

  it('classifies mastery buckets accurately', () => {
    expect(classifyMastery(undefined)).toBe('unseen');
    expect(
      classifyMastery({
        wordKey: 'a',
        weakScore: 0,
        isLeech: false,
        fsrsCard: { ...createEmptyCard(), reps: 1, state: 1, stability: 1, scheduledDays: 0 },
      })
    ).toBe('learning');
    expect(
      classifyMastery({
        wordKey: 'b',
        weakScore: 0,
        isLeech: false,
        fsrsCard: { ...createEmptyCard(), reps: 4, state: 2, stability: 25, scheduledDays: 25 },
      })
    ).toBe('mastered');
  });
});

describe('Study session reinforcement queue', () => {
  it('re-inserts quiz items on Again/Hard in scientific mode but skips in fast mode', () => {
    const words = [makeWord('adapt', 1), makeWord('boost', 2), makeWord('clarify', 3)];
    const initial = createInitialStudyQueue([], words);

    const afterAgainScientific = advanceQueueAfterCardRating({
      queue: initial,
      currentIndex: 0,
      rating: 1,
      studyMode: 'scientific',
    });
    expect(afterAgainScientific.length).toBe(initial.length + 1);
    expect(afterAgainScientific.some((q) => q.kind === 'quiz_choice')).toBe(true);

    const afterHardScientific = advanceQueueAfterCardRating({
      queue: initial,
      currentIndex: 0,
      rating: 2,
      studyMode: 'scientific',
    });
    expect(afterHardScientific.some((q) => q.kind === 'quiz_spelling')).toBe(true);

    const afterAgainFast = advanceQueueAfterCardRating({
      queue: initial,
      currentIndex: 0,
      rating: 1,
      studyMode: 'fast',
    });
    expect(afterAgainFast.length).toBe(initial.length);
  });
});
