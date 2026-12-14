import { describe, expect, it } from 'vitest';
import { CLOUD_WORDBOOK_CATALOG, parseQwertyDictEntries } from '../cloudPure';
import { parseCustomWordText, sanitizeSettingsForBackup } from '../pure';
import { DEFAULT_SETTINGS } from '../../store/useSettingsStore';
import type { WordItem } from '../../types';

describe('parseCustomWordText', () => {
  it('parses mixed CSV, plain lines, and deduplicates case-insensitively', () => {
    const input = `
      word, pos, meaning
      resilient, adj., 有韧性的
      Resilient, adj., 重复项应被去重
      pragmatic, 务实的
      ubiquitous
    `;

    const result = parseCustomWordText(input);
    expect(result).toHaveLength(3);
    expect(result[0].word).toBe('resilient');
    expect(result[0].meanings[0]).toEqual({ pos: 'adj.', zh: '有韧性的' });
    expect(result[1].word).toBe('pragmatic');
    expect(result[1].meanings[0].zh).toBe('务实的');
    expect(result[2].word).toBe('ubiquitous');
  });

  it('parses JSON array imports cleanly', () => {
    const json = JSON.stringify([
      { word: 'alleviate', meaning: '缓解；减轻' },
      { word: 'mitigate', meanings: [{ pos: 'v.', zh: '缓和' }] },
    ]);
    const result = parseCustomWordText(json);
    expect(result).toHaveLength(2);
    expect(result[0].meanings[0].zh).toBe('缓解；减轻');
    expect(result[1].meanings[0].pos).toBe('v.');
  });
});

describe('sanitizeSettingsForBackup', () => {
  it('strips both LLM apiKey and cloudTts apiKey before exporting JSON backup', () => {
    const settingsWithKeys = {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, apiKey: 'sk-secret-llm-key' },
      cloudTts: { ...DEFAULT_SETTINGS.cloudTts, apiKey: 'sk-secret-tts-key' },
    };

    const safe = sanitizeSettingsForBackup(settingsWithKeys);
    expect('apiKey' in safe.ai).toBe(false);
    expect('apiKey' in safe.cloudTts).toBe(false);
    expect(safe.ai.model).toBe(DEFAULT_SETTINGS.ai.model);
  });
});

describe('parseQwertyDictEntries & cloud wordbook catalog', () => {
  it('provides 13 full Chinese exam and core wordbooks including CET4/CET6/KaoYan/IELTS/TOEFL', () => {
    const ids = CLOUD_WORDBOOK_CATALOG.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining(['cet4', 'cet6', 'kaoyan', 'ielts', 'toefl', 'gaokao', 'tem4', 'tem8', 'bec'])
    );
  });

  it('normalizes POS, phonetics, deduplicates, and preserves curated examples and mnemonics', () => {
    const curatedMap = new Map<string, WordItem>([
      [
        'abandon',
        {
          id: 'cet4:abandon',
          wordbookId: 'cet4',
          wordKey: 'abandon',
          word: 'abandon',
          phoneticUs: '/əˈbændən/',
          meanings: [{ pos: 'v.', zh: '放弃；抛弃' }],
          examples: [{ en: 'Do not abandon your plan.', zh: '别放弃你的计划。' }],
          collocations: ['abandon a plan'],
          mnemonic: 'a- + bandon → 放弃',
          frequencyRank: 1,
        },
      ],
    ]);

    const parsed = parseQwertyDictEntries(
      'cet4',
      [
        { name: 'abandon', trans: ['vt. 丢弃'], usphone: 'əˈbændən', ukphone: 'əˈbændən' },
        { name: 'ABANDON', trans: ['duplicate entry'] },
        { name: 'cancel', trans: ['vt. 取消，撤销', 'n. 取消'], usphone: 'ˈkænsl' },
      ],
      curatedMap
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0].mnemonic).toBe('a- + bandon → 放弃');
    expect(parsed[0].examples).toHaveLength(1);
    expect(parsed[1].word).toBe('cancel');
    expect(parsed[1].phoneticUs).toBe('/ˈkænsl/');
    expect(parsed[1].meanings[0]).toEqual({ pos: 'vt.', zh: '取消，撤销' });
    expect(parsed[1].meanings[1]).toEqual({ pos: 'n.', zh: '取消' });
  });
});
