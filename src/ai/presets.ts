import type { AiProviderId, StoryGenre } from '../types';

export interface AiProviderPreset {
  id: AiProviderId;
  name: string;
  badge: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  description: string;
  keyHint: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'builtin_free',
    name: '内置免费 AI',
    badge: '免填 Key · 推荐',
    baseUrl: '/api/ai-free',
    defaultModel: 'auto',
    suggestedModels: [
      'auto',
      '@cf/google/gemma-4-26b-a4b-it',
      '@cf/qwen/qwen3.8-27b',
      '@cf/meta/llama-3.1-8b-instruct-fp8',
    ],
    description:
      '由你的 Cloudflare Workers AI 原生免费驱动（每日 10,000 免费额度、免 VPN、免填 API Key，开箱即用）。也可在 Cloudflare 后台添加机密变量自动优先走你的 Gemini Key。',
    keyHint: '无需填写 API Key',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    badge: '高性价比推荐',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    description: '英文短文自然流畅、中文语法讲解清晰，单次生成成本极低。',
    keyHint: 'sk-...',
  },
  {
    id: 'qwen',
    name: '通义千问（阿里云百炼）',
    badge: '国内直连稳',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    suggestedModels: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
    description: '阿里云百炼 OpenAI 兼容模式，国内响应快且免费额度友好。',
    keyHint: 'sk-...',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    badge: '语感极佳',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
    suggestedModels: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3-flash-preview'],
    description: '原生英文语感极佳，支持官方 OpenAI 兼容端点。',
    keyHint: 'AIza...',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    badge: '聚合多模型',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    suggestedModels: [
      'Qwen/Qwen2.5-72B-Instruct',
      'deepseek-ai/DeepSeek-V3',
      'THUDM/glm-4-9b-chat',
    ],
    description: '一站式国内模型聚合平台，支持开源大模型免费/低价调用。',
    keyHint: 'sk-...',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: '全球聚合',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-3.5-flash',
    suggestedModels: [
      'google/gemini-3.5-flash',
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-haiku',
    ],
    description: '全球统一聚合入口，一个 Key 切换数百款海内外模型。',
    keyHint: 'sk-or-...',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    badge: '经典稳定',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    description: 'OpenAI 官方接口，结构化 JSON 输出与英文表达稳定。',
    keyHint: 'sk-proj-...',
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    badge: '自由扩展',
    baseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    description: '兼容豆包/火山方舟、Kimi、智谱、Ollama 远程反代等任意 OpenAI 协议服务。',
    keyHint: '填入对应厂商的 API Key',
  },
];

export interface StoryGenreMeta {
  id: StoryGenre;
  label: string;
  enTag: string;
  tagline: string;
  promptHint: string;
}

export const STORY_GENRES: StoryGenreMeta[] = [
  {
    id: 'mystery',
    label: '悬疑推理',
    enTag: 'Mystery',
    tagline: '线索反转 · 轻解谜',
    promptHint: 'a clever cozy mystery micro-story with an unexpected twist at the end',
  },
  {
    id: 'scifi',
    label: '科幻未来',
    enTag: 'Sci-Fi',
    tagline: '近未来 · 人机想象',
    promptHint: 'an imaginative near-future sci-fi vignette about technology and human connection',
  },
  {
    id: 'workplace',
    label: '职场对话',
    enTag: 'Workplace',
    tagline: '会议邮件 · 真实协作',
    promptHint: 'a realistic modern workplace narrative or dialogue solving an urgent team challenge',
  },
  {
    id: 'tech',
    label: '科技外刊',
    enTag: 'Editorial',
    tagline: '深度特稿 · 外刊语感',
    promptHint: 'a crisp tech magazine feature article like Wired or The Economist',
  },
  {
    id: 'humor',
    label: '轻松日常',
    enTag: 'Daily',
    tagline: '幽默生活 · 地道口语',
    promptHint: 'a lighthearted, witty everyday-life anecdote with warm humor',
  },
  {
    id: 'cinema',
    label: '电影独白',
    enTag: 'Cinema',
    tagline: '画面叙事 · 情绪张力',
    promptHint: 'a cinematic, evocative short scene with rich imagery and memorable phrasing',
  },
];

export function getGenreMeta(id: StoryGenre): StoryGenreMeta {
  return STORY_GENRES.find((g) => g.id === id) ?? STORY_GENRES[0];
}
