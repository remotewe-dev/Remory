import { recordSyncDeletions } from '../engine/cloudSync';
import { db } from './schema';
import { parseCustomWordText } from './pure';
import type {
  CefrLevel,
  RawWordSeedItem,
  Wordbook,
  WordbookCategory,
  WordbookManifestEntry,
  WordItem,
} from '../types';
import { normalizeWordKey } from '../utils/date';

export { parseCustomWordText };

const FALLBACK_MANIFEST: WordbookManifestEntry[] = [
  {
    id: 'oxford-3000',
    name: '日常高频核心词',
    subtitle: '职场与日常生活最常用的核心词汇（Oxford 3000 精选）',
    category: 'daily',
    cefrLevel: 'B1',
    wordCount: 40,
    file: '/wordbooks/oxford-3000.json',
  },
  {
    id: 'cet4',
    name: '大学英语四级核心（CET-4）',
    subtitle: '四级真题高频核心词汇与搭配精讲',
    category: 'exam',
    cefrLevel: 'B1',
    wordCount: 40,
    file: '/wordbooks/cet4.json',
  },
  {
    id: 'cet6',
    name: '大学英语六级核心（CET-6）',
    subtitle: '六级高频进阶词汇与学术阅读必背词',
    category: 'exam',
    cefrLevel: 'B2',
    wordCount: 40,
    file: '/wordbooks/cet6.json',
  },
  {
    id: 'ielts',
    name: '雅思高分核心（IELTS）',
    subtitle: '雅思听说读写高频学术与话题核心词汇',
    category: 'exam',
    cefrLevel: 'B2',
    wordCount: 40,
    file: '/wordbooks/ielts.json',
  },
  {
    id: 'toefl',
    name: '托福学术核心（TOEFL）',
    subtitle: '托福阅读与听力常考学术核心词汇',
    category: 'exam',
    cefrLevel: 'C1',
    wordCount: 40,
    file: '/wordbooks/toefl.json',
  },
];

export async function fetchWordbookManifest(): Promise<WordbookManifestEntry[]> {
  try {
    const res = await fetch('/wordbooks/manifest.json');
    if (!res.ok) return FALLBACK_MANIFEST;
    const data = (await res.json()) as WordbookManifestEntry[];
    return Array.isArray(data) && data.length > 0 ? data : FALLBACK_MANIFEST;
  } catch {
    return FALLBACK_MANIFEST;
  }
}

export async function ensureBuiltinWordbookCatalog(): Promise<Wordbook[]> {
  const manifest = await fetchWordbookManifest();
  const existing = await db.wordbooks.toArray();
  const existingMap = new Map(existing.map((b) => [b.id, b]));

  const toPut: Wordbook[] = [];
  for (const entry of manifest) {
    const found = existingMap.get(entry.id);
    if (!found) {
      toPut.push({
        id: entry.id,
        name: entry.name,
        subtitle: entry.subtitle,
        category: entry.category,
        cefrLevel: entry.cefrLevel,
        totalWords: entry.wordCount,
        isBuiltin: true,
        sourceFile: entry.file,
        createdAt: Date.now(),
      });
    } else if (
      found.totalWords <= entry.wordCount &&
      (found.sourceFile !== entry.file || found.name !== entry.name)
    ) {
      toPut.push({
        ...found,
        name: entry.name,
        subtitle: entry.subtitle,
        sourceFile: entry.file,
      });
    }
  }

  if (toPut.length > 0) {
    await db.wordbooks.bulkPut(toPut);
  }
  return db.wordbooks.toArray();
}

export async function ensureWordbookLoaded(wordbookId: string): Promise<number> {
  const existingCount = await db.words.where('wordbookId').equals(wordbookId).count();
  const book = await db.wordbooks.get(wordbookId);
  if (!book) return 0;

  if (existingCount > 0 && (!book.isBuiltin || existingCount >= book.totalWords)) {
    return existingCount;
  }

  if (!book.isBuiltin || !book.sourceFile) {
    return existingCount;
  }

  const res = await fetch(book.sourceFile);
  if (!res.ok) {
    throw new Error(`无法加载内置词库文件：${book.sourceFile}`);
  }
  const rawItems = (await res.json()) as RawWordSeedItem[];
  const wordItems: WordItem[] = [];
  const seenKeys = new Set<string>();

  rawItems.forEach((raw, idx) => {
    const key = normalizeWordKey(raw.word);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);

    wordItems.push({
      id: `${wordbookId}:${key}`,
      wordbookId,
      wordKey: key,
      word: raw.word.trim(),
      phoneticUs: raw.phoneticUs,
      phoneticUk: raw.phoneticUk,
      meanings:
        raw.meanings && raw.meanings.length > 0
          ? raw.meanings
          : [{ pos: 'n.', zh: '待补充释义' }],
      examples: raw.examples ?? [],
      collocations: raw.collocations ?? [],
      mnemonic: raw.mnemonic,
      frequencyRank: idx + 1,
    });
  });

  await db.transaction('rw', db.words, db.wordbooks, async () => {
    await db.words.where('wordbookId').equals(wordbookId).delete();
    await db.words.bulkPut(wordItems);
    await db.wordbooks.update(wordbookId, { totalWords: wordItems.length });
  });

  return wordItems.length;
}

export async function createCustomWordbook(params: {
  name: string;
  subtitle: string;
  category: WordbookCategory;
  cefrLevel: CefrLevel;
  words: RawWordSeedItem[];
}): Promise<Wordbook> {
  const id = `${params.category}-${Date.now().toString(36)}`;
  const uniqueMap = new Map<string, WordItem>();

  params.words.forEach((raw, idx) => {
    const key = normalizeWordKey(raw.word);
    if (!key || uniqueMap.has(key)) return;
    uniqueMap.set(key, {
      id: `${id}:${key}`,
      wordbookId: id,
      wordKey: key,
      word: raw.word.trim(),
      phoneticUs: raw.phoneticUs,
      phoneticUk: raw.phoneticUk,
      meanings:
        raw.meanings && raw.meanings.length > 0
          ? raw.meanings
          : [{ pos: '', zh: '待 AI 补全释义' }],
      examples: raw.examples ?? [],
      collocations: raw.collocations ?? [],
      mnemonic: raw.mnemonic,
      frequencyRank: idx + 1,
    });
  });

  const wordList = Array.from(uniqueMap.values());
  const book: Wordbook = {
    id,
    name: params.name.trim() || '自定义词单',
    subtitle: params.subtitle.trim() || '个人导入词单',
    category: params.category,
    cefrLevel: params.cefrLevel,
    totalWords: wordList.length,
    isBuiltin: false,
    createdAt: Date.now(),
  };

  await db.transaction('rw', db.wordbooks, db.words, async () => {
    await db.wordbooks.put(book);
    if (wordList.length > 0) {
      await db.words.bulkPut(wordList);
    }
  });

  return book;
}

export async function deleteCustomWordbook(wordbookId: string): Promise<void> {
  const book = await db.wordbooks.get(wordbookId);
  if (!book || book.isBuiltin) return;
  await db.transaction('rw', db.wordbooks, db.words, async () => {
    await db.words.where('wordbookId').equals(wordbookId).delete();
    await db.wordbooks.delete(wordbookId);
  });
  recordSyncDeletions('customWordbooks', [wordbookId]);
}
