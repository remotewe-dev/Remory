import type {
  AiConfig,
  CefrLevel,
  GrammarDrillItem,
  PracticeSession,
  RawWordSeedItem,
  StoryData,
  StoryGenre,
  WordItem,
  WritingFeedback,
  WritingPromptItem,
} from '../types';
import { getLocalDateKey } from '../utils/date';
import { extractJsonFromLlm } from './jsonParser';
import {
  buildBatchEnrichMessages,
  buildContextStudioMessages,
  buildSingleMnemonicMessages,
  buildTopicWordbookMessages,
  buildWritingGradeMessages,
  type ChatMessage,
} from './prompts';
import { validateProxyTargetUrl } from './proxySecurity';

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
  };
}

function buildChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('请先在设置页填写大模型 Base URL');
  }
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

export async function callLlmChat(
  config: AiConfig,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number } = {}
): Promise<string> {
  if (!config.apiKey.trim()) {
    throw new Error('尚未配置 API Key，请前往「设置」页填入你的大模型密钥。');
  }
  if (!config.model.trim()) {
    throw new Error('尚未填写模型名称（Model ID），请在「设置」页补充。');
  }

  const endpoint = buildChatEndpoint(config.baseUrl);
  const payload = {
    model: config.model.trim(),
    messages,
    temperature: options.temperature ?? config.temperature ?? 0.7,
    ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey.trim()}`,
  };

  if (endpoint.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'https://remory.app';
    headers['X-Title'] = 'Remory';
  }

  const doFetch = async (): Promise<Response> => {
    if (config.useProxy) {
      validateProxyTargetUrl(endpoint);
      return fetch('/api/ai-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl: endpoint,
          headers,
          payload,
        }),
      });
    }
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  };

  let res!: Response;
  let rawBody = '';
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    res = await doFetch();
    rawBody = await res.text();
    if (res.ok) break;

    const isTransient = res.status === 503 || res.status === 429 || res.status === 502;
    if (isTransient && attempt < maxAttempts) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, attempt * 1500));
      continue;
    }
    break;
  }

  if (!res.ok) {
    let detail = rawBody.slice(0, 260);
    try {
      const parsedRaw = JSON.parse(rawBody) as unknown;
      const parsedErr = (Array.isArray(parsedRaw) ? parsedRaw[0] : parsedRaw) as {
        error?: string | { message?: string };
        message?: string;
      };
      if (typeof parsedErr?.error === 'string') detail = parsedErr.error;
      else if (parsedErr?.error?.message) detail = parsedErr.error.message;
      else if (parsedErr?.message) detail = parsedErr.message;
    } catch {
      // Keep sliced body
    }
    throw new Error(`模型请求失败 (${res.status})：${detail}`);
  }

  const data = JSON.parse(rawBody) as OpenAiChatResponse;
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('模型返回内容为空，请检查模型名称和额度是否正常。');
  }
  return content;
}

async function callLlmForJson<T>(
  config: AiConfig,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number } = {}
): Promise<T> {
  const firstText = await callLlmChat(config, messages, options);
  try {
    return extractJsonFromLlm<T>(firstText);
  } catch {
    // One automatic repair attempt
    const repairMessages: ChatMessage[] = [
      ...messages,
      { role: 'assistant', content: firstText },
      {
        role: 'user',
        content:
          'Your previous response was not valid JSON. Return ONLY the exact corrected JSON without markdown fences or any extra text.',
      },
    ];
    const retryText = await callLlmChat(config, repairMessages, {
      ...options,
      temperature: 0.2,
    });
    return extractJsonFromLlm<T>(retryText);
  }
}

export async function testAiConnection(
  config: AiConfig
): Promise<{ ok: true; latencyMs: number; preview: string }> {
  const start = Date.now();
  const data = await callLlmForJson<{ status: string; greeting: string }>(
    config,
    [
      {
        role: 'system',
        content: 'Reply ONLY with strict JSON: {"status":"ok","greeting":"short hi"}',
      },
      { role: 'user', content: 'Ping connection test.' },
    ],
    { temperature: 0.1, maxTokens: 80 }
  );
  return {
    ok: true,
    latencyMs: Date.now() - start,
    preview: data.greeting || data.status || 'ok',
  };
}

interface RawContextStudioResult {
  storyData: Omit<StoryData, 'genre' | 'cefrLevel'>;
  grammarDrills: GrammarDrillItem[];
  writingPrompts: WritingPromptItem[];
}

export async function generateContextSession(params: {
  config: AiConfig;
  words: WordItem[];
  weakWordKeys: string[];
  genre: StoryGenre;
  cefrLevel: CefrLevel;
}): Promise<PracticeSession> {
  const { config, words, weakWordKeys, genre, cefrLevel } = params;
  const messages = buildContextStudioMessages({
    words,
    weakWordKeys,
    genre,
    cefrLevel,
  });

  const raw = await callLlmForJson<RawContextStudioResult>(config, messages, {
    temperature: config.temperature ?? 0.75,
    maxTokens: 3200,
  });

  if (!raw.storyData || !Array.isArray(raw.storyData.sentences) || raw.storyData.sentences.length === 0) {
    throw new Error('生成的短文结构不完整，请重试一次。');
  }

  return {
    id: `ctx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    date: getLocalDateKey(),
    targetWords: words.map((w) => w.word),
    weakWords: weakWordKeys,
    genre,
    cefrLevel,
    storyData: {
      title: raw.storyData.title || 'Contextual Reading',
      titleZh: raw.storyData.titleZh || '今日语境短文',
      genre,
      cefrLevel,
      sentences: raw.storyData.sentences.map((s, idx) => ({
        id: s.id ?? idx + 1,
        en: s.en ?? '',
        zh: s.zh ?? '',
        targetWordsUsed: Array.isArray(s.targetWordsUsed) ? s.targetWordsUsed : [],
        grammarNote: s.grammarNote ?? '',
      })),
      blanks: Array.isArray(raw.storyData.blanks)
        ? raw.storyData.blanks.map((b, idx) => ({
            id: b.id ?? idx + 1,
            sentenceId: b.sentenceId,
            answer: b.answer,
            baseWord: b.baseWord || b.answer,
            posHint: b.posHint || '',
            zhHint: b.zhHint || '',
          }))
        : [],
    },
    grammarDrills: Array.isArray(raw.grammarDrills)
      ? raw.grammarDrills.map((d, idx) => ({
          id: d.id ?? idx + 1,
          type: d.type || 'collocation',
          targetWord: d.targetWord || '',
          question: d.question || '',
          options: Array.isArray(d.options) ? d.options.slice(0, 4) : [],
          answerIndex: typeof d.answerIndex === 'number' ? d.answerIndex : 0,
          explanationZh: d.explanationZh || '',
        }))
      : [],
    writingPrompts: Array.isArray(raw.writingPrompts)
      ? raw.writingPrompts.map((p, idx) => ({
          id: p.id ?? idx + 1,
          mode: p.mode || 'zh_to_en',
          targetWords: Array.isArray(p.targetWords) ? p.targetWords : [],
          sourceEn: p.sourceEn,
          promptZh: p.promptZh || '',
          grammarFocus: p.grammarFocus || '',
          referenceAnswer: p.referenceAnswer || '',
        }))
      : [],
    createdAt: Date.now(),
  };
}

export async function gradeUserWriting(params: {
  config: AiConfig;
  prompt: WritingPromptItem;
  userText: string;
}): Promise<WritingFeedback> {
  const { config, prompt, userText } = params;
  const messages = buildWritingGradeMessages({
    mode: prompt.mode,
    targetWords: prompt.targetWords,
    sourceEn: prompt.sourceEn,
    promptZh: prompt.promptZh,
    grammarFocus: prompt.grammarFocus,
    userText,
  });

  const feedback = await callLlmForJson<WritingFeedback>(config, messages, {
    temperature: 0.3,
    maxTokens: 900,
  });

  return {
    score: typeof feedback.score === 'number' ? Math.max(0, Math.min(100, feedback.score)) : 80,
    isCorrect: Boolean(feedback.isCorrect),
    errors: Array.isArray(feedback.errors) ? feedback.errors : [],
    nativeUpgrade: feedback.nativeUpgrade || prompt.referenceAnswer,
    commentZh: feedback.commentZh || '表达已收到，可以对照地道升级版继续打磨。',
  };
}

export async function generateTopicWordbook(params: {
  config: AiConfig;
  topic: string;
  count: number;
  cefrLevel: CefrLevel;
}): Promise<RawWordSeedItem[]> {
  const { config, topic, count, cefrLevel } = params;
  const messages = buildTopicWordbookMessages({ topic, count, cefrLevel });
  const list = await callLlmForJson<RawWordSeedItem[]>(config, messages, {
    temperature: 0.6,
    maxTokens: 3600,
  });
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('未能生成有效词单，请换个主题描述重试。');
  }
  return list;
}

export async function enrichWordBatch(
  config: AiConfig,
  words: string[]
): Promise<RawWordSeedItem[]> {
  const messages = buildBatchEnrichMessages(words.slice(0, 25));
  const list = await callLlmForJson<RawWordSeedItem[]>(config, messages, {
    temperature: 0.3,
    maxTokens: 3200,
  });
  return Array.isArray(list) ? list : [];
}

export async function explainWordInContext(
  config: AiConfig,
  word: string,
  contextSentence?: string
): Promise<{
  baseWord: string;
  phoneticUs: string;
  meaningZh: string;
  contextNoteZh: string;
}> {
  const res = await callLlmForJson<{
    baseWord?: string;
    phoneticUs?: string;
    meaningZh?: string;
    contextNoteZh?: string;
  }>(
    config,
    [
      {
        role: 'system',
        content: 'You are a concise English-Chinese dictionary tutor. Return ONLY strict valid JSON.',
      },
      {
        role: 'user',
        content: `Explain the English word "${word}"${
          contextSentence ? ` in this sentence: "${contextSentence}"` : ''
        }.
Return strict JSON:
{
  "baseWord": "dictionary base form",
  "phoneticUs": "/IPA/",
  "meaningZh": "词性 + 在本句中最贴切的简明中文释义",
  "contextNoteZh": "一句话点出词形变化或固定搭配用法"
}`,
      },
    ],
    { temperature: 0.2, maxTokens: 220 }
  );

  return {
    baseWord: res.baseWord || word,
    phoneticUs: res.phoneticUs || '',
    meaningZh: res.meaningZh || '',
    contextNoteZh: res.contextNoteZh || '',
  };
}

export async function enrichSingleWordMnemonic(
  config: AiConfig,
  word: WordItem
): Promise<{
  mnemonic: string;
  collocations: string[];
  exampleEn: string;
  exampleZh: string;
}> {
  const messages = buildSingleMnemonicMessages(word);
  const res = await callLlmForJson<{
    mnemonic?: string;
    collocations?: string[];
    exampleEn?: string;
    exampleZh?: string;
  }>(config, messages, { temperature: 0.5, maxTokens: 400 });

  return {
    mnemonic: res.mnemonic ?? '',
    collocations: Array.isArray(res.collocations) ? res.collocations : [],
    exampleEn: res.exampleEn ?? '',
    exampleZh: res.exampleZh ?? '',
  };
}
