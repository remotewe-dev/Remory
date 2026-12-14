import type { CefrLevel, WordbookCategory, WordItem, WordMeaning } from '../types';
import { normalizeWordKey } from '../utils/date';

export interface CloudWordbookCatalogItem {
  id: string;
  name: string;
  subtitle: string;
  group: 'university' | 'abroad' | 'school_major' | 'daily_business';
  category: WordbookCategory;
  cefrLevel: CefrLevel;
  approxWords: string;
  tags: string[];
  candidateFiles: string[];
}

export const CLOUD_WORDBOOK_CATALOG: CloudWordbookCatalogItem[] = [
  {
    id: 'cet4',
    name: '大学英语四级完整词库（CET-4）',
    subtitle: '国内四级大纲完整词汇，含美/英音标与考纲释义',
    group: 'university',
    category: 'exam',
    cefrLevel: 'B1',
    approxWords: '约 2,600+ 词',
    tags: ['国内考试', '四级', '热门'],
    candidateFiles: ['CET4_T.json', 'CET4_3_T.json'],
  },
  {
    id: 'cet6',
    name: '大学英语六级完整词库（CET-6）',
    subtitle: '国内六级核心大纲完整词汇，覆盖阅读与翻译高频词',
    group: 'university',
    category: 'exam',
    cefrLevel: 'B2',
    approxWords: '约 2,300+ 词',
    tags: ['国内考试', '六级', '热门'],
    candidateFiles: ['CET6_T.json', 'CET6_3_T.json'],
  },
  {
    id: 'kaoyan',
    name: '考研英语大纲完整词库（KaoYan）',
    subtitle: '全国硕士研究生招生考试英语一/二高频核心词库',
    group: 'university',
    category: 'exam',
    cefrLevel: 'B2',
    approxWords: '约 3,700+ 词',
    tags: ['国内考试', '考研', '热门'],
    candidateFiles: ['KaoYan_3_T.json', 'KaoYan_2_T.json', 'KaoYan_2024.json'],
  },
  {
    id: 'ielts',
    name: '雅思完整核心词库（IELTS）',
    subtitle: '雅思听说读写全科高频核心词汇完整版',
    group: 'abroad',
    category: 'exam',
    cefrLevel: 'B2',
    approxWords: '约 3,500+ 词',
    tags: ['留学考试', '雅思', '热门'],
    candidateFiles: ['IELTS_3_T.json', 'IELTS_2_T.json'],
  },
  {
    id: 'toefl',
    name: '托福学术完整词库（TOEFL）',
    subtitle: '托福阅读、听力与学术写作完整核心词汇',
    group: 'abroad',
    category: 'exam',
    cefrLevel: 'C1',
    approxWords: '约 4,200+ 词',
    tags: ['留学考试', '托福', '热门'],
    candidateFiles: ['TOEFL_3_T.json', 'TOEFL_2_T.json'],
  },
  {
    id: 'gaokao',
    name: '高考英语 3500 核心词库',
    subtitle: '中国普通高中课程标准与高考大纲 3500 完整词汇',
    group: 'school_major',
    category: 'exam',
    cefrLevel: 'B1',
    approxWords: '约 3,500 词',
    tags: ['国内考试', '高考', '基础必背'],
    candidateFiles: ['GaoKao_3500.json', 'GaoKaoZhenTiHeXinGaoPin.json'],
  },
  {
    id: 'tem4',
    name: '英语专业四级完整词库（TEM-4）',
    subtitle: '高校英语专业四级核心备考词表',
    group: 'school_major',
    category: 'exam',
    cefrLevel: 'B2',
    approxWords: '约 4,000+ 词',
    tags: ['专业英语', '专四'],
    candidateFiles: ['Level4luan_2_T.json', 'Level4_3_T.json'],
  },
  {
    id: 'tem8',
    name: '英语专业八级完整词库（TEM-8）',
    subtitle: '高校英语专业八级高阶进阶词库',
    group: 'school_major',
    category: 'exam',
    cefrLevel: 'C1',
    approxWords: '约 4,000+ 词',
    tags: ['专业英语', '专八'],
    candidateFiles: ['Level8luan_2_T.json', 'Level8_3_T.json'],
  },
  {
    id: 'oxford-3000',
    name: '牛津核心 3000 词完整版（Oxford 3000）',
    subtitle: '日常阅读、口语与职场最常用的 3000 个核心英语词汇',
    group: 'daily_business',
    category: 'daily',
    cefrLevel: 'B1',
    approxWords: '约 3,000 词',
    tags: ['日常高频', '牛津核心'],
    candidateFiles: ['Oxford3000.json', 'CET4_T.json'],
  },
  {
    id: 'oxford-5000',
    name: '牛津进阶 5000 词（Oxford 5000）',
    subtitle: '在牛津 3000 基础上进阶拓展的中高级实用词汇',
    group: 'daily_business',
    category: 'daily',
    cefrLevel: 'B2',
    approxWords: '约 2,000+ 词',
    tags: ['日常进阶', '牛津核心'],
    candidateFiles: ['Oxford5000.json'],
  },
  {
    id: 'bec',
    name: '剑桥商务英语中高级（BEC）',
    subtitle: '外企办公、商务邮件、谈判与职场高频词汇',
    group: 'daily_business',
    category: 'exam',
    cefrLevel: 'B2',
    approxWords: '约 2,700+ 词',
    tags: ['商务职场', 'BEC'],
    candidateFiles: ['BEC_2_T.json', 'BEC_3_T.json'],
  },
  {
    id: 'sat',
    name: 'SAT 美国高考核心词库',
    subtitle: 'SAT 阅读与写作高频学术词汇完整版',
    group: 'abroad',
    category: 'exam',
    cefrLevel: 'C1',
    approxWords: '约 4,400+ 词',
    tags: ['留学考试', 'SAT'],
    candidateFiles: ['SAT_3_T.json', 'SAT_2_T.json'],
  },
  {
    id: 'gre',
    name: 'GRE 研究生高阶词库',
    subtitle: 'GRE 填空与学术阅读高难词汇完整版',
    group: 'abroad',
    category: 'exam',
    cefrLevel: 'C1',
    approxWords: '约 7,000+ 词',
    tags: ['留学考试', 'GRE'],
    candidateFiles: ['GRE_3_T.json', 'GRE_2_T.json'],
  },
];

export interface RawQwertyDictEntry {
  name?: string;
  word?: string;
  trans?: string[];
  usphone?: string;
  ukphone?: string;
}

function formatPhonetic(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/') && trimmed.endsWith('/')) return trimmed;
  return `/${trimmed}/`;
}

function parseTransStrings(trans?: string[]): WordMeaning[] {
  if (!Array.isArray(trans) || trans.length === 0) {
    return [{ pos: '', zh: '详见例句与语境' }];
  }

  const parsed: WordMeaning[] = [];
  for (const line of trans) {
    const clean = String(line || '').trim();
    if (!clean) continue;
    const match = clean.match(/^([a-zA-Z]{1,6}\.(?:\s*\/\s*[a-zA-Z]{1,6}\.)?)\s*(.+)$/);
    if (match) {
      parsed.push({ pos: match[1].replace(/\s+/g, ''), zh: match[2].trim() });
    } else {
      parsed.push({ pos: '', zh: clean });
    }
  }

  return parsed.length > 0 ? parsed : [{ pos: '', zh: '详见例句与语境' }];
}

export function parseQwertyDictEntries(
  bookId: string,
  entries: RawQwertyDictEntry[],
  existingCuratedByKey?: Map<string, WordItem>
): WordItem[] {
  const items: WordItem[] = [];
  const seen = new Set<string>();

  for (const raw of entries) {
    const wordText = String(raw.name || raw.word || '').trim();
    if (!wordText || !/[a-zA-Z]/.test(wordText)) continue;
    const key = normalizeWordKey(wordText);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const curated = existingCuratedByKey?.get(key);
    items.push({
      id: `${bookId}:${key}`,
      wordbookId: bookId,
      wordKey: key,
      word: curated?.word || wordText,
      phoneticUs: curated?.phoneticUs || formatPhonetic(raw.usphone),
      phoneticUk: curated?.phoneticUk || formatPhonetic(raw.ukphone),
      meanings:
        curated && curated.meanings.length > 0 && curated.examples.length > 0
          ? curated.meanings
          : parseTransStrings(raw.trans),
      examples: curated?.examples ?? [],
      collocations: curated?.collocations ?? [],
      mnemonic: curated?.mnemonic,
      frequencyRank: items.length + 1,
    });
  }

  if (existingCuratedByKey) {
    for (const curated of existingCuratedByKey.values()) {
      if (seen.has(curated.wordKey)) continue;
      seen.add(curated.wordKey);
      items.push({
        ...curated,
        id: `${bookId}:${curated.wordKey}`,
        wordbookId: bookId,
        frequencyRank: items.length + 1,
      });
    }
  }

  return items;
}
