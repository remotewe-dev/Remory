import { db } from '../db/schema';
import type { Accent, CloudTtsConfig } from '../types';
import { normalizeWordKey } from '../utils/date';
import { isNativeApp } from '../utils/platform';

interface ScreenWakeLockHandle {
  released: boolean;
  release: () => Promise<void>;
}

type AudioPlayOutcome = 'ok' | 'cancelled' | 'blocked' | 'error';

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let currentObjectUrl: string | null = null;
let activePlayToken = 0;
let cancelPendingResolve: (() => void) | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let wakeLockSentinel: ScreenWakeLockHandle | null = null;

// Pre-warm browser Web Speech voice list early
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      window.speechSynthesis.getVoices();
    });
  } catch {
    // Ignore restricted environments
  }
}

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
  }
  return sharedAudio;
}

function revokeObjectUrl(): void {
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
}

/**
 * Call synchronously inside a user click handler (e.g. AutoPlay Play button)
 * to unlock the singleton HTMLAudioElement on strict iOS Safari / mobile Chrome.
 */
export function unlockAudioPlayback(): void {
  if (audioUnlocked) return;
  const audio = getSharedAudio();
  if (!audio || !audio.paused) return;
  try {
    audio.src = SILENT_WAV_DATA_URI;
    audio.volume = 0.01;
    const p = audio.play();
    if (p) {
      p.then(() => {
        audioUnlocked = true;
        if (audio.src === SILENT_WAV_DATA_URI) {
          audio.pause();
          audio.currentTime = 0;
        }
        audio.volume = 1;
      }).catch(() => {
        audio.volume = 1;
      });
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  } catch {
    // Ignore
  }
}

// Unlock singleton HTMLAudioElement on the very first user gesture so iOS Safari
// allows automatic pronunciation when advancing to the next flashcard.
if (typeof window !== 'undefined') {
  const onFirstUserGesture = () => {
    unlockAudioPlayback();
    if (audioUnlocked) {
      window.removeEventListener('pointerdown', onFirstUserGesture, true);
      window.removeEventListener('touchstart', onFirstUserGesture, true);
      window.removeEventListener('keydown', onFirstUserGesture, true);
    }
  };
  window.addEventListener('pointerdown', onFirstUserGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onFirstUserGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onFirstUserGesture, { capture: true, passive: true });
}

export function stopAllAudio(): void {
  activePlayToken += 1;

  if (cancelPendingResolve) {
    const fn = cancelPendingResolve;
    cancelPendingResolve = null;
    fn();
  }

  if (sharedAudio) {
    sharedAudio.onended = null;
    sharedAudio.onerror = null;
    sharedAudio.onplaying = null;
    try {
      sharedAudio.pause();
      sharedAudio.currentTime = 0;
    } catch {
      // Ignore
    }
  }

  revokeObjectUrl();
  activeUtterance = null;

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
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

  // Strongly prefer local OS voices: remote "Google" / "Online" voices often hang silently in China/corporate networks
  if (voice.localService) {
    score += 60;
  } else {
    score -= 35;
  }

  if (name.includes('samantha') || name.includes('daniel') || name.includes('karen')) {
    score += 22;
  }
  if (name.includes('zira') || name.includes('david') || name.includes('hazel') || name.includes('george')) {
    score += 18;
  }
  if (name.includes('natural') && voice.localService) {
    score += 25;
  }
  return score;
}

function selectBestVoice(
  langPrefix: 'en' | 'zh',
  accent: Accent = 'us'
): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  if (langPrefix === 'zh') {
    const zhVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('zh'));
    if (zhVoices.length === 0) return null;
    const localZh = zhVoices.filter((v) => v.localService);
    const pool = localZh.length > 0 ? localZh : zhVoices;
    const preferred = pool.find((v) => /tingting|huihui|yaoyao|xiaoxiao|yunxi|sinji|meijia/i.test(v.name));
    return preferred ?? pool[0] ?? null;
  }

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -999;
  for (const voice of voices) {
    const score = scoreEnglishVoice(voice, accent);
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return bestScore > -50 ? best : null;
}

export function speakWithWebSpeech(
  text: string,
  options: { lang?: 'en' | 'zh'; accent?: Accent; rate?: number; token?: number } = {}
): Promise<void> {
  return new Promise((resolve) => {
    const clean = text.trim();
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !clean) {
      resolve();
      return;
    }

    const { lang = 'en', accent = 'us', rate = 1, token = activePlayToken } = options;
    const synth = window.speechSynthesis;

    let settled = false;
    let safetyTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let delayTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (safetyTimer !== null) globalThis.clearTimeout(safetyTimer);
      if (delayTimer !== null) globalThis.clearTimeout(delayTimer);
      if (cancelPendingResolve === finish) cancelPendingResolve = null;
      activeUtterance = null;
      resolve();
    };

    cancelPendingResolve = finish;

    const startSpeaking = () => {
      if (settled || token !== activePlayToken) {
        finish();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = lang === 'zh' ? 'zh-CN' : accent === 'uk' ? 'en-GB' : 'en-US';
      utterance.rate = Math.min(1.6, Math.max(0.6, rate));
      utterance.volume = 1;

      const voice = selectBestVoice(lang, accent);
      if (voice) {
        utterance.voice = voice;
      }

      // Pin reference to avoid Chromium/Safari GC cutting speech short
      activeUtterance = utterance;

      utterance.onend = finish;
      utterance.onerror = finish;

      const maxDurationMs = Math.max(4500, Math.min(25000, clean.length * 180));
      safetyTimer = globalThis.setTimeout(finish, maxDurationMs);

      try {
        if (synth.paused) synth.resume();
        synth.speak(utterance);
      } catch {
        finish();
      }
    };

    // Work around Chromium bug where speak() immediately after cancel() is silently dropped
    if (synth.speaking || synth.pending) {
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
      delayTimer = globalThis.setTimeout(startSpeaking, 50);
    } else {
      startSpeaking();
    }
  });
}

function playAudioSourceSync(
  url: string,
  rate: number,
  token: number,
  isObjectUrl: boolean = false,
  timeoutMs: number = 2800
): Promise<AudioPlayOutcome> {
  const audio = getSharedAudio();
  if (!audio) return Promise.resolve('error');

  if (cancelPendingResolve) {
    const prev = cancelPendingResolve;
    cancelPendingResolve = null;
    prev();
  }

  return new Promise((resolve) => {
    let settled = false;
    let loadTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const cleanup = (outcome: AudioPlayOutcome) => {
      if (settled) return;
      settled = true;
      if (loadTimer !== null) globalThis.clearTimeout(loadTimer);
      if (cancelPendingResolve === onCancel) cancelPendingResolve = null;
      audio.onended = null;
      audio.onerror = null;
      audio.onplaying = null;
      if (isObjectUrl && currentObjectUrl === url) {
        revokeObjectUrl();
      }
      resolve(outcome);
    };

    const onCancel = () => {
      cleanup('cancelled');
    };
    cancelPendingResolve = onCancel;

    const clampedRate = Math.min(1.5, Math.max(0.65, rate));

    audio.onplaying = () => {
      audioUnlocked = true;
      if (loadTimer !== null) {
        globalThis.clearTimeout(loadTimer);
        loadTimer = null;
      }
      try {
        audio.playbackRate = clampedRate;
      } catch {
        // Ignore
      }
    };

    audio.onended = () => {
      cleanup('ok');
    };

    audio.onerror = () => {
      cleanup('error');
    };

    loadTimer = globalThis.setTimeout(() => {
      if (token === activePlayToken) {
        try {
          audio.pause();
        } catch {
          // Ignore
        }
      }
      cleanup('error');
    }, timeoutMs);

    try {
      audio.pause();
      if (!isObjectUrl) revokeObjectUrl();
      audio.src = url;
      audio.volume = 1;
      audio.playbackRate = clampedRate;

      // Invoke play() synchronously inside the caller's turn so browser user-gesture activation is preserved
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (token !== activePlayToken) {
            cleanup('cancelled');
            return;
          }
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError') {
            cleanup('blocked');
          } else if (name === 'AbortError') {
            cleanup('cancelled');
          } else {
            cleanup('error');
          }
        });
      }
    } catch {
      cleanup('error');
    }
  });
}

function buildTtsCandidateUrls(
  text: string,
  lang: 'en' | 'zh',
  accent: Accent
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const encoded = encodeURIComponent(clean.slice(0, 240));
  const urls: string[] = [];

  const youdaoUrl =
    lang === 'en'
      ? `https://dict.youdao.com/dictvoice?audio=${encoded}&type=${accent === 'uk' ? '1' : '2'}&le=eng`
      : `https://dict.youdao.com/dictvoice?audio=${encoded}&le=zh`;

  if (isNativeApp()) {
    // Inside standalone APK: direct China-fast Youdao MP3
    urls.push(youdaoUrl);
  } else {
    // Web: try direct Youdao CDN first (~50ms in China, zero CORS needed for <audio>),
    // then fall back to same-origin /api/tts (Google TTS + FreeDict) if Youdao misses/fails
    urls.push(youdaoUrl);
    urls.push(`/api/tts?text=${encoded}&accent=${accent}&lang=${lang}`);
  }

  return urls;
}

const preloadedUrls = new Set<string>();

/**
 * Quietly warms the browser HTTP cache for the next word's pronunciation MP3
 * so flipping to the next flashcard plays with near-zero latency.
 */
export function preloadWordAudio(word: string, accent: Accent = 'us'): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
  const clean = word.trim();
  if (!clean) return;
  const youdaoType = accent === 'uk' ? '1' : '2';
  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(clean)}&type=${youdaoType}&le=eng`;
  if (preloadedUrls.has(url)) return;
  if (preloadedUrls.size > 80) preloadedUrls.clear();
  preloadedUrls.add(url);
  try {
    const pre = new Audio();
    pre.preload = 'auto';
    pre.src = url;
    pre.load();
  } catch {
    // Ignore preload failures
  }
}

function splitTextForTts(text: string, maxLen: number = 190): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxLen) {
    let splitAt = -1;
    const slice = remaining.slice(0, maxLen);
    for (const sep of ['. ', '! ', '? ', '; ', ', ', '。', '！', '？', '，', ' ']) {
      const idx = slice.lastIndexOf(sep);
      if (idx > Math.floor(maxLen * 0.45)) {
        splitAt = idx + sep.length;
        break;
      }
    }
    if (splitAt === -1) splitAt = maxLen;
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function playTextWithWaterfall(params: {
  text: string;
  lang: 'en' | 'zh';
  accent: Accent;
  rate: number;
  token: number;
}): Promise<void> {
  const { text, lang, accent, rate, token } = params;
  const chunks = splitTextForTts(text, 190);

  for (const chunk of chunks) {
    if (token !== activePlayToken) return;

    const urls = buildTtsCandidateUrls(chunk, lang, accent);
    let played = false;
    let blocked = false;

    const chunkTimeoutMs = chunk.length <= 28 ? 2500 : 4500;
    for (const url of urls) {
      if (token !== activePlayToken) return;
      const outcome = await playAudioSourceSync(url, rate, token, false, chunkTimeoutMs);
      if (outcome === 'ok' || outcome === 'cancelled') {
        played = true;
        break;
      }
      if (outcome === 'blocked') {
        blocked = true;
        break;
      }
    }

    if (token !== activePlayToken || blocked) return;

    if (!played) {
      await speakWithWebSpeech(chunk, { lang, accent, rate, token });
    }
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

async function playBlob(blob: Blob, rate: number, token: number): Promise<AudioPlayOutcome> {
  if (token !== activePlayToken) return 'cancelled';
  revokeObjectUrl();
  const url = URL.createObjectURL(blob);
  currentObjectUrl = url;
  return playAudioSourceSync(url, rate, token, true);
}

/**
 * Reliable multi-tier pronunciation playback for English words:
 * 1. Optional Cloud TTS (when explicitly enabled by user)
 * 2. Direct HTTPS Youdao dictvoice <audio> (~50ms in China, zero overseas proxy hops)
 * 3. Same-origin /api/tts MP3 stream fallback (Google TTS + FreeDict)
 * 4. Fixed local-voice-first Web Speech API fallback (works 100% offline)
 */
export function playWordAudio(params: {
  word: string;
  accent?: Accent;
  rate?: number;
  cloudTts?: CloudTtsConfig;
}): Promise<void> {
  const { word, accent = 'us', rate = 1, cloudTts } = params;
  const cleanWord = word.trim();
  if (!cleanWord) return Promise.resolve();

  stopAllAudio();
  const token = activePlayToken;

  if (cloudTts?.enabled && cloudTts.apiKey) {
    const cacheKey = `${normalizeWordKey(cleanWord)}:${accent}`;
    return (async () => {
      try {
        const cached = await db.audioCache.get(cacheKey);
        if (cached?.blob && token === activePlayToken) {
          const outcome = await playBlob(cached.blob, rate, token);
          if (outcome === 'ok' || outcome === 'cancelled' || outcome === 'blocked') return;
        }
        const ttsBlob = await fetchCloudTtsBlob(cleanWord, cloudTts);
        if (ttsBlob && token === activePlayToken) {
          await db.audioCache
            .put({ key: cacheKey, blob: ttsBlob, updatedAt: Date.now() })
            .catch(() => {});
          const outcome = await playBlob(ttsBlob, rate, token);
          if (outcome === 'ok' || outcome === 'cancelled' || outcome === 'blocked') return;
        }
      } catch {
        // Fallback to standard MP3 waterfall below
      }
      if (token === activePlayToken) {
        await playTextWithWaterfall({ text: cleanWord, lang: 'en', accent, rate, token });
      }
    })();
  }

  return playTextWithWaterfall({ text: cleanWord, lang: 'en', accent, rate, token });
}

export function playSentenceAudio(params: {
  text: string;
  accent?: Accent;
  rate?: number;
  cloudTts?: CloudTtsConfig;
}): Promise<void> {
  const { text, accent = 'us', rate = 1, cloudTts } = params;
  const clean = text.trim();
  if (!clean) return Promise.resolve();

  stopAllAudio();
  const token = activePlayToken;

  if (cloudTts?.enabled && cloudTts.apiKey) {
    return (async () => {
      const ttsBlob = await fetchCloudTtsBlob(clean, cloudTts);
      if (ttsBlob && token === activePlayToken) {
        const outcome = await playBlob(ttsBlob, rate, token);
        if (outcome === 'ok' || outcome === 'cancelled' || outcome === 'blocked') return;
      }
      if (token === activePlayToken) {
        await playTextWithWaterfall({ text: clean, lang: 'en', accent, rate, token });
      }
    })();
  }

  return playTextWithWaterfall({ text: clean, lang: 'en', accent, rate, token });
}

export function playChineseAudio(text: string, rate: number = 1.05): Promise<void> {
  const clean = text.trim();
  if (!clean) return Promise.resolve();

  stopAllAudio();
  const token = activePlayToken;
  return playTextWithWaterfall({ text: clean, lang: 'zh', accent: 'us', rate, token });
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
