import type { AppSettings, RawWordSeedItem } from '../types';
import { normalizeWordKey } from '../utils/date';

export interface SafeBackupSettings
  extends Omit<AppSettings, 'ai' | 'cloudTts' | 'cloudSync'> {
  ai: Omit<AppSettings['ai'], 'apiKey'>;
  cloudTts: Omit<AppSettings['cloudTts'], 'apiKey'>;
}

export function sanitizeSettingsForBackup(settings: AppSettings): SafeBackupSettings {
  const { ai, cloudTts, cloudSync: _cloudSync, ...rest } = settings;
  const { apiKey: _aiKey, ...safeAi } = ai;
  const { apiKey: _ttsKey, ...safeTts } = cloudTts;
  return {
    ...rest,
    ai: safeAi,
    cloudTts: safeTts,
  };
}

export function parseCustomWordText(rawText: string): RawWordSeedItem[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as Array<Partial<RawWordSeedItem> & { meaning?: string }>;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item) => typeof item.word === 'string' && item.word.trim().length > 0)
          .map((item) => ({
            word: item.word!.trim(),
            phoneticUs: item.phoneticUs,
            phoneticUk: item.phoneticUk,
            meanings:
              Array.isArray(item.meanings) && item.meanings.length > 0
                ? item.meanings
                : item.meaning
                  ? [{ pos: '', zh: item.meaning }]
                  : [{ pos: '', zh: '待 AI 补全释义' }],
            examples: Array.isArray(item.examples) ? item.examples : [],
            collocations: Array.isArray(item.collocations) ? item.collocations : [],
            mnemonic: item.mnemonic,
          }));
      }
    } catch {
      // Fall through to line-by-line parser
    }
  }

  const lines = trimmed.split(/\r?\n/);
  const items: RawWordSeedItem[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#')) continue;
    if (/^word\s*[,;\t]/i.test(clean)) continue;

    const parts = clean
      .split(/\t|,|\|| - /)
      .map((p) => p.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);

    const word = parts[0];
    if (!word || !/[a-zA-Z]/.test(word)) continue;

    const key = normalizeWordKey(word);
    if (seen.has(key)) continue;
    seen.add(key);

    let pos = '';
    let zh = '待 AI 补全释义';
    let exampleEn = '';

    if (parts.length === 2) {
      zh = parts[1];
    } else if (parts.length >= 3) {
      if (/^[a-z]+\.?$/i.test(parts[1])) {
        pos = parts[1];
        zh = parts[2];
        exampleEn = parts[3] ?? '';
      } else {
        zh = parts[1];
        exampleEn = parts[2];
      }
    }

    items.push({
      word,
      meanings: [{ pos, zh }],
      examples: exampleEn ? [{ en: exampleEn, zh: '' }] : [],
    });
  }

  return items;
}
