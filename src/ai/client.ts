import type {
  AiConfig,
  CefrLevel,
  FoundationExercise,
  FoundationFormulaBlock,
  FoundationLesson,
  GrammarDrillItem,
  MnemonicStyle,
  PhraseItem,
  PhraseTrack,
  PhraseUnit,
  PracticeSession,
  RawWordSeedItem,
  SpeakingHintOption,
  SpeakingMessage,
  SpeakingTurnFeedback,
  StoryData,
  StoryGenre,
  WordItem,
  WritingFeedback,
  WritingPromptItem,
} from '../types';
import { getLocalDateKey } from '../utils/date';
import { isNativeApp, nativeAwareFetch, type SimpleFetchResponse } from '../utils/platform';
import { extractJsonFromLlm } from './jsonParser';
import {
  buildBatchEnrichMessages,
  buildContextStudioMessages,
  buildEnrichPhrasesMessages,
  buildFoundationLessonMessages,
  buildGeneratePhraseUnitMessages,
  buildMnemonicOnlyMessages,
  buildSingleMnemonicMessages,
  buildSpeakingStartMessages,
  buildSpeakingTurnMessages,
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

const DEFAULT_NATIVE_FREE_AI_ENDPOINT = 'https://remory.dpdns.org/api/ai-free';

export function isAiConfigured(config?: AiConfig): boolean {
  if (!config) return false;
  return config.providerId === 'builtin_free' || Boolean(config.apiKey.trim());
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
  const isBuiltInFree = config.providerId === 'builtin_free';

  if (!isBuiltInFree && !config.apiKey.trim()) {
    throw new Error('尚未配置 API Key，可切换到「内置免费 AI」或在设置页填入你的大模型密钥。');
  }
  if (!isBuiltInFree && !config.model.trim()) {
    throw new Error('尚未填写模型名称（Model ID），请在「设置」页补充。');
  }

  const payload = {
    model: config.model.trim() || (isBuiltInFree ? 'auto' : ''),
    messages,
    temperature: options.temperature ?? config.temperature ?? 0.7,
    ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
  };

  const requestTimeoutMs = (options.maxTokens ?? 2200) <= 800 ? 18000 : 45000;

  const doFetch = async (): Promise<SimpleFetchResponse> => {
    if (isBuiltInFree) {
      const freeEndpoint = isNativeApp() ? DEFAULT_NATIVE_FREE_AI_ENDPOINT : '/api/ai-free';
      return nativeAwareFetch(freeEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        timeoutMs: requestTimeoutMs,
      });
    }

    const endpoint = buildChatEndpoint(config.baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    };

    if (endpoint.includes('openrouter.ai')) {
      headers['HTTP-Referer'] =
        typeof window !== 'undefined' ? window.location.origin : 'https://remory.app';
      headers['X-Title'] = 'Remory';
    }

    if (isNativeApp()) {
      return nativeAwareFetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        timeoutMs: requestTimeoutMs,
      });
    }
    if (config.useProxy) {
      validateProxyTargetUrl(endpoint);
      return nativeAwareFetch('/api/ai-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl: endpoint,
          headers,
          payload,
        }),
        timeoutMs: requestTimeoutMs,
      });
    }
    return nativeAwareFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      timeoutMs: requestTimeoutMs,
    });
  };

  let res!: SimpleFetchResponse;
  let rawBody = '';
  const maxAttempts = isBuiltInFree ? 2 : 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    res = await doFetch();
    rawBody = await res.text();
    if (res.ok) break;

    const isTransient = res.status === 503 || res.status === 429 || res.status === 502;
    if (isTransient && attempt < maxAttempts) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, attempt * 1200));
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
    maxTokens: 4096,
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
      sentences: raw.storyData.sentences.map((s, idx) => {
        const parsedSlots = Array.isArray(s.core?.slots)
          ? s.core.slots
              .filter((slot) => slot && typeof slot.label === 'string' && typeof slot.en === 'string')
              .map((slot) => ({
                label: slot.label.trim(),
                en: slot.en.trim(),
                zh: typeof slot.zh === 'string' && slot.zh.trim() ? slot.zh.trim() : undefined,
              }))
              .filter((slot) => slot.label && slot.en)
          : [];
        const core =
          parsedSlots.length > 0
            ? {
                pattern:
                  typeof s.core?.pattern === 'string' && s.core.pattern.trim()
                    ? s.core.pattern.trim()
                    : undefined,
                slots: parsedSlots,
              }
            : undefined;

        const parsedGrammarPoints = Array.isArray(s.grammarPoints)
          ? s.grammarPoints
              .filter(
                (gp) =>
                  gp &&
                  typeof gp.tag === 'string' &&
                  typeof gp.explanation === 'string'
              )
              .map((gp) => ({
                tag: gp.tag.trim(),
                target: typeof gp.target === 'string' ? gp.target.trim() : '',
                explanation: gp.explanation.trim(),
              }))
              .filter((gp) => gp.tag && gp.explanation)
          : [];

        const fallbackNote =
          s.grammarNote ??
          s.beginnerTip ??
          (parsedGrammarPoints.length > 0
            ? parsedGrammarPoints
                .map((gp) => `【${gp.tag}】${gp.target ? `${gp.target}：` : ''}${gp.explanation}`)
                .join('；')
            : '');

        return {
          id: s.id ?? idx + 1,
          en: s.en ?? '',
          zh: s.zh ?? '',
          targetWordsUsed: Array.isArray(s.targetWordsUsed) ? s.targetWordsUsed : [],
          grammarNote: fallbackNote,
          core,
          chunks: Array.isArray(s.chunks)
            ? s.chunks
                .filter((c) => c && typeof c.en === 'string' && typeof c.zh === 'string')
                .map((c) => ({
                  en: c.en.trim(),
                  zh: c.zh.trim(),
                  role: typeof c.role === 'string' && c.role.trim() ? c.role.trim() : undefined,
                }))
            : undefined,
          collocations: Array.isArray(s.collocations)
            ? s.collocations
                .filter((c) => c && typeof c.en === 'string' && typeof c.zh === 'string')
                .map((c) => ({ en: c.en.trim(), zh: c.zh.trim() }))
            : undefined,
          grammarPoints: parsedGrammarPoints.length > 0 ? parsedGrammarPoints : undefined,
          beginnerTip: typeof s.beginnerTip === 'string' ? s.beginnerTip.trim() : undefined,
        };
      }),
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
  pos: string;
  mnemonic: string;
  collocations: string[];
  exampleEn: string;
  exampleZh: string;
}> {
  const messages = buildSingleMnemonicMessages(word);
  const res = await callLlmForJson<{
    pos?: string;
    mnemonic?: string;
    collocations?: string[];
    exampleEn?: string;
    exampleZh?: string;
  }>(config, messages, { temperature: 0.4, maxTokens: 550 });

  return {
    pos: res.pos?.trim() ?? '',
    mnemonic: res.mnemonic ?? '',
    collocations: Array.isArray(res.collocations) ? res.collocations : [],
    exampleEn: res.exampleEn ?? '',
    exampleZh: res.exampleZh ?? '',
  };
}

export async function generateWordMnemonicOnly(
  config: AiConfig,
  word: WordItem,
  options: { style: MnemonicStyle; previousMnemonics?: string[] }
): Promise<string> {
  const messages = buildMnemonicOnlyMessages(word, options);
  const res = await callLlmForJson<{ mnemonic?: string }>(config, messages, {
    temperature: 0.85,
    maxTokens: 260,
  });
  const text = (res.mnemonic ?? '')
    .replace(/^(?:【[^】]{2,10}】|\[[^\]]{2,10}\]|(?:词根拆解|画面联想|熟词对比|谐音口诀)[：:]\s*)/, '')
    .trim();
  if (!text || !/[\u4e00-\u9fa5]/.test(text)) {
    throw new Error('模型未返回有效中文助记，请再点一次试试');
  }
  return text;
}

export async function generateAiPhraseUnit(params: {
  config: AiConfig;
  track: PhraseTrack;
  unitNumber: number;
  topic?: string;
  cefrLevel: CefrLevel;
  existingPhrases: string[];
}): Promise<PhraseUnit> {
  const { config, track, unitNumber, topic, cefrLevel, existingPhrases } = params;
  const messages = buildGeneratePhraseUnitMessages({
    track,
    unitNumber,
    topic,
    cefrLevel,
    existingPhrases,
  });

  const raw = await callLlmForJson<{
    title?: string;
    subtitle?: string;
    cefrLevel?: CefrLevel;
    items?: Array<{
      phrase?: string;
      pattern?: string;
      zh?: string;
      usageTip?: string;
      cefrLevel?: CefrLevel;
      examples?: Array<{ en?: string; zh?: string }>;
    }>;
  }>(config, messages, {
    temperature: 0.65,
    maxTokens: 3200,
  });

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const now = Date.now();
  const unitId = `ai-${track}-u${unitNumber}-${now}`;
  const items: PhraseItem[] = rawItems
    .filter((i) => typeof i.phrase === 'string' && i.phrase.trim())
    .slice(0, 12)
    .map((item, idx) => ({
      id: `${unitId}-${idx + 1}`,
      phrase: item.phrase!.trim(),
      pattern: item.pattern?.trim() || item.phrase!.trim(),
      zh: item.zh?.trim() || '实用短语表达',
      usageTip: item.usageTip?.trim() || undefined,
      cefrLevel: item.cefrLevel || cefrLevel,
      examples: Array.isArray(item.examples)
        ? item.examples
            .filter((e) => e.en?.trim())
            .slice(0, 2)
            .map((e) => ({ en: e.en!.trim(), zh: e.zh?.trim() || '' }))
        : [],
    }));

  if (items.length === 0) {
    throw new Error('未能生成有效的短语课程，请稍后重试。');
  }

  return {
    id: unitId,
    track,
    unitNumber,
    title: raw.title?.trim() || (topic ? `${topic}核心短语` : `进阶短语单元 ${unitNumber}`),
    subtitle:
      raw.subtitle?.trim() ||
      `AI 定制扩展单元 · 共 ${items.length} 条精选表达`,
    cefrLevel: raw.cefrLevel || cefrLevel,
    items,
    isBuiltin: false,
    createdAt: now,
  };
}

export async function enrichImportedPhraseItems(
  config: AiConfig,
  items: PhraseItem[]
): Promise<PhraseItem[]> {
  const batch = items.slice(0, 12);
  if (batch.length === 0) return items;

  const messages = buildEnrichPhrasesMessages(batch.map((i) => i.phrase));
  const rawList = await callLlmForJson<
    Array<{
      phrase?: string;
      pattern?: string;
      zh?: string;
      usageTip?: string;
      examples?: Array<{ en?: string; zh?: string }>;
    }>
  >(config, messages, { temperature: 0.3, maxTokens: 3200 });

  const byKey = new Map(
    (Array.isArray(rawList) ? rawList : [])
      .filter((r) => r.phrase)
      .map((r) => [r.phrase!.trim().toLowerCase(), r])
  );

  return items.map((orig) => {
    const match = byKey.get(orig.phrase.trim().toLowerCase());
    if (!match) return orig;
    return {
      ...orig,
      pattern: match.pattern?.trim() || orig.pattern,
      zh:
        orig.zh && orig.zh !== '（待补全释义）'
          ? orig.zh
          : match.zh?.trim() || orig.zh,
      usageTip: orig.usageTip || match.usageTip?.trim() || undefined,
      examples:
        orig.examples.length > 0
          ? orig.examples
          : Array.isArray(match.examples)
            ? match.examples
                .filter((e) => e.en?.trim())
                .slice(0, 2)
                .map((e) => ({ en: e.en!.trim(), zh: e.zh?.trim() || '' }))
            : [],
    };
  });
}

export async function startAiSpeakingSession(params: {
  config: AiConfig;
  scenarioTitle: string;
  scenarioPrompt: string;
  cefrLevel: CefrLevel;
  targetExpressions: string[];
}): Promise<{
  replyEn: string;
  replyZh: string;
  hints: SpeakingHintOption[];
}> {
  const messages = buildSpeakingStartMessages(params);
  const raw = await callLlmForJson<{
    replyEn?: string;
    replyZh?: string;
    hints?: SpeakingHintOption[];
  }>(params.config, messages, { temperature: 0.7, maxTokens: 650 });

  if (!raw.replyEn?.trim()) {
    throw new Error('AI 未返回有效开场白，请重试。');
  }

  return {
    replyEn: raw.replyEn.trim(),
    replyZh: raw.replyZh?.trim() || '',
    hints: Array.isArray(raw.hints)
      ? raw.hints
          .filter((h) => h.enSuggestion?.trim())
          .slice(0, 2)
          .map((h) => ({
            zhIdea: h.zhIdea?.trim() || '参考思路',
            enSuggestion: h.enSuggestion.trim(),
            targetUsed: h.targetUsed?.trim() || undefined,
          }))
      : [],
  };
}

export async function sendAiSpeakingTurn(params: {
  config: AiConfig;
  scenarioTitle: string;
  scenarioPrompt: string;
  cefrLevel: CefrLevel;
  targetExpressions: string[];
  unusedTargets: string[];
  history: SpeakingMessage[];
  userText: string;
}): Promise<{
  feedback: Omit<SpeakingTurnFeedback, 'matchedTargets'>;
  replyEn: string;
  replyZh: string;
  hints: SpeakingHintOption[];
}> {
  const messages = buildSpeakingTurnMessages(params);
  const raw = await callLlmForJson<{
    feedback?: {
      score?: number;
      corrected?: string;
      nativeUpgrade?: string;
      commentZh?: string;
    };
    replyEn?: string;
    replyZh?: string;
    hints?: SpeakingHintOption[];
  }>(params.config, messages, { temperature: 0.65, maxTokens: 950 });

  if (!raw.replyEn?.trim()) {
    throw new Error('AI 回复异常，请重试一次。');
  }

  return {
    feedback: {
      score:
        typeof raw.feedback?.score === 'number'
          ? Math.max(0, Math.min(100, Math.round(raw.feedback.score)))
          : 85,
      corrected: raw.feedback?.corrected?.trim() || undefined,
      nativeUpgrade: raw.feedback?.nativeUpgrade?.trim() || params.userText,
      commentZh: raw.feedback?.commentZh?.trim() || '表达自然清晰，继续保持开口节奏！',
    },
    replyEn: raw.replyEn.trim(),
    replyZh: raw.replyZh?.trim() || '',
    hints: Array.isArray(raw.hints)
      ? raw.hints
          .filter((h) => h.enSuggestion?.trim())
          .slice(0, 2)
          .map((h) => ({
            zhIdea: h.zhIdea?.trim() || '参考回复',
            enSuggestion: h.enSuggestion.trim(),
            targetUsed: h.targetUsed?.trim() || undefined,
          }))
      : [],
  };
}

export async function generateAiFoundationLesson(params: {
  config: AiConfig;
  topic: string;
  cefrLevel: CefrLevel;
  unitNumber: number;
}): Promise<FoundationLesson> {
  const { config, topic, cefrLevel, unitNumber } = params;
  const cleanTopic = topic.trim();
  if (!cleanTopic) {
    throw new Error('请先输入想补强的主题或困惑');
  }

  const messages = buildFoundationLessonMessages({
    topic: cleanTopic,
    cefrLevel,
  });

  const raw = await callLlmForJson<{
    title?: string;
    subtitle?: string;
    summaryGoal?: string;
    cefrLevel?: CefrLevel;
    formulas?: Array<{
      title?: string;
      formula?: string;
      plainExplain?: string;
      compareWrong?: string;
      compareRight?: string;
      examples?: Array<{ en?: string; zh?: string; highlight?: string }>;
    }>;
    exercises?: Array<{
      kind?: string;
      promptZh?: string;
      questionEn?: string;
      options?: string[];
      answerIndex?: number;
      wordBank?: string[];
      correctOrder?: string[];
      explanationZh?: string;
    }>;
    speakingPromptHints?: string[];
  }>(config, messages, {
    temperature: 0.55,
    maxTokens: 3200,
  });

  const now = Date.now();
  const lessonId = `fnd-ai-${now}`;

  const formulas: FoundationFormulaBlock[] = (Array.isArray(raw.formulas) ? raw.formulas : [])
    .filter((b) => b && (b.formula?.trim() || b.plainExplain?.trim()))
    .slice(0, 3)
    .map((b, idx) => ({
      title: b.title?.trim() || `核心规律 ${idx + 1}`,
      formula: b.formula?.trim() || cleanTopic,
      plainExplain: b.plainExplain?.trim() || '记住上面的地道骨架，多听例句培养语感。',
      compareWrong: b.compareWrong?.trim() || undefined,
      compareRight: b.compareRight?.trim() || undefined,
      examples: Array.isArray(b.examples)
        ? b.examples
            .filter((e) => e && e.en?.trim())
            .slice(0, 3)
            .map((e) => ({
              en: e.en!.trim(),
              zh: e.zh?.trim() || '',
              highlight: e.highlight?.trim() || undefined,
            }))
        : [],
    }));

  const exercises: FoundationExercise[] = [];
  const rawExercises = Array.isArray(raw.exercises) ? raw.exercises : [];
  for (let i = 0; i < rawExercises.length && exercises.length < 5; i += 1) {
    const ex = rawExercises[i];
    if (!ex) continue;

    if (ex.kind === 'word_order') {
      const order = Array.isArray(ex.correctOrder)
        ? ex.correctOrder.map((s) => String(s).trim()).filter(Boolean)
        : Array.isArray(ex.wordBank)
          ? ex.wordBank.map((s) => String(s).trim()).filter(Boolean)
          : [];
      if (order.length >= 2) {
        exercises.push({
          id: `${lessonId}-q${exercises.length + 1}`,
          kind: 'word_order',
          promptZh: ex.promptZh?.trim() || '按正确英文语序把积木拼成完整句子：',
          wordBank: [...order],
          correctOrder: [...order],
          explanationZh: ex.explanationZh?.trim() || `正确语序为：${order.join(' ')}`,
        });
      }
      continue;
    }

    const opts = Array.isArray(ex.options)
      ? ex.options.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [];
    if (opts.length >= 2) {
      const safeIdx =
        typeof ex.answerIndex === 'number' && Number.isFinite(ex.answerIndex)
          ? Math.max(0, Math.min(opts.length - 1, Math.round(ex.answerIndex)))
          : 0;
      const kind: 'choice' | 'spot_fix' = ex.kind === 'spot_fix' ? 'spot_fix' : 'choice';
      exercises.push({
        id: `${lessonId}-q${exercises.length + 1}`,
        kind,
        promptZh: ex.promptZh?.trim() || '选出最地道准确的一项：',
        questionEn: ex.questionEn?.trim() || undefined,
        options: opts,
        answerIndex: safeIdx,
        explanationZh: ex.explanationZh?.trim() || `正确答案为：${opts[safeIdx]}`,
      });
    }
  }

  if (formulas.length === 0 || exercises.length === 0) {
    throw new Error('AI 未能生成完整的精讲与互动题，请换个描述重试一次。');
  }

  const speakingPromptHints = Array.isArray(raw.speakingPromptHints)
    ? raw.speakingPromptHints.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
    : [];

  return {
    id: lessonId,
    unitNumber,
    stage: 'AI 专属补课',
    cefrLevel: raw.cefrLevel || cefrLevel,
    title: raw.title?.trim() || cleanTopic.slice(0, 18),
    subtitle: raw.subtitle?.trim() || `针对「${cleanTopic}」定制的大白话精讲与实战`,
    summaryGoal: raw.summaryGoal?.trim() || `彻底搞懂并能张口用出「${cleanTopic}」。`,
    formulas,
    exercises,
    speakingPromptHints:
      speakingPromptHints.length > 0 ? speakingPromptHints : [cleanTopic],
    isCustom: true,
    createdAt: now,
  };
}
