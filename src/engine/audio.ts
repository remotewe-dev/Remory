import { db } from '../db/schema';
import type { Accent, CloudTtsConfig } from '../types';
import { normalizeWordKey } from '../utils/date';

let currentHtmlAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;

interface ScreenWakeLockHandle {
  released: boolean;
  release: () => Promise<void>;
}

let wakeLockSentinel: ScreenWakeLockHandle | null = null;

export function stopAllAudio(): void {
  if (currentHtmlAudio) {
    currentHtmlAudio.pause();
    currentHtmlAudio.currentTime = 0;
    currentHtmlAudio = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function scoreEnglishVoice(voice: SpeechSynthesisVoice, accent: Accent): number {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase();
  const targetLang = accent === 'uk' ? 'en-gb' : 'en-us';

  let score = 0;
  if (lang === targetLang) score += 50;
  else if (lang.startsWith('en')) score += 20;
  else return -100;

  if (name.includes('natural')) score += 45;
  if (name.includes('online')) score += 30;
  if (name.includes('aria') || name.includes('guy') || name.includes('jenny') || name.includes('sonia')) {
    score += 25;
  }
  if (name.includes('google')) score += 22;
  if (name.includes('samantha') || name.includes('daniel') || name.includes('karen')) {
    score += 18;
  }
  return score;
}

function selectBestVoice(langPrefix: 'en' | 'zh', accent: Accent = 'us'): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  if (langPrefix === 'zh') {
    const zhVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('zh'));
    const natural = zhVoices.find((v) => /natural|xiaoxiao|yunxi|tingting|google/i.test(v.name));
    return natural ?? zhVoices[0] ?? null;
  }

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const voice of voices) {
    const score = scoreEnglishVoice(voice, accent);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return best;
}

export function speakWithWebSpeech(
  text: string,
  options: { lang?: 'en' | 'zh'; accent?: Accent; rate?: number } = {}
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
      resolve();
      return;
    }

    const { lang = 'en', accent = 'us', rate = 1 } = options;
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang === 'zh' ? 'zh-CN' : accent === 'uk' ? 'en-GB' : 'en-US';
    utterance.rate = Math.min(1.6, Math.max(0.6, rate));

    const voice = selectBestVoice(lang, accent);
    if (voice) {
      utterance.voice = voice;
    }

    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    window.speechSynthesis.speak(utterance);
  });
}

function playBlob(blob: Blob, rate: number = 1): Promise<void> {
  return new Promise((resolve, reject) => {
    stopAllAudio();
    const url = URL.createObjectURL(blob);
    currentObjectUrl = url;
    const audio = new Audio(url);
    audio.playbackRate = Math.min(1.5, Math.max(0.65, rate));
    currentHtmlAudio = audio;

    audio.onended = () => {
      if (currentObjectUrl === url) {
        URL.revokeObjectURL(url);
        currentObjectUrl = null;
      }
      currentHtmlAudio = null;
      resolve();
    };
    audio.onerror = () => {
      if (currentObjectUrl === url) {
        URL.revokeObjectURL(url);
        currentObjectUrl = null;
      }
      currentHtmlAudio = null;
      reject(new Error('Audio playback failed'));
    };
    audio.play().catch(reject);
  });
}

async function fetchDictionaryAudioBlob(word: string, accent: Accent): Promise<Blob | null> {
  const cleanWord = encodeURIComponent(word.trim().toLowerCase());
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${cleanWord}`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const entries = (await res.json()) as Array<{
      phonetics?: Array<{ audio?: string }>;
    }>;

    const audioUrls: string[] = [];
    for (const entry of entries) {
      for (const ph of entry.phonetics ?? []) {
        if (ph.audio && ph.audio.startsWith('http')) {
          audioUrls.push(ph.audio);
        }
      }
    }
    if (audioUrls.length === 0) return null;

    const preferredTag = accent === 'uk' ? '-uk' : '-us';
    const pickedUrl =
      audioUrls.find((u) => u.toLowerCase().includes(preferredTag)) ?? audioUrls[0];

    const audioRes = await fetch(pickedUrl, { signal: controller.signal });
    if (!audioRes.ok) return null;
    const blob = await audioRes.blob();
    return blob.size > 500 ? blob : null;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function fetchCloudTtsBlob(text: string, config: CloudTtsConfig): Promise<Blob | null> {
  if (!config.enabled || !config.apiKey || !config.baseUrl) return null;
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/audio/speech`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model || 'tts-1',
        voice: config.voice || 'alloy',
        input: text,
      }),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 500 ? blob : null;
  } catch {
    return null;
  }
}

/**
 * Tiered hybrid pronunciation playback:
 * 1. Local IndexedDB blob cache (instant & offline)
 * 2. Optional Cloud TTS (if explicitly enabled)
 * 3. Free human dictionary audio (cached to IndexedDB on first play)
 * 4. Browser Web Speech API neural voice fallback
 */
export async function playWordAudio(params: {
  word: string;
  accent?: Accent;
  rate?: number;
  cloudTts?: CloudTtsConfig;
}): Promise<void> {
  const { word, accent = 'us', rate = 1, cloudTts } = params;
  const wordKey = normalizeWordKey(word);
  if (!wordKey) return;

  const cacheKey = `${wordKey}:${accent}`;

  // Tier 1: Cache hit
  try {
    const cached = await db.audioCache.get(cacheKey);
    if (cached?.blob) {
      await playBlob(cached.blob, rate);
      return;
    }
  } catch {
    // Proceed to network or speech fallback
  }

  // Tier 2: Optional Cloud TTS
  if (cloudTts?.enabled && cloudTts.apiKey) {
    const ttsBlob = await fetchCloudTtsBlob(word, cloudTts);
    if (ttsBlob) {
      await db.audioCache.put({ key: cacheKey, blob: ttsBlob, updatedAt: Date.now() }).catch(() => {});
      await playBlob(ttsBlob, rate);
      return;
    }
  }

  // Tier 3: Free real human dictionary audio for single words
  if (!wordKey.includes(' ')) {
    const dictBlob = await fetchDictionaryAudioBlob(wordKey, accent);
    if (dictBlob) {
      await db.audioCache.put({ key: cacheKey, blob: dictBlob, updatedAt: Date.now() }).catch(() => {});
      try {
        await playBlob(dictBlob, rate);
        return;
      } catch {
        // Fallback below
      }
    }
  }

  // Tier 4: Web Speech API fallback
  await speakWithWebSpeech(word, { lang: 'en', accent, rate });
}

export async function playSentenceAudio(params: {
  text: string;
  accent?: Accent;
  rate?: number;
  cloudTts?: CloudTtsConfig;
}): Promise<void> {
  const { text, accent = 'us', rate = 1, cloudTts } = params;
  if (!text.trim()) return;

  if (cloudTts?.enabled && cloudTts.apiKey) {
    const ttsBlob = await fetchCloudTtsBlob(text, cloudTts);
    if (ttsBlob) {
      try {
        await playBlob(ttsBlob, rate);
        return;
      } catch {
        // Fallback to Web Speech
      }
    }
  }

  await speakWithWebSpeech(text, { lang: 'en', accent, rate });
}

export async function acquireWakeLock(): Promise<boolean> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<ScreenWakeLockHandle> };
    };
    if (nav.wakeLock) {
      wakeLockSentinel = await nav.wakeLock.request('screen');
      return true;
    }
  } catch {
    // Ignored when unsupported or denied
  }
  return false;
}

export async function releaseWakeLock(): Promise<void> {
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    await wakeLockSentinel.release().catch(() => {});
    wakeLockSentinel = null;
  }
}
