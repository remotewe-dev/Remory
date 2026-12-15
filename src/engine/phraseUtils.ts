import { generateLemmaCandidates } from './lemma';
import type { CefrLevel, PhraseItem, PhraseTrack, PhraseUnit } from '../types';

function normalizeClean(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPlaceholders(phrase: string): string {
  return normalizeClean(
    phrase
      .replace(/\.\.\./g, ' ')
      .replace(/\b(sb|sth|someone|something|one's|ones)\b\.?/gi, ' ')
  );
}

/**
 * Checks whether a user's typed phrase answer matches the expected phrase,
 * tolerating pronouns (my/your/his/her for one's) and omitted placeholder words (sb./sth./...).
 */
export function isPhraseAnswerMatch(input: string, expectedPhrase: string): boolean {
  const cleanInput = normalizeClean(input);
  if (!cleanInput) return false;

  const exactClean = normalizeClean(expectedPhrase);
  if (cleanInput === exactClean) return true;

  const strippedExpected = stripPlaceholders(expectedPhrase);
  if (strippedExpected && cleanInput === strippedExpected) return true;

  // Replace possessive pronouns in user input to compare against "one's"
  const normalizedPronounInput = cleanInput.replace(
    /\b(my|your|his|her|our|their|its)\b/g,
    "one's"
  );
  if (normalizedPronounInput === exactClean) return true;

  // Also check if all significant words from expected phrase appear in order
  const expectedWords = strippedExpected.split(' ').filter(Boolean);
  const inputWords = cleanInput.split(' ').filter(Boolean);
  if (expectedWords.length >= 2 && inputWords.length >= expectedWords.length) {
    let cursor = 0;
    for (const w of inputWords) {
      if (cursor < expectedWords.length && (w === expectedWords[cursor] || generateLemmaCandidates(w).includes(expectedWords[cursor]))) {
        cursor += 1;
      }
    }
    if (cursor === expectedWords.length && inputWords.length <= expectedWords.length + 3) {
      return true;
    }
  }

  return false;
}

/**
 * Detects which target words or phrases were actually used inside a user's English turn.
 * Handles verb/noun inflections (e.g., "figured out" matches "figure out", "adapted" matches "adapt")
 * as well as split placeholders (e.g., "take my health for granted" matches "take for granted").
 */
export function detectMatchedTargetExpressions(
  userText: string,
  targets: string[]
): string[] {
  const cleanUser = normalizeClean(userText);
  if (!cleanUser || targets.length === 0) return [];

  const userTokens = cleanUser.split(' ').filter(Boolean);
  const userLemmaSets = userTokens.map((tok) => new Set([tok, ...generateLemmaCandidates(tok)]));

  const matched: string[] = [];

  for (const target of targets) {
    const core = stripPlaceholders(target);
    if (!core) continue;

    if (cleanUser.includes(core)) {
      matched.push(target);
      continue;
    }

    const coreTokens = core.split(' ').filter(Boolean);
    if (coreTokens.length === 0) continue;

    if (coreTokens.length === 1) {
      const targetWord = coreTokens[0];
      const targetLemmas = new Set([targetWord, ...generateLemmaCandidates(targetWord)]);
      const hit = userLemmaSets.some((set) => {
        for (const cand of targetLemmas) {
          if (set.has(cand)) return true;
        }
        return false;
      });
      if (hit) matched.push(target);
    } else {
      // Ordered match allowing up to 4 intervening words (handles "take our health for granted", "let me down")
      let pos = 0;
      let lastMatchIdx = -1;
      let ok = true;
      for (const expectedTok of coreTokens) {
        const expectedSet = new Set([expectedTok, ...generateLemmaCandidates(expectedTok)]);
        let foundIdx = -1;
        for (let i = pos; i < userLemmaSets.length; i += 1) {
          if (lastMatchIdx !== -1 && i - lastMatchIdx > 5) break;
          for (const cand of expectedSet) {
            if (userLemmaSets[i].has(cand)) {
              foundIdx = i;
              break;
            }
          }
          if (foundIdx !== -1) break;
        }
        if (foundIdx === -1) {
          ok = false;
          break;
        }
        lastMatchIdx = foundIdx;
        pos = foundIdx + 1;
      }
      if (ok) matched.push(target);
    }
  }

  return matched;
}

/**
 * Compares a spoken shadowing transcript against a reference English sentence,
 * returning per-word match highlights and overall accuracy percentage.
 */
export function scoreShadowingTranscript(
  transcript: string,
  referenceEn: string
): { tokens: Array<{ display: string; matched: boolean }>; accuracy: number } {
  const refDisplayTokens = referenceEn.trim().split(/\s+/).filter(Boolean);
  const spokenTokens = normalizeClean(transcript).split(' ').filter(Boolean);
  const spokenSet = new Set<string>();
  for (const s of spokenTokens) {
    spokenSet.add(s);
    for (const l of generateLemmaCandidates(s)) spokenSet.add(l);
  }

  let matchCount = 0;
  let totalCheckable = 0;

  const tokens = refDisplayTokens.map((display) => {
    const clean = normalizeClean(display);
    if (!clean) {
      return { display, matched: true };
    }
    totalCheckable += 1;
    const lemmas = [clean, ...generateLemmaCandidates(clean)];
    const matched = lemmas.some((c) => spokenSet.has(c));
    if (matched) matchCount += 1;
    return { display, matched };
  });

  const accuracy =
    totalCheckable > 0 ? Math.round((matchCount / totalCheckable) * 100) : 0;

  return { tokens, accuracy };
}

/**
 * Parses imported CSV / TXT / JSON phrase lists and automatically groups them
 * into 12-phrase learning units under the selected track.
 */
export function parseImportedPhraseUnits(params: {
  rawText: string;
  track: PhraseTrack;
  baseTitle: string;
  startUnitNumber: number;
  cefrLevel?: CefrLevel;
}): PhraseUnit[] {
  const { rawText, track, baseTitle, startUnitNumber, cefrLevel = 'B1' } = params;
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const parsedItems: PhraseItem[] = [];
  const seen = new Set<string>();

  const pushItem = (raw: {
    phrase: string;
    zh?: string;
    pattern?: string;
    usageTip?: string;
    exampleEn?: string;
    exampleZh?: string;
  }) => {
    const phrase = raw.phrase.replace(/\s+/g, ' ').trim();
    if (!phrase || !/[a-zA-Z]/.test(phrase)) return;
    const key = phrase.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const idx = parsedItems.length + 1;
    parsedItems.push({
      id: `custom-${track}-${Date.now()}-${idx}`,
      phrase,
      pattern: raw.pattern?.trim() || phrase,
      zh: raw.zh?.trim() || '（待补全释义）',
      usageTip: raw.usageTip?.trim() || undefined,
      cefrLevel,
      examples:
        raw.exampleEn?.trim()
          ? [{ en: raw.exampleEn.trim(), zh: raw.exampleZh?.trim() || '' }]
          : [],
    });
  };

  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed) as Array<Record<string, unknown>>;
      if (Array.isArray(arr)) {
        for (const row of arr) {
          const phrase = String(row.phrase ?? row.name ?? row.expression ?? '').trim();
          const zh = String(
            row.zh ??
              row.meaning ??
              (Array.isArray(row.trans) ? row.trans.join('；') : '') ??
              ''
          ).trim();
          const pattern = typeof row.pattern === 'string' ? row.pattern : undefined;
          const usageTip = typeof row.usageTip === 'string' ? row.usageTip : undefined;
          const examplesArr = Array.isArray(row.examples)
            ? (row.examples as Array<{ en?: string; zh?: string }>)
            : [];
          const exEn =
            examplesArr[0]?.en ?? (typeof row.exampleEn === 'string' ? row.exampleEn : undefined);
          const exZh =
            examplesArr[0]?.zh ?? (typeof row.exampleZh === 'string' ? row.exampleZh : undefined);
          pushItem({ phrase, zh, pattern, usageTip, exampleEn: exEn, exampleZh: exZh });
        }
      }
    } catch {
      // Fallback to line-by-line parsing below
    }
  }

  if (parsedItems.length === 0) {
    const lines = trimmed.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (/^phrase\s*[,|\t]/i.test(line)) continue;

      let parts: string[];
      if (line.includes('\t')) {
        parts = line.split('\t').map((s) => s.trim());
      } else if (line.includes(',')) {
        parts = line.split(',').map((s) => s.trim());
      } else if (/\s+[-–—:]\s+/.test(line)) {
        parts = line.split(/\s+[-–—:]\s+/).map((s) => s.trim());
      } else {
        const match = /^([a-zA-Z0-9'\-\s./]+?)\s+([\u4e00-\u9fa5].+)$/.exec(line);
        parts = match ? [match[1].trim(), match[2].trim()] : [line];
      }

      pushItem({
        phrase: parts[0] ?? '',
        zh: parts[1] ?? '',
        pattern: parts[2] || undefined,
        exampleEn: parts[3] || undefined,
        exampleZh: parts[4] || undefined,
      });
    }
  }

  if (parsedItems.length === 0) return [];

  const CHUNK_SIZE = 12;
  const units: PhraseUnit[] = [];
  const totalChunks = Math.ceil(parsedItems.length / CHUNK_SIZE);
  const now = Date.now();

  for (let i = 0; i < totalChunks; i += 1) {
    const slice = parsedItems.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    const unitNum = startUnitNumber + i;
    units.push({
      id: `custom-${track}-${now}-${i + 1}`,
      track,
      unitNumber: unitNum,
      title: totalChunks === 1 ? baseTitle : `${baseTitle}（第 ${i + 1} 组）`,
      subtitle: `自定义导入短语单元 · 共 ${slice.length} 条`,
      cefrLevel,
      items: slice,
      isBuiltin: false,
      createdAt: now + i,
    });
  }

  return units;
}
