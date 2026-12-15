import type {
  CefrLevel,
  SpeakingHintOption,
  SpeakingScenarioId,
  SpeakingSession,
  SpeakingSourceKind,
  SpeakingTurnFeedback,
} from '../types';
import { getLocalDateKey } from '../utils/date';

export interface SpeakingScenarioMeta {
  id: Exclude<SpeakingScenarioId, 'custom'>;
  title: string;
  tagline: string;
  rolePrompt: string;
  partnerName: string;
}

export const SPEAKING_SCENARIOS: SpeakingScenarioMeta[] = [
  {
    id: 'cafe',
    title: '咖啡馆点单与闲聊',
    tagline: '轻松热身，聊饮品、近况与周末计划',
    rolePrompt: 'A friendly barista and regular acquaintance chatting warmly at a cozy neighborhood coffee shop.',
    partnerName: 'Barista Alex',
  },
  {
    id: 'interview',
    title: '英文求职面试',
    tagline: '自我介绍、项目亮点与职场沟通实战',
    rolePrompt: 'A polite, supportive hiring manager conducting a realistic behavioral English job interview.',
    partnerName: 'Interviewer Maya',
  },
  {
    id: 'travel',
    title: '机场与酒店出行',
    tagline: '值机、问路、入住与突发行程沟通',
    rolePrompt: 'A helpful hotel front-desk concierge and travel staff member assisting an international guest.',
    partnerName: 'Concierge Leo',
  },
  {
    id: 'workplace',
    title: '跨国职场协作',
    tagline: '同步项目进度、对齐方案与处理变更',
    rolePrompt: 'A collaborative international teammate syncing on project milestones and deadlines.',
    partnerName: 'Teammate Sam',
  },
  {
    id: 'daily_help',
    title: '生活求助与社交',
    tagline: '租房维修、看病咨询或结交新朋友',
    rolePrompt: 'A friendly local neighbor or clinic receptionist helping with practical everyday situations.',
    partnerName: 'Local Guide Emma',
  },
  {
    id: 'ielts',
    title: '雅思口语模拟',
    tagline: 'Part 1-3 考官追问风格与逻辑延展',
    rolePrompt: 'A calm, encouraging IELTS speaking examiner asking natural Part 1 and Part 3 follow-up questions.',
    partnerName: 'Examiner Claire',
  },
];

export function getScenarioMeta(id: SpeakingScenarioId): SpeakingScenarioMeta {
  return (
    SPEAKING_SCENARIOS.find((s) => s.id === id) ?? SPEAKING_SCENARIOS[0]
  );
}

const DEMO_SCRIPT: Array<{
  replyEn: string;
  replyZh: string;
  hints: SpeakingHintOption[];
}> = [
  {
    replyEn:
      'Welcome in! You look like you have had a busy morning—what can I get started for you today?',
    replyZh: '欢迎光临！看你今天早上挺忙的，今天想点点什么？',
    hints: [
      {
        zhIdea: '点一杯冰拿铁，顺便说自己刚忙完想放松一下',
        enSuggestion:
          'Could I get an iced latte to go? I just wrapped up a long morning and need a break.',
        targetUsed: 'wrap up',
      },
      {
        zhIdea: '说自己还没决定好，请对方推荐招牌',
        enSuggestion:
          'To be honest, I have not made up my mind yet—what is your most popular drink?',
        targetUsed: 'to be honest',
      },
    ],
  },
  {
    replyEn:
      'Great choice, coming right up! Are you planning to hang out with friends or just take it easy this weekend?',
    replyZh: '选得真不错，马上好！这周末打算和朋友聚聚，还是在家好好放松一下？',
    hints: [
      {
        zhIdea: '打算在家补觉，顺便学一会儿英语',
        enSuggestion:
          'I plan to take it easy at home and catch up on some English practice.',
        targetUsed: 'take it easy',
      },
      {
        zhIdea: '打算和朋友吃顿饭，然后再看天气决定',
        enSuggestion:
          'I might hang out with a friend for lunch and play it by ear after that.',
        targetUsed: 'hang out',
      },
    ],
  },
  {
    replyEn:
      'That sounds super relaxing! By the way, how do you usually stick to learning English on busy weekdays?',
    replyZh: '听起来超放松！顺便问一下，平时工作日这么忙，你怎么坚持学英语的？',
    hints: [
      {
        zhIdea: '每天通勤路上记几个短语，长期下来很有用',
        enSuggestion:
          'I review a few phrases on my commute every day—it really pays off in the long run.',
        targetUsed: 'in the long run',
      },
      {
        zhIdea: '一开始有点难，但习惯后觉得挺顺手',
        enSuggestion:
          'At first it felt tricky, but once I got used to a 15-minute routine, it made total sense.',
        targetUsed: 'make sense',
      },
    ],
  },
  {
    replyEn:
      'Here is your drink—enjoy! Feel free to drop by anytime you want another quick English warm-up.',
    replyZh: '你的饮品好啦，慢用！随时想练两句英语都可以再过来坐坐。',
    hints: [
      {
        zhIdea: '道谢并说以后肯定常来',
        enSuggestion:
          'Thanks so much! I will definitely drop by again next week.',
        targetUsed: 'drop by',
      },
      {
        zhIdea: '表示今天聊得很开心，下次见',
        enSuggestion:
          'Thank you! Chatting with you really cheered me up—see you around!',
        targetUsed: 'cheer up',
      },
    ],
  },
];

export function createDemoSpeakingSession(params?: {
  targetExpressions?: string[];
  sourceKind?: SpeakingSourceKind;
  cefrLevel?: CefrLevel;
}): SpeakingSession {
  const now = Date.now();
  const targets =
    params?.targetExpressions && params.targetExpressions.length > 0
      ? params.targetExpressions.slice(0, 6)
      : ['to be honest', 'hang out', 'take it easy', 'make sense', 'in the long run'];

  const first = DEMO_SCRIPT[0];
  return {
    id: `spk-demo-${now}`,
    date: getLocalDateKey(),
    scenarioId: 'cafe',
    scenarioTitle: '咖啡馆点单与闲聊（体验 Demo）',
    cefrLevel: params?.cefrLevel ?? 'B1',
    sourceKind: params?.sourceKind ?? 'free',
    targetExpressions: targets,
    usedExpressions: [],
    isDemo: true,
    messages: [
      {
        id: `msg-${now}-0`,
        role: 'assistant',
        textEn: first.replyEn,
        textZh: first.replyZh,
        hints: first.hints,
        createdAt: now,
      },
    ],
    createdAt: now,
  };
}

export function generateDemoSpeakingReply(
  turnNumber: number,
  userText: string
): {
  feedback: Omit<SpeakingTurnFeedback, 'matchedTargets'>;
  replyEn: string;
  replyZh: string;
  hints: SpeakingHintOption[];
} {
  const scriptIdx = Math.min(DEMO_SCRIPT.length - 1, Math.max(1, turnNumber));
  const next = DEMO_SCRIPT[scriptIdx];
  const wordCount = userText.trim().split(/\s+/).filter(Boolean).length;
  const score = wordCount >= 8 ? 90 : wordCount >= 4 ? 84 : 78;

  return {
    feedback: {
      score,
      corrected: userText.trim(),
      nativeUpgrade:
        wordCount < 6
          ? `${userText.trim().replace(/[.!?]*$/, '')} — sounds great to me!`
          : userText.trim(),
      commentZh:
        wordCount >= 6
          ? '体验模式点评：表达完整清晰！配置 API Key 后可开启真实大模型逐句纠错与动态情景对话。'
          : '体验模式点评：回答很简洁，试着多补充半句原因或细节会更地道（配置 API Key 后支持真实 AI 私教批改）。',
    },
    replyEn: next.replyEn,
    replyZh: next.replyZh,
    hints: next.hints,
  };
}
