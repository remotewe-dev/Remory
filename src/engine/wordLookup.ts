import { explainWordInContext } from '../ai/client';
import { db } from '../db/schema';
import type { AiConfig, WordItem, WordMeaning } from '../types';
import { normalizeWordKey } from '../utils/date';
import { isNativeApp, nativeAwareFetch } from '../utils/platform';
import { generateLemmaCandidates } from './lemma';

export { generateLemmaCandidates };

export interface WordLookupResult {
  query: string;
  word: string;
  baseWord: string;
  phoneticUs?: string;
  phoneticUk?: string;
  meanings: WordMeaning[];
  enDef?: string;
  mnemonic?: string;
  contextNoteZh?: string;
  source: 'local' | 'dict' | 'ai' | 'miss';
}

const memoryCache = new Map<string, WordLookupResult>();

function parseExplainString(explain: string): WordMeaning[] {
  const clean = explain.trim();
  if (!clean) return [];
  // Split compound Youdao explain like "n. 书店; v. 预订"
  const parts = clean
    .split(/(?=(?:^|\s)(?:n|v|vt|vi|adj|adv|prep|conj|pron|art|int|num|aux)\.\s*)/i)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return [{ pos: '', zh: clean }];

  return parts.map((segment) => {
    const match = segment.match(/^([a-zA-Z]{1,5}\.)\s*(.+)$/);
    if (match) {
      return { pos: match[1], zh: match[2].replace(/[;；]+$/, '').trim() };
    }
    return { pos: '', zh: segment.replace(/[;；]+$/, '').trim() };
  });
}

async function queryLocalDb(candidates: string[]): Promise<WordItem | undefined> {
  for (const cand of candidates) {
    const hit = await db.words.where('wordKey').equals(cand).first();
    if (hit) return hit;
  }
  return undefined;
}

const POS_ABBR_MAP: Record<string, string> = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
  preposition: 'prep.',
  conjunction: 'conj.',
  pronoun: 'pron.',
  interjection: 'int.',
  determiner: 'det.',
  article: 'art.',
  numeral: 'num.',
};

function extractPosFromExplain(explain: string): string {
  const matches = Array.from(
    explain.matchAll(/(?:^|[;\s；])(n|v|vt|vi|adj|adv|prep|conj|pron|art|int|num|aux)\./gi)
  ).map((m) => `${m[1].toLowerCase()}.`);
  return Array.from(new Set(matches)).slice(0, 2).join('/');
}

async function queryFreeOnlineDict(word: string): Promise<{
  word: string;
  pos: string;
  explain: string;
  phoneticUs: string;
  phoneticUk: string;
  enDef: string;
} | null> {
  if (isNativeApp()) {
    // Inside Android/iOS APK, call Youdao + FreeDict directly via native CapacitorHttp (zero CORS, China-direct)
    let explain = '';
    let matchedWord = word;
    let phoneticUs = '';
    let phoneticUk = '';
    let enDef = '';
    let freeDictPos = '';

    await Promise.all([
      nativeAwareFetch(
        `https://dict.youdao.com/suggest?num=3&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(word)}`,
        { timeoutMs: 4500 }
      )
        .then(async (r) => {
          if (!r.ok) return;
          const d = await r.json<{
            data?: { entries?: Array<{ entry?: string; explain?: string }> };
          }>();
          const entries = d.data?.entries ?? [];
          const exact =
            entries.find((e) => (e.entry || '').toLowerCase() === word.toLowerCase()) ??
            entries[0];
          if (exact?.explain) {
            explain = exact.explain.trim();
            matchedWord = exact.entry || word;
          }
        })
        .catch(() => {}),
      nativeAwareFetch(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`,
        { timeoutMs: 4500 }
      )
        .then(async (r) => {
          if (!r.ok) return;
          const arr = await r.json<
            Array<{
              phonetic?: string;
              phonetics?: Array<{ text?: string }>;
              meanings?: Array<{
                partOfSpeech?: string;
                definitions?: Array<{ definition?: string }>;
              }>;
            }>
          >();
          const first = arr[0];
          if (!first) return;
          const ph = first.phonetic || first.phonetics?.find((p) => p.text)?.text || '';
          phoneticUs = ph;
          phoneticUk = ph;
          enDef = first.meanings?.[0]?.definitions?.[0]?.definition || '';
          const posSet = Array.from(
            new Set(
              (first.meanings ?? [])
                .map((m) => POS_ABBR_MAP[(m.partOfSpeech || '').toLowerCase()] || '')
                .filter(Boolean)
            )
          ).slice(0, 2);
          freeDictPos = posSet.join('/');
        })
        .catch(() => {}),
    ]);

    const resolvedPos = extractPosFromExplain(explain) || freeDictPos;
    if (explain || enDef || resolvedPos) {
      return { word: matchedWord, pos: resolvedPos, explain, phoneticUs, phoneticUk, enDef };
    }
  } else {
    try {
      const res = await nativeAwareFetch(`/api/dict-lookup?word=${encodeURIComponent(word)}`, {
        timeoutMs: 4500,
      });
      if (res.ok) {
        const data = await res.json<{
          word?: string;
          pos?: string;
          explain?: string;
          phoneticUs?: string;
          phoneticUk?: string;
          enDef?: string;
        }>();
        const resolvedPos = (data.pos || '').trim() || extractPosFromExplain(data.explain || '');
        if (data.explain || data.enDef || resolvedPos) {
          return {
            word: data.word || word,
            pos: resolvedPos,
            explain: data.explain || '',
            phoneticUs: data.phoneticUs || '',
            phoneticUk: data.phoneticUk || '',
            enDef: data.enDef || '',
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // Browser direct fallback (Free Dictionary + MyMemory support CORS)
  try {
    const mmRes = await nativeAwareFetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=en|zh-CN`,
      { timeoutMs: 4500 }
    );
    if (mmRes.ok) {
      const mm = await mmRes.json<{ responseData?: { translatedText?: string } }>();
      const zh = (mm.responseData?.translatedText || '').trim();
      if (zh && zh.toLowerCase() !== word.toLowerCase()) {
        return { word, pos: '', explain: zh, phoneticUs: '', phoneticUk: '', enDef: '' };
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

const posHydrationCache = new Map<string, string | null>();
const posHydrationInFlight = new Map<string, Promise<string | null>>();

/**
 * Quietly resolves missing part-of-speech (e.g. "n.", "v.", "adj.") for a cloud-downloaded
 * word using the free dictionary endpoint (zero AI quota) and saves it permanently to IndexedDB.
 */
export async function hydrateWordPos(word: WordItem): Promise<WordItem | null> {
  if (!word || word.meanings.some((m) => Boolean(m.pos?.trim()))) {
    return null;
  }

  const key = normalizeWordKey(word.word);
  if (!key) return null;

  let resolvedPos: string | null | undefined = posHydrationCache.get(key);
  if (resolvedPos === undefined) {
    let pending = posHydrationInFlight.get(key);
    if (!pending) {
      pending = queryFreeOnlineDict(word.word)
        .then((dict) => {
          const found = dict?.pos?.trim() || null;
          posHydrationCache.set(key, found);
          return found;
        })
        .catch(() => {
          posHydrationCache.set(key, null);
          return null;
        })
        .finally(() => {
          posHydrationInFlight.delete(key);
        });
      posHydrationInFlight.set(key, pending);
    }
    resolvedPos = await pending;
  }

  if (!resolvedPos) return null;

  const latest = (await db.words.get(word.id).catch(() => undefined)) ?? word;
  const updatedMeanings =
    latest.meanings.length > 0
      ? latest.meanings.map((m, idx) =>
          idx === 0 && !m.pos?.trim() ? { ...m, pos: resolvedPos! } : m
        )
      : [{ pos: resolvedPos, zh: '' }];

  const updatedWord: WordItem = {
    ...latest,
    meanings: updatedMeanings,
  };

  try {
    await db.words.put(updatedWord);
  } catch {
    // Still return updated in-memory object even if storage write fails
  }
  return updatedWord;
}

export async function lookupWordInstant(rawWord: string): Promise<WordLookupResult> {
  const cleanWord = rawWord.replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '');
  const lower = cleanWord.toLowerCase();
  if (!lower) {
    return {
      query: rawWord,
      word: rawWord,
      baseWord: rawWord,
      meanings: [],
      source: 'miss',
    };
  }

  const cached = memoryCache.get(lower);
  if (cached) return cached;

  const candidates = generateLemmaCandidates(cleanWord);

  // Layer 1: Local IndexedDB wordbooks (0~2ms)
  const localHit = await queryLocalDb(candidates);
  if (localHit) {
    const res: WordLookupResult = {
      query: cleanWord,
      word: cleanWord,
      baseWord: localHit.word,
      phoneticUs: localHit.phoneticUs,
      phoneticUk: localHit.phoneticUk,
      meanings: localHit.meanings,
      mnemonic: localHit.mnemonic,
      source: 'local',
    };
    memoryCache.set(lower, res);
    return res;
  }

  // Layer 2: Free edge dictionary proxy (/api/dict-lookup)
  const online = await queryFreeOnlineDict(lower);
  if (online && (online.explain || online.enDef)) {
    const meanings = online.explain
      ? parseExplainString(online.explain)
      : [{ pos: '', zh: online.enDef }];
    const res: WordLookupResult = {
      query: cleanWord,
      word: cleanWord,
      baseWord: online.word || cleanWord,
      phoneticUs: online.phoneticUs || undefined,
      phoneticUk: online.phoneticUk || undefined,
      meanings,
      enDef: online.enDef || undefined,
      source: 'dict',
    };
    memoryCache.set(lower, res);
    return res;
  }

  // Retry online lookup with primary stem if inflected
  if (candidates.length > 1) {
    const stemOnline = await queryFreeOnlineDict(candidates[1]);
    if (stemOnline && (stemOnline.explain || stemOnline.enDef)) {
      const res: WordLookupResult = {
        query: cleanWord,
        word: cleanWord,
        baseWord: stemOnline.word || candidates[1],
        phoneticUs: stemOnline.phoneticUs || undefined,
        phoneticUk: stemOnline.phoneticUk || undefined,
        meanings: stemOnline.explain
          ? parseExplainString(stemOnline.explain)
          : [{ pos: '', zh: stemOnline.enDef }],
        enDef: stemOnline.enDef || undefined,
        source: 'dict',
      };
      memoryCache.set(lower, res);
      return res;
    }
  }

  return {
    query: cleanWord,
    word: cleanWord,
    baseWord: cleanWord,
    meanings: [],
    source: 'miss',
  };
}

export async function lookupWordWithAiContext(
  config: AiConfig,
  rawWord: string,
  contextSentence?: string
): Promise<WordLookupResult> {
  const ai = await explainWordInContext(config, rawWord, contextSentence);
  const res: WordLookupResult = {
    query: rawWord,
    word: rawWord,
    baseWord: ai.baseWord || rawWord,
    phoneticUs: ai.phoneticUs || undefined,
    meanings: ai.meaningZh ? parseExplainString(ai.meaningZh) : [],
    contextNoteZh: ai.contextNoteZh || undefined,
    source: 'ai',
  };
  return res;
}

const READING_NOTEBOOK_ID = 'reading-notebook';

export async function saveWordToReadingNotebook(
  result: WordLookupResult,
  contextSentence?: string
): Promise<{ alreadyExists: boolean }> {
  const wordText = (result.baseWord || result.word).trim();
  const key = normalizeWordKey(wordText);
  if (!key) return { alreadyExists: false };

  const existingBook = await db.wordbooks.get(READING_NOTEBOOK_ID);
  if (!existingBook) {
    await db.wordbooks.put({
      id: READING_NOTEBOOK_ID,
      name: '阅读生词本',
      subtitle: '在语境短文与练习中点击查词收录的个人生词',
      category: 'custom',
      cefrLevel: 'B1',
      totalWords: 0,
      isBuiltin: false,
      createdAt: Date.now(),
    });
  }

  const wordId = `${READING_NOTEBOOK_ID}:${key}`;
  const existingWord = await db.words.get(wordId);
  if (existingWord) {
    return { alreadyExists: true };
  }

  const currentCount = await db.words.where('wordbookId').equals(READING_NOTEBOOK_ID).count();
  await db.words.put({
    id: wordId,
    wordbookId: READING_NOTEBOOK_ID,
    wordKey: key,
    word: wordText,
    phoneticUs: result.phoneticUs,
    phoneticUk: result.phoneticUk,
    meanings:
      result.meanings.length > 0 ? result.meanings : [{ pos: '', zh: '阅读查词收录' }],
    examples: contextSentence ? [{ en: contextSentence, zh: '' }] : [],
    mnemonic: result.mnemonic || result.contextNoteZh,
    frequencyRank: currentCount + 1,
  });

  await db.wordbooks.update(READING_NOTEBOOK_ID, { totalWords: currentCount + 1 });
  return { alreadyExists: false };
}
