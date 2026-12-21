import { db } from './schema';
import { recordSyncDeletions } from '../engine/cloudSync';
import { createEmptyCard, forgettingCurve, scheduleCard, updateWeakScore } from '../engine/fsrs';
import type {
  FsrsRating,
  PhraseItem,
  PhraseTrack,
  PhraseUnit,
  UserPhraseProgress,
} from '../types';
import { getLocalDateKey } from '../utils/date';

const TRACK_JSON_PATH: Record<PhraseTrack, string> = {
  daily: '/phrases/daily-spoken.json',
  exam: '/phrases/exam-collocations.json',
};

const loadedTracks = new Set<PhraseTrack>();

interface RawBuiltinPhraseUnit {
  id: string;
  track: PhraseTrack;
  unitNumber: number;
  title: string;
  subtitle: string;
  cefrLevel: PhraseUnit['cefrLevel'];
  items: PhraseItem[];
}

export async function ensureBuiltinPhrasesLoaded(track: PhraseTrack): Promise<PhraseUnit[]> {
  const existing = await db.phraseUnits.where('track').equals(track).toArray();
  const hasAllBuiltin = existing.filter((u) => u.isBuiltin).length >= 10;

  if (!loadedTracks.has(track) && !hasAllBuiltin) {
    try {
      const res = await fetch(TRACK_JSON_PATH[track]);
      if (res.ok) {
        const rawList = (await res.json()) as RawBuiltinPhraseUnit[];
        const now = Date.now();
        const toPut: PhraseUnit[] = rawList.map((u) => ({
          ...u,
          isBuiltin: true,
          createdAt: now + u.unitNumber,
        }));
        await db.phraseUnits.bulkPut(toPut);
        loadedTracks.add(track);
      }
    } catch {
      // Offline fallback: return whatever is already in IndexedDB
    }
  } else {
    loadedTracks.add(track);
  }

  const finalUnits = await db.phraseUnits.where('track').equals(track).toArray();
  return finalUnits.sort((a, b) => a.unitNumber - b.unitNumber);
}

export async function recordPhraseReview(params: {
  phraseId: string;
  unitId: string;
  track: PhraseTrack;
  rating: FsrsRating;
  nowMs?: number;
}): Promise<UserPhraseProgress> {
  const { phraseId, unitId, track, rating, nowMs = Date.now() } = params;
  const dateKey = getLocalDateKey(new Date(nowMs));

  const existing = await db.phraseProgress.get(phraseId);
  const currentCard = existing?.fsrsCard ?? createEmptyCard(nowMs);
  const nextCard = scheduleCard(currentCard, rating, nowMs);
  const { weakScore, isLeech } = updateWeakScore(
    existing?.weakScore ?? 0,
    rating,
    nextCard.lapses
  );

  const updated: UserPhraseProgress = {
    phraseId,
    unitId,
    track,
    fsrsCard: nextCard,
    weakScore,
    isLeech,
    lastReviewedAt: nowMs,
    firstLearnedDate: existing?.firstLearnedDate ?? dateKey,
  };

  await db.phraseProgress.put(updated);
  return updated;
}

export interface DuePhraseReviewItem {
  item: PhraseItem;
  unit: PhraseUnit;
  progress: UserPhraseProgress;
}

export async function getDuePhrasesForReview(
  track?: PhraseTrack,
  nowMs: number = Date.now()
): Promise<DuePhraseReviewItem[]> {
  const units = track
    ? await ensureBuiltinPhrasesLoaded(track)
    : [
        ...(await ensureBuiltinPhrasesLoaded('daily')),
        ...(await ensureBuiltinPhrasesLoaded('exam')),
      ];

  const allProgress = track
    ? await db.phraseProgress.where('track').equals(track).toArray()
    : await db.phraseProgress.toArray();

  const itemLookup = new Map<string, { item: PhraseItem; unit: PhraseUnit }>();
  for (const unit of units) {
    for (const item of unit.items) {
      itemLookup.set(item.id, { item, unit });
    }
  }

  const dueScored: Array<{ entry: DuePhraseReviewItem; priority: number }> = [];

  for (const progress of allProgress) {
    if (progress.fsrsCard.reps === 0 || progress.fsrsCard.due > nowMs) continue;
    const found = itemLookup.get(progress.phraseId);
    if (!found) continue;

    const elapsedDays = progress.fsrsCard.lastReview
      ? (nowMs - progress.fsrsCard.lastReview) / 86_400_000
      : 1;
    const retrievability = forgettingCurve(elapsedDays, Math.max(0.1, progress.fsrsCard.stability));
    const priority = (progress.isLeech ? -40 : -progress.weakScore * 3) + retrievability * 10;

    dueScored.push({
      entry: { item: found.item, unit: found.unit, progress },
      priority,
    });
  }

  dueScored.sort((a, b) => a.priority - b.priority);
  return dueScored.map((d) => d.entry);
}

export async function saveCustomPhraseUnits(units: PhraseUnit[]): Promise<void> {
  if (units.length === 0) return;
  await db.phraseUnits.bulkPut(units);
}

export async function deleteCustomPhraseUnit(unitId: string): Promise<void> {
  const unit = await db.phraseUnits.get(unitId);
  if (!unit || unit.isBuiltin) return;
  await db.transaction('rw', db.phraseUnits, db.phraseProgress, async () => {
    await db.phraseUnits.delete(unitId);
    await db.phraseProgress.where('unitId').equals(unitId).delete();
  });
  recordSyncDeletions('customPhraseUnits', [unitId]);
}
