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

const IRREGULAR_BASE_MAP: Record<string, string> = {
  am: 'be',
  is: 'be',
  are: 'be',
  was: 'be',
  were: 'be',
  been: 'be',
  being: 'be',
  has: 'have',
  had: 'have',
  having: 'have',
  does: 'do',
  did: 'do',
  done: 'do',
  went: 'go',
  gone: 'go',
  took: 'take',
  taken: 'take',
  made: 'make',
  came: 'come',
  got: 'get',
  gotten: 'get',
  ran: 'run',
  gave: 'give',
  given: 'give',
  broke: 'break',
  broken: 'break',
  fell: 'fall',
  fallen: 'fall',
  found: 'find',
  held: 'hold',
  kept: 'keep',
  left: 'leave',
  paid: 'pay',
  stood: 'stand',
  brought: 'bring',
  built: 'build',
  caught: 'catch',
  drew: 'draw',
  drawn: 'draw',
  felt: 'feel',
  met: 'meet',
  said: 'say',
  saw: 'see',
  seen: 'see',
  sent: 'send',
  spent: 'spend',
  spoke: 'speak',
  spoken: 'speak',
  told: 'tell',
  thought: 'think',
  wrote: 'write',
  written: 'write',
  knew: 'know',
  known: 'know',
  grew: 'grow',
  grown: 'grow',
  wore: 'wear',
  worn: 'wear',
  threw: 'throw',
  thrown: 'throw',
  led: 'lead',
  dealt: 'deal',
  lost: 'lose',
  meant: 'mean',
  began: 'begin',
  begun: 'begin',
  chose: 'choose',
  chosen: 'choose',
  drove: 'drive',
  driven: 'drive',
  ate: 'eat',
  eaten: 'eat',
  forgot: 'forget',
  forgotten: 'forget',
  hid: 'hide',
  hidden: 'hide',
  laid: 'lay',
  lain: 'lie',
  rose: 'rise',
  risen: 'rise',
  shook: 'shake',
  shaken: 'shake',
  shown: 'show',
  struck: 'strike',
  stuck: 'stick',
  swept: 'sweep',
  won: 'win',
};

function expandWordLemmas(word: string): Set<string> {
  const lower = word.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
  const set = new Set<string>();
  if (!lower) return set;
  set.add(lower);
  const irregular = IRREGULAR_BASE_MAP[lower];
  if (irregular) set.add(irregular);
  for (const cand of generateLemmaCandidates(lower)) {
    set.add(cand);
    const irr = IRREGULAR_BASE_MAP[cand];
    if (irr) set.add(irr);
  }
  return set;
}

interface MatchedWordPos {
  rawIdx: number;
  phraseCoreToken: string;
}

function findMatchedPhraseWordPositions(sentence: string, phrase: string): {
  rawParts: string[];
  matches: MatchedWordPos[];
} {
  // Split preserving whitespace and punctuation cleanly
  const rawParts = sentence.split(/([A-Za-z][A-Za-z'-]*)/g).filter((s) => s.length > 0);
  const core = stripPlaceholders(phrase);
  const coreTokens = core.split(' ').filter(Boolean);
  if (coreTokens.length === 0) return { rawParts, matches: [] };

  const wordEntries: Array<{ rawIdx: number; lemmas: Set<string> }> = [];
  rawParts.forEach((part, idx) => {
    if (/^[A-Za-z]/.test(part)) {
      wordEntries.push({ rawIdx: idx, lemmas: expandWordLemmas(part) });
    }
  });

  if (wordEntries.length === 0) return { rawParts, matches: [] };

  const coreSets = coreTokens.map((t) => expandWordLemmas(t));

  // Try starting at each sentence word position to find the tightest ordered match
  for (let start = 0; start < wordEntries.length; start += 1) {
    let firstHit = false;
    for (const c of coreSets[0]) {
      if (wordEntries[start].lemmas.has(c)) {
        firstHit = true;
        break;
      }
    }
    if (!firstHit) continue;

    const found: MatchedWordPos[] = [
      { rawIdx: wordEntries[start].rawIdx, phraseCoreToken: coreTokens[0] },
    ];
    let lastWordIdx = start;
    let ok = true;

    for (let k = 1; k < coreTokens.length; k += 1) {
      let hitWordIdx = -1;
      for (let j = lastWordIdx + 1; j < wordEntries.length && j <= lastWordIdx + 4; j += 1) {
        for (const c of coreSets[k]) {
          if (wordEntries[j].lemmas.has(c)) {
            hitWordIdx = j;
            break;
          }
        }
        if (hitWordIdx !== -1) break;
      }
      if (hitWordIdx === -1) {
        ok = false;
        break;
      }
      found.push({ rawIdx: wordEntries[hitWordIdx].rawIdx, phraseCoreToken: coreTokens[k] });
      lastWordIdx = hitWordIdx;
    }

    if (ok) {
      return { rawParts, matches: found };
    }
  }

  return { rawParts, matches: [] };
}

export interface HighlightedExampleSegment {
  text: string;
  highlight: boolean;
}

/**
 * Splits an English example sentence into normal and highlighted segments where the target phrase
 * (including verb inflections and split objects like "figure this out") appears.
 */
export function splitExampleWithPhraseHighlight(
  sentence: string,
  phrase: string
): HighlightedExampleSegment[] {
  const { rawParts, matches } = findMatchedPhraseWordPositions(sentence, phrase);
  if (matches.length === 0) {
    return [{ text: sentence, highlight: false }];
  }

  const matchedRawIndices = new Set(matches.map((m) => m.rawIdx));

  // If adjacent matched words are separated ONLY by whitespace, highlight the space between them too
  const highlightRaw = new Set<number>(matchedRawIndices);
  for (let i = 0; i < matches.length - 1; i += 1) {
    const a = matches[i].rawIdx;
    const b = matches[i + 1].rawIdx;
    if (b === a + 2 && /^\s+$/.test(rawParts[a + 1])) {
      highlightRaw.add(a + 1);
    }
  }

  const segments: HighlightedExampleSegment[] = [];
  rawParts.forEach((part, idx) => {
    const isHi = highlightRaw.has(idx);
    const prev = segments[segments.length - 1];
    if (prev && prev.highlight === isHi) {
      prev.text += part;
    } else {
      segments.push({ text: part, highlight: isHi });
    }
  });

  return segments;
}

const CONFUSABLE_PARTICLES = [
  'out',
  'up',
  'off',
  'on',
  'down',
  'in',
  'over',
  'away',
  'back',
  'for',
  'with',
  'into',
  'through',
  'about',
  'to',
  'by',
  'at',
  'from',
  'across',
  'around',
];

const PARTICLE_SET = new Set(CONFUSABLE_PARTICLES);

export interface MiniCheckpointQuestion {
  uid: string;
  item: PhraseItem;
  kind: 'particle_cloze' | 'meaning_choice';
  promptMain: string;
  promptSub?: string;
  options: Array<{ id: string; label: string; isCorrect: boolean }>;
  answerDisplay: string;
}

/**
 * Builds a fast 4-item Duolingo-style mini-checkpoint for a freshly studied chunk of phrases.
 * Automatically mixes phrasal-verb particle cloze questions (e.g. "figured ___") with
 * Chinese-to-English phrase choice questions.
 */
export function buildMiniCheckpointQuestions(
  batchItems: PhraseItem[],
  allUnitItems: PhraseItem[]
): MiniCheckpointQuestion[] {
  const pool = allUnitItems.length >= 4 ? allUnitItems : batchItems;

  return batchItems.map((item, idx) => {
    const firstEx = item.examples[0];

    // Prefer particle cloze on even items or when a clean phrasal particle exists in example 0
    if (firstEx) {
      const { rawParts, matches } = findMatchedPhraseWordPositions(firstEx.en, item.phrase);
      if (matches.length >= 2) {
        // Pick the last matched token that is a classic phrasal preposition/particle
        const particleMatch = [...matches]
          .reverse()
          .find((m) => PARTICLE_SET.has(m.phraseCoreToken));

        if (particleMatch && idx % 2 === 0) {
          const correctParticle = rawParts[particleMatch.rawIdx].toLowerCase();
          const maskedSentence = rawParts
            .map((part, pIdx) => (pIdx === particleMatch.rawIdx ? '____' : part))
            .join('');

          const distractors = CONFUSABLE_PARTICLES.filter(
            (p) => p !== correctParticle && !item.phrase.toLowerCase().split(/\s+/).includes(p)
          )
            .sort(() => Math.random() - 0.5)
            .slice(0, 3);

          const options = [
            { id: correctParticle, label: correctParticle, isCorrect: true },
            ...distractors.map((p) => ({ id: p, label: p, isCorrect: false })),
          ].sort(() => Math.random() - 0.5);

          return {
            uid: `mini-p-${item.id}-${idx}`,
            item,
            kind: 'particle_cloze',
            promptMain: maskedSentence,
            promptSub: `${firstEx.zh}（${item.zh}）`,
            options,
            answerDisplay: `${item.phrase}（空处填 ${correctParticle}）`,
          };
        }
      }
    }

    // Otherwise: Chinese meaning -> choose matching English phrase
    const distractors = pool
      .filter((x) => x.id !== item.id)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3);

    const options = [
      { id: item.id, label: item.phrase, isCorrect: true },
      ...distractors.map((d) => ({ id: d.id, label: d.phrase, isCorrect: false })),
    ].sort(() => Math.random() - 0.5);

    let maskedHint: string | undefined;
    if (firstEx) {
      const segs = splitExampleWithPhraseHighlight(firstEx.en, item.phrase);
      if (segs.some((s) => s.highlight)) {
        maskedHint = segs.map((s) => (s.highlight ? '______' : s.text)).join('');
      }
    }

    return {
      uid: `mini-m-${item.id}-${idx}`,
      item,
      kind: 'meaning_choice',
      promptMain: item.zh,
      promptSub: maskedHint,
      options,
      answerDisplay: item.phrase,
    };
  });
}
