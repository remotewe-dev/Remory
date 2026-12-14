import type { WordItem } from '../types';

export type SpellingMode = 'mixed' | 'sentence_cloze' | 'qa_prompt' | 'zh_recall';
export type SpellingQuestionKind = 'sentence_cloze' | 'qa_prompt' | 'zh_recall';

export interface SpellingQuestion {
  id: string;
  word: WordItem;
  kind: SpellingQuestionKind;
  /** Exact expected English word or inflected form inside sentence */
  answer: string;
  /** Base dictionary form (usually same as answer) */
  baseWord: string;
  /** Primary Chinese meaning hint */
  zhHint: string;
  /** Part of speech label */
  posHint: string;
  /** For sentence_cloze: English sentence split around the blank */
  sentenceBefore?: string;
  sentenceAfter?: string;
  /** For sentence_cloze: full Chinese translation of the sentence */
  sentenceZh?: string;
  /** For qa_prompt: natural Chinese Q&A question */
  qaQuestionZh?: string;
  /** Optional collocation / context clue */
  extraCue?: string;
}

export interface LetterDiffCell {
  char: string;
  status: 'correct' | 'wrong' | 'missing';
}

const POS_ZH_MAP: Record<string, string> = {
  'n.': '名词',
  'v.': '动词',
  'vt.': '及物动词',
  'vi.': '不及物动词',
  'adj.': '形容词',
  'adv.': '副词',
  'prep.': '介词',
  'conj.': '连词',
  'pron.': '代词',
};

function describePosZh(pos: string): string {
  const clean = pos.trim().toLowerCase();
  if (!clean) return '英语单词';
  if (POS_ZH_MAP[clean]) return `${POS_ZH_MAP[clean]}（${clean}）`;
  const first = clean.split('/')[0];
  if (POS_ZH_MAP[first]) return `${POS_ZH_MAP[first]}（${clean}）`;
  return `词性 ${clean} 的词`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds the target word (or common inflection like -s/-es/-ed/-ing) inside an English sentence.
 */
export function blankWordInSentence(
  sentenceEn: string,
  targetWord: string
): { before: string; matched: string; after: string } | null {
  const cleanTarget = targetWord.trim();
  if (!sentenceEn.trim() || !cleanTarget) return null;

  // 1. Exact whole-word match first
  const exactRe = new RegExp(`\\b(${escapeRegExp(cleanTarget)})\\b`, 'i');
  const exactMatch = exactRe.exec(sentenceEn);
  if (exactMatch && exactMatch.index !== undefined) {
    return {
      before: sentenceEn.slice(0, exactMatch.index),
      matched: exactMatch[1],
      after: sentenceEn.slice(exactMatch.index + exactMatch[1].length),
    };
  }

  // 2. Inflected stem match (e.g., adapt -> adapted/adapting, study -> studied)
  if (cleanTarget.length >= 4 && !cleanTarget.includes(' ')) {
    const stem = cleanTarget.replace(/[ey]$/i, '');
    const stemRe = new RegExp(`\\b(${escapeRegExp(stem)}[a-z]{0,4})\\b`, 'i');
    const stemMatch = stemRe.exec(sentenceEn);
    if (stemMatch && stemMatch.index !== undefined) {
      return {
        before: sentenceEn.slice(0, stemMatch.index),
        matched: stemMatch[1],
        after: sentenceEn.slice(stemMatch.index + stemMatch[1].length),
      };
    }
  }

  return null;
}

function maskWordInCollocation(collocation: string, targetWord: string): string {
  const re = new RegExp(`\\b${escapeRegExp(targetWord)}\\w*`, 'gi');
  return collocation.replace(re, '____');
}

function buildQaPromptText(word: WordItem): { questionZh: string; extraCue?: string } {
  const primary = word.meanings[0];
  const posDesc = describePosZh(primary?.pos ?? '');
  const zhSummary = word.meanings
    .slice(0, 2)
    .map((m) => m.zh)
    .join('；');

  const maskedCollocations = (word.collocations ?? [])
    .map((c) => maskWordInCollocation(c, word.word))
    .filter((c) => c.includes('____'))
    .slice(0, 2);

  if (maskedCollocations.length > 0) {
    return {
      questionZh: `哪个${posDesc}表示「${zhSummary}」，且常用于搭配「${maskedCollocations.join(' / ')}」？`,
      extraCue: word.mnemonic ? `词根线索：${word.mnemonic}` : undefined,
    };
  }

  if (primary?.en) {
    return {
      questionZh: `哪个${posDesc}表示「${zhSummary}」？`,
      extraCue: `英文释义线索：${primary.en}`,
    };
  }

  return {
    questionZh: `请拼写出表示「${zhSummary}」的${posDesc}：`,
    extraCue: word.mnemonic ? `记忆线索：${word.mnemonic}` : undefined,
  };
}

export function buildSpellingQuestions(
  words: WordItem[],
  mode: SpellingMode
): SpellingQuestion[] {
  return words.map((word, index) => {
    const zhHint = word.meanings
      .slice(0, 2)
      .map((m) => m.zh)
      .join('；');
    const posHint = word.meanings[0]?.pos || '';

    // Check if a clean sentence cloze is available
    const firstExample = word.examples[0];
    const clozeMatch = firstExample
      ? blankWordInSentence(firstExample.en, word.word)
      : null;

    let chosenKind: SpellingQuestionKind;
    if (mode === 'zh_recall') {
      chosenKind = 'zh_recall';
    } else if (mode === 'qa_prompt') {
      chosenKind = 'qa_prompt';
    } else if (mode === 'sentence_cloze') {
      chosenKind = clozeMatch ? 'sentence_cloze' : 'qa_prompt';
    } else {
      // 'mixed': rotate smoothly for variety and optimal memory retention
      if (clozeMatch && index % 3 !== 2) {
        chosenKind = 'sentence_cloze';
      } else if (index % 2 === 0) {
        chosenKind = 'qa_prompt';
      } else {
        chosenKind = 'zh_recall';
      }
    }

    if (chosenKind === 'sentence_cloze' && clozeMatch && firstExample) {
      return {
        id: `sp-${word.wordKey}-${index}`,
        word,
        kind: 'sentence_cloze',
        answer: clozeMatch.matched,
        baseWord: word.word,
        zhHint,
        posHint,
        sentenceBefore: clozeMatch.before,
        sentenceAfter: clozeMatch.after,
        sentenceZh: firstExample.zh,
        extraCue:
          clozeMatch.matched.toLowerCase() !== word.word.toLowerCase()
            ? `注意句中词形变化（原形：${word.word}）`
            : undefined,
      };
    }

    if (chosenKind === 'qa_prompt') {
      const qa = buildQaPromptText(word);
      return {
        id: `sp-${word.wordKey}-${index}`,
        word,
        kind: 'qa_prompt',
        answer: word.word,
        baseWord: word.word,
        zhHint,
        posHint,
        qaQuestionZh: qa.questionZh,
        extraCue: qa.extraCue,
      };
    }

    return {
      id: `sp-${word.wordKey}-${index}`,
      word,
      kind: 'zh_recall',
      answer: word.word,
      baseWord: word.word,
      zhHint,
      posHint,
      extraCue: word.mnemonic ? `助记：${word.mnemonic}` : undefined,
    };
  });
}

export function isSpellingMatch(input: string, expected: string): boolean {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(input) === norm(expected);
}

/**
 * Produces a character-by-character diff comparing the user's attempt against the expected word.
 */
export function computeLetterDiff(attempt: string, expected: string): LetterDiffCell[] {
  const a = attempt.trim();
  const e = expected.trim();
  const maxLen = Math.max(a.length, e.length);
  const cells: LetterDiffCell[] = [];

  for (let i = 0; i < maxLen; i += 1) {
    const actualChar = a[i];
    const expectedChar = e[i];
    if (actualChar === undefined && expectedChar !== undefined) {
      cells.push({ char: expectedChar, status: 'missing' });
    } else if (
      actualChar !== undefined &&
      expectedChar !== undefined &&
      actualChar.toLowerCase() === expectedChar.toLowerCase()
    ) {
      cells.push({ char: actualChar, status: 'correct' });
    } else if (actualChar !== undefined) {
      cells.push({ char: actualChar, status: 'wrong' });
    }
  }

  return cells;
}

/**
 * Reveals the next missing/mismatched letter prefix as a gentle memory scaffold.
 */
export function getNextHintPrefix(currentInput: string, expected: string): string {
  const cleanExp = expected.trim();
  const cleanCur = currentInput;
  let matchLen = 0;
  while (
    matchLen < cleanCur.length &&
    matchLen < cleanExp.length &&
    cleanCur[matchLen].toLowerCase() === cleanExp[matchLen].toLowerCase()
  ) {
    matchLen += 1;
  }
  const nextLen = Math.min(cleanExp.length, matchLen + 1);
  return cleanExp.slice(0, nextLen);
}
