import { db } from '../db/schema';
import { scheduleAutoSync } from '../engine/cloudSync';
import {
  createEmptyCard,
  scheduleCard,
  updateWeakScore,
  WEAK_WORD_SCORE_THRESHOLD,
} from '../engine/fsrs';
import type { DailyLog, FsrsRating, UserWordProgress, WordItem } from '../types';
import { getLocalDateKey, normalizeWordKey } from '../utils/date';

async function getOrCreateDailyLog(dateKey: string): Promise<DailyLog> {
  const existing = await db.dailyLogs.get(dateKey);
  if (existing) return existing;
  return {
    date: dateKey,
    newLearnedWords: [],
    reviewedWords: [],
    weakWords: [],
    completedContextStudio: false,
    studySeconds: 0,
    quizTotal: 0,
    quizCorrect: 0,
  };
}

export async function recordWordReview(params: {
  wordKey: string;
  rating: FsrsRating;
  isNewWord: boolean;
  elapsedSeconds?: number;
  nowMs?: number;
}): Promise<UserWordProgress> {
  const { wordKey, rating, isNewWord, elapsedSeconds = 8, nowMs = Date.now() } = params;
  const normalized = normalizeWordKey(wordKey);
  const dateKey = getLocalDateKey(new Date(nowMs));

  let updatedProgress!: UserWordProgress;

  await db.transaction('rw', db.userWordProgress, db.dailyLogs, async () => {
    const existing = await db.userWordProgress.get(normalized);
    const currentCard = existing?.fsrsCard ?? createEmptyCard(nowMs);
    const nextCard = scheduleCard(currentCard, rating, nowMs);
    const { weakScore, isLeech } = updateWeakScore(
      existing?.weakScore ?? 0,
      rating,
      nextCard.lapses
    );

    updatedProgress = {
      wordKey: normalized,
      fsrsCard: nextCard,
      weakScore,
      isLeech,
      lastReviewedAt: nowMs,
      firstLearnedDate: existing?.firstLearnedDate ?? dateKey,
    };

    await db.userWordProgress.put(updatedProgress);

    const log = await getOrCreateDailyLog(dateKey);
    if (isNewWord && !log.newLearnedWords.includes(normalized)) {
      log.newLearnedWords.push(normalized);
    } else if (!isNewWord && !log.reviewedWords.includes(normalized)) {
      log.reviewedWords.push(normalized);
    }

    if (rating === 1 || rating === 2 || isLeech) {
      if (!log.weakWords.includes(normalized)) {
        log.weakWords.push(normalized);
      }
    }

    log.studySeconds += Math.max(1, Math.min(180, Math.round(elapsedSeconds)));
    await db.dailyLogs.put(log);
  });

  scheduleAutoSync(4000);
  return updatedProgress;
}

/**
 * Called when a user passes an in-session reinforcement quiz (choice or spelling)
 * for a Learning/Relearning word so it cleanly graduates to tomorrow's FSRS review.
 */
export async function recordReinforcementPass(
  wordKey: string,
  nowMs: number = Date.now()
): Promise<UserWordProgress | null> {
  const normalized = normalizeWordKey(wordKey);
  if (!normalized) return null;

  let updated: UserWordProgress | null = null;
  await db.transaction('rw', db.userWordProgress, async () => {
    const existing = await db.userWordProgress.get(normalized);
    if (!existing) return;
    if (existing.fsrsCard.state !== 1 && existing.fsrsCard.state !== 3) {
      updated = existing;
      return;
    }
    const nextCard = {
      ...existing.fsrsCard,
      state: 2 as const,
      scheduledDays: Math.max(1, existing.fsrsCard.scheduledDays || 1),
      due: nowMs + 24 * 60 * 60 * 1000,
      lastReview: nowMs,
    };
    updated = {
      ...existing,
      fsrsCard: nextCard,
      lastReviewedAt: nowMs,
    };
    await db.userWordProgress.put(updated);
  });
  if (updated) {
    scheduleAutoSync(4000);
  }
  return updated;
}

export async function recordWeaknessFromDrills(
  wrongWordKeys: string[],
  delta: number = 1.2
): Promise<UserWordProgress[]> {
  if (wrongWordKeys.length === 0) return [];
  const dateKey = getLocalDateKey();
  const updatedList: UserWordProgress[] = [];

  await db.transaction('rw', db.userWordProgress, db.dailyLogs, async () => {
    const log = await getOrCreateDailyLog(dateKey);
    for (const rawKey of wrongWordKeys) {
      const key = normalizeWordKey(rawKey);
      if (!key) continue;
      const existing = await db.userWordProgress.get(key);
      if (existing) {
        const nextScore = Math.min(10, Number((existing.weakScore + delta).toFixed(1)));
        const nextProgress: UserWordProgress = {
          ...existing,
          weakScore: nextScore,
          isLeech:
            nextScore >= WEAK_WORD_SCORE_THRESHOLD ||
            (existing.fsrsCard.lapses >= 3 && nextScore >= 1.5),
        };
        await db.userWordProgress.put(nextProgress);
        updatedList.push(nextProgress);
      }
      if (!log.weakWords.includes(key)) {
        log.weakWords.push(key);
      }
    }
    await db.dailyLogs.put(log);
  });
  scheduleAutoSync(4000);
  return updatedList;
}

export async function markTodayContextCompleted(stats: {
  quizCorrect?: number;
  quizTotal?: number;
  studySeconds?: number;
}): Promise<void> {
  const dateKey = getLocalDateKey();
  await db.transaction('rw', db.dailyLogs, async () => {
    const log = await getOrCreateDailyLog(dateKey);
    log.completedContextStudio = true;
    log.quizCorrect += stats.quizCorrect ?? 0;
    log.quizTotal += stats.quizTotal ?? 0;
    log.studySeconds += stats.studySeconds ?? 120;
    await db.dailyLogs.put(log);
  });
  scheduleAutoSync(2500);
}

export async function getTodayWordsForContext(activeWordbookId: string): Promise<{
  todayWords: WordItem[];
  weakWordKeys: string[];
}> {
  const dateKey = getLocalDateKey();
  const log = await db.dailyLogs.get(dateKey);
  const keys = Array.from(
    new Set([
      ...(log?.weakWords ?? []),
      ...(log?.newLearnedWords ?? []),
      ...(log?.reviewedWords ?? []),
    ])
  );

  const bookWords = await db.words.where('wordbookId').equals(activeWordbookId).toArray();
  const byKey = new Map(bookWords.map((w) => [w.wordKey, w]));

  const resolved: WordItem[] = [];
  for (const key of keys) {
    let found = byKey.get(key);
    if (!found) {
      found = await db.words.where('wordKey').equals(key).first();
    }
    if (found) resolved.push(found);
  }

  return {
    todayWords: resolved,
    weakWordKeys: log?.weakWords ?? [],
  };
}
