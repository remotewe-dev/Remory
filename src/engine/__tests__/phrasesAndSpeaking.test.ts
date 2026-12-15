import { describe, expect, it } from 'vitest';
import {
  detectMatchedTargetExpressions,
  isPhraseAnswerMatch,
  parseImportedPhraseUnits,
  scoreShadowingTranscript,
} from '../phraseUtils';

describe('phrase matching & import utilities', () => {
  it('matches typed phrase answers with placeholders and pronouns flexibly', () => {
    expect(isPhraseAnswerMatch('figure out', 'figure out')).toBe(true);
    expect(isPhraseAnswerMatch('Take it for granted', 'take for granted')).toBe(true);
    expect(isPhraseAnswerMatch('make up my mind', "make up one's mind")).toBe(true);
    expect(isPhraseAnswerMatch('refer to it as', 'refer to ... as')).toBe(true);
    expect(isPhraseAnswerMatch('give up', 'figure out')).toBe(false);
  });

  it('detects inflected words and split target phrases inside spoken turns', () => {
    const targets = ['figure out', 'take for granted', 'adapt', 'in the long run'];
    const turn =
      'I finally figured out how to adapt quickly, and I will never take my health for granted.';
    const matched = detectMatchedTargetExpressions(turn, targets);
    expect(matched).toEqual(expect.arrayContaining(['figure out', 'take for granted', 'adapt']));
    expect(matched).not.toContain('in the long run');
  });

  it('scores shadowing transcripts word-by-word accurately', () => {
    const res = scoreShadowingTranscript(
      'I finally figured out how to connect the printer',
      'I finally figured out how to connect the printer.'
    );
    expect(res.accuracy).toBe(100);
    expect(res.tokens.every((t) => t.matched)).toBe(true);

    const partial = scoreShadowingTranscript('I figured out printer', 'I finally figured out the printer.');
    expect(partial.accuracy).toBeGreaterThan(50);
    expect(partial.accuracy).toBeLessThan(100);
  });

  it('parses imported TXT/CSV/JSON phrase lists and auto-chunks into 12-item units', () => {
    const lines = Array.from({ length: 15 }, (_, i) => `phrase item ${i + 1} - 释义 ${i + 1}`).join('\n');
    const units = parseImportedPhraseUnits({
      rawText: lines,
      track: 'exam',
      baseTitle: '考研短语',
      startUnitNumber: 11,
      cefrLevel: 'B2',
    });

    expect(units).toHaveLength(2);
    expect(units[0].unitNumber).toBe(11);
    expect(units[0].items).toHaveLength(12);
    expect(units[1].unitNumber).toBe(12);
    expect(units[1].items).toHaveLength(3);
  });
});
