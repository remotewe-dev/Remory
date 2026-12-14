import { describe, expect, it } from 'vitest';
import { generateLemmaCandidates } from '../lemma';
import {
  blankWordInSentence,
  buildSpellingQuestions,
  computeLetterDiff,
  getNextHintPrefix,
  isSpellingMatch,
} from '../spelling';
import type { WordItem } from '../../types';

const SAMPLE_WITH_EXAMPLE: WordItem = {
  id: 'cet4:adapt',
  wordbookId: 'cet4',
  wordKey: 'adapt',
  word: 'adapt',
  meanings: [{ pos: 'v.', zh: '适应；改编' }],
  examples: [{ en: 'Teams adapted quickly to the new workflow.', zh: '团队迅速适应了新的工作流。' }],
  collocations: ['adapt to', 'adapt a novel'],
  mnemonic: 'ad-(去) + apt(适合) → 适应',
};

const SAMPLE_NO_EXAMPLE: WordItem = {
  id: 'cet4:resilient',
  wordbookId: 'cet4',
  wordKey: 'resilient',
  word: 'resilient',
  meanings: [{ pos: 'adj.', zh: '有韧性的；能迅速恢复的' }],
  examples: [],
  collocations: ['resilient mindset'],
};

describe('spelling question engine', () => {
  it('blanks exact and inflected target words inside sentences', () => {
    const res = blankWordInSentence(
      'Teams adapted quickly to the new workflow.',
      'adapt'
    );
    expect(res).not.toBeNull();
    expect(res?.matched).toBe('adapted');
    expect(res?.before).toBe('Teams ');
    expect(res?.after).toBe(' quickly to the new workflow.');
  });

  it('builds sentence_cloze when example exists and gracefully falls back to qa_prompt when missing', () => {
    const questions = buildSpellingQuestions(
      [SAMPLE_WITH_EXAMPLE, SAMPLE_NO_EXAMPLE],
      'sentence_cloze'
    );
    expect(questions[0].kind).toBe('sentence_cloze');
    expect(questions[0].answer).toBe('adapted');
    expect(questions[0].sentenceZh).toContain('适应');

    expect(questions[1].kind).toBe('qa_prompt');
    expect(questions[1].qaQuestionZh).toContain('有韧性的');
    expect(questions[1].qaQuestionZh).toContain('____ mindset');
  });

  it('computes progressive hints and character-level diff accurately', () => {
    expect(getNextHintPrefix('', 'adapt')).toBe('a');
    expect(getNextHintPrefix('ad', 'adapt')).toBe('ada');
    expect(getNextHintPrefix('adx', 'adapt')).toBe('ada');

    expect(isSpellingMatch('  Adapt ', 'adapt')).toBe(true);

    const diff = computeLetterDiff('adxpt', 'adapt');
    expect(diff.map((d) => d.status)).toEqual([
      'correct',
      'correct',
      'wrong',
      'correct',
      'correct',
    ]);
  });
});

describe('English lemma candidate generator', () => {
  it('derives base lemmas for past tense, gerunds, plurals, and adverbs', () => {
    expect(generateLemmaCandidates('abandoned')).toContain('abandon');
    expect(generateLemmaCandidates('decoded')).toContain('decode');
    expect(generateLemmaCandidates('stopped')).toContain('stop');
    expect(generateLemmaCandidates('mastering')).toContain('master');
    expect(generateLemmaCandidates('stories')).toContain('story');
    expect(generateLemmaCandidates('employees')).toContain('employee');
    expect(generateLemmaCandidates('quickly')).toContain('quick');
  });
});
