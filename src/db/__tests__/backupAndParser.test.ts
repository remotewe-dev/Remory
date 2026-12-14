import { describe, expect, it } from 'vitest';
import { parseCustomWordText, sanitizeSettingsForBackup } from '../pure';
import { DEFAULT_SETTINGS } from '../../store/useSettingsStore';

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
