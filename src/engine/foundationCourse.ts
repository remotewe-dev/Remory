import { recordSyncDeletions, scheduleAutoSync } from './cloudSync';
import type { FoundationLesson, FoundationLessonProgress } from '../types';
import { getLocalDateKey } from '../utils/date';

export const FOUNDATION_PROGRESS_KEY = 'remory-foundation-progress-v1';
export const CUSTOM_FOUNDATION_LESSONS_KEY = 'remory-foundation-custom-v1';
export const TOTAL_FOUNDATION_LESSONS = 20;

let cachedLessons: FoundationLesson[] | null = null;

export async function loadFoundationLessons(): Promise<FoundationLesson[]> {
  if (cachedLessons) return cachedLessons;
  const res = await fetch('/courses/foundation-grammar.json');
  if (!res.ok) {
    throw new Error(`加载基础句型课程失败（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as FoundationLesson[];
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('基础句型课程数据为空');
  }
  cachedLessons = [...data].sort((a, b) => a.unitNumber - b.unitNumber);
  return cachedLessons;
}

export function getCustomFoundationLessons(): FoundationLesson[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_FOUNDATION_LESSONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as FoundationLesson[])
      .filter((item) => item && typeof item.id === 'string' && Array.isArray(item.formulas))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  } catch {
    return [];
  }
}

export function saveCustomFoundationLesson(lesson: FoundationLesson): FoundationLesson[] {
  const existing = getCustomFoundationLessons().filter((l) => l.id !== lesson.id);
  const next = [{ ...lesson, isCustom: true, stage: 'AI 专属补课' as const }, ...existing];
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CUSTOM_FOUNDATION_LESSONS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  scheduleAutoSync(2500);
  return next;
}

export function deleteCustomFoundationLesson(lessonId: string): FoundationLesson[] {
  const next = getCustomFoundationLessons().filter((l) => l.id !== lessonId);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CUSTOM_FOUNDATION_LESSONS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
  recordSyncDeletions('customFoundationLessons', [lessonId]);
  return next;
}

export function getFoundationProgressMap(): Record<string, FoundationLessonProgress> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FOUNDATION_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, FoundationLessonProgress>;
  } catch {
    return {};
  }
}

export function saveFoundationLessonResult(
  lessonId: string,
  score: number,
  totalExercises: number
): Record<string, FoundationLessonProgress> {
  const map = getFoundationProgressMap();
  const prev = map[lessonId];
  const now = Date.now();
  const today = getLocalDateKey(new Date(now));

  const nextRecord: FoundationLessonProgress = {
    lessonId,
    completedAt: now,
    completedDate: today,
    bestScore: Math.max(prev?.bestScore ?? 0, score),
    totalExercises: Math.max(prev?.totalExercises ?? 0, totalExercises),
  };

  const nextMap: Record<string, FoundationLessonProgress> = {
    ...map,
    [lessonId]: nextRecord,
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(FOUNDATION_PROGRESS_KEY, JSON.stringify(nextMap));
    } catch {
      // Ignore storage quota errors
    }
  }

  scheduleAutoSync(2500);
  return nextMap;
}

export interface FoundationProgressSummary {
  completedCount: number;
  totalCount: number;
  nextUnitNumber: number;
  allCompleted: boolean;
  completedToday: boolean;
}

export function getFoundationProgressSummary(
  totalCount: number = TOTAL_FOUNDATION_LESSONS
): FoundationProgressSummary {
  const map = getFoundationProgressMap();
  const todayKey = getLocalDateKey();

  let completedCount = 0;
  let nextUnitNumber = totalCount;
  let foundIncomplete = false;
  let completedToday = false;

  for (let n = 1; n <= totalCount; n += 1) {
    const id = `fnd-${String(n).padStart(2, '0')}`;
    const rec = map[id];
    if (rec && rec.completedAt > 0) {
      completedCount += 1;
      if (
        rec.completedDate === todayKey ||
        getLocalDateKey(new Date(rec.completedAt)) === todayKey
      ) {
        completedToday = true;
      }
    } else if (!foundIncomplete) {
      foundIncomplete = true;
      nextUnitNumber = n;
    }
  }

  // Also count completing an AI custom foundation lesson today
  if (!completedToday) {
    for (const rec of Object.values(map)) {
      if (
        rec &&
        rec.completedAt > 0 &&
        (rec.completedDate === todayKey ||
          getLocalDateKey(new Date(rec.completedAt)) === todayKey)
      ) {
        completedToday = true;
        break;
      }
    }
  }

  return {
    completedCount,
    totalCount,
    nextUnitNumber: foundIncomplete ? nextUnitNumber : totalCount,
    allCompleted: completedCount >= totalCount,
    completedToday,
  };
}

export interface WordOrderTile {
  tileId: number;
  text: string;
}

export function createShuffledWordTiles(
  wordBank: string[],
  correctOrder: string[]
): WordOrderTile[] {
  const tiles: WordOrderTile[] = wordBank.map((text, idx) => ({
    tileId: idx,
    text,
  }));
  if (tiles.length <= 1) return tiles;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    for (let i = tiles.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    const sameAsAnswer = tiles.every((t, idx) => t.text === correctOrder[idx]);
    if (!sameAsAnswer) return tiles;
  }

  return [...tiles.slice(1), tiles[0]];
}

export function splitExampleWithHighlights(
  sentence: string,
  highlight?: string
): Array<{ text: string; highlighted: boolean }> {
  if (!highlight?.trim()) {
    return [{ text: sentence, highlighted: false }];
  }

  // Support multi-part highlights separated by "..." or "…" (e.g. "The reason why ... is that")
  const parts = highlight
    .split(/\.\.\.|…/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return [{ text: sentence, highlighted: false }];
  }

  const escaped = parts
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const tokens = sentence.split(regex).filter((t) => t.length > 0);
  if (tokens.length <= 1) {
    return [{ text: sentence, highlighted: false }];
  }

  const lowerParts = new Set(parts.map((p) => p.toLowerCase()));
  return tokens.map((token) => ({
    text: token,
    highlighted: lowerParts.has(token.toLowerCase()),
  }));
}
