// Cross-browser Web Speech Recognition helper (Chrome / Edge / Safari)

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface SpeechRecognizerHandle {
  stop: () => void;
  abort: () => void;
}

export function mapSpeechErrorZh(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '麦克风权限未开启，请在浏览器地址栏允许麦克风权限或直接打字输入。';
    case 'no-speech':
      return '没有听到声音，请靠近麦克风重试或直接键盘输入。';
    case 'audio-capture':
      return '未检测到可用麦克风设备，请检查设备或直接打字输入。';
    case 'network':
      return '浏览器语音识别服务连接受限，建议直接键盘打字对练（AI 语音朗读不受影响）。';
    case 'aborted':
      return '';
    default:
      return '语音识别暂时不可用，可直接键盘输入继续对练。';
  }
}

export function startEnglishSpeechRecognition(callbacks: {
  lang?: 'en-US' | 'en-GB';
  continuous?: boolean;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (messageZh: string) => void;
  onEnd?: () => void;
}): SpeechRecognizerHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError?.('当前浏览器暂不支持语音转文字，请直接键盘输入（推荐使用 Chrome / Edge / Safari）。');
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = callbacks.lang ?? 'en-US';
  recognition.continuous = callbacks.continuous ?? false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalAccumulated = '';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result[0]?.transcript ?? '';
      if (result.isFinal) {
        finalAccumulated = `${finalAccumulated} ${text}`.trim();
      } else {
        interim = `${interim} ${text}`.trim();
      }
    }

    const combined = `${finalAccumulated} ${interim}`.trim();
    if (combined) {
      callbacks.onInterim?.(combined);
    }
    if (finalAccumulated) {
      callbacks.onFinal(finalAccumulated);
    }
  };

  recognition.onerror = (event) => {
    const msg = mapSpeechErrorZh(event.error);
    if (msg) callbacks.onError?.(msg);
  };

  recognition.onend = () => {
    callbacks.onEnd?.();
  };

  try {
    recognition.start();
  } catch {
    callbacks.onError?.('启动麦克风失败，请重试或直接打字输入。');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Ignore
      }
    },
    abort: () => {
      try {
        recognition.abort();
      } catch {
        // Ignore
      }
    },
  };
}
