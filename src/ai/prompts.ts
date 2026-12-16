import type {
  CefrLevel,
  PhraseTrack,
  SpeakingMessage,
  StoryGenre,
  WordItem,
} from '../types';
import { getGenreMeta } from './presets';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function buildContextStudioMessages(params: {
  words: WordItem[];
  weakWordKeys: string[];
  genre: StoryGenre;
  cefrLevel: CefrLevel;
}): ChatMessage[] {
  const { words, weakWordKeys, genre, cefrLevel } = params;
  const genreMeta = getGenreMeta(genre);
  const weakSet = new Set(weakWordKeys.map((w) => w.toLowerCase()));

  const wordSpec = words
    .map((w) => {
      const meaning = w.meanings.map((m) => `${m.pos}${m.zh}`).join('; ');
      const tag = weakSet.has(w.wordKey) ? ' [PRIORITY WEAK WORD]' : '';
      return `- ${w.word} (${meaning})${tag}`;
    })
    .join('\n');

  const systemPrompt = `You are a warm, clear English coach who explains English sentences in everyday plain Chinese so even beginners understand immediately.
NEVER use intimidating textbook grammar jargon (avoid terms like "非限制性定语从句", "动名词作表语", "状语从句省略", "宾语补足语"). Explain everything with plain human speech and sentence chunking.
You MUST reply ONLY with a valid JSON object matching the exact schema requested—no markdown fences, no commentary outside JSON.`;

  const userPrompt = `Create a cohesive, engaging learning pack using ALL of the following target words:
${wordSpec}

Requirements:
1. Story genre: ${genreMeta.promptHint}
2. Target CEFR difficulty: ${cefrLevel}. Keep the English completely natural, vivid, and enjoyable—like a real short article or novel excerpt, never robotic!
3. CRITICAL COLLOCATION QUALITY: Use every target word ONLY in 100% authentic, idiomatic native-English collocations (e.g., "allocate time/resources/funds", "play a significant role" — NEVER unnatural Chinglish like "allocate a role"). If a word needs its own dedicated clause to sound completely natural, give it one.
4. Write 6 to 8 sentences so every target word appears naturally at least once (inflections like past tense/plural are encouraged when grammatically natural). Give priority/weak words memorable spotlight roles.
5. For each sentence, provide a natural Chinese translation ("zh") and a beginner-friendly plain-Chinese breakdown ("grammarNote") in EXACTLY 3 short lines separated by "\\n" (NO dry grammar jargon!):
   - Line 1: "断句顺读：" split the English sentence into 2-3 bite-sized chunks with quick plain-Chinese meaning so a beginner sees how to read it left-to-right.
   - Line 2: "实用搭配：" highlight 1-2 reusable collocations or expressions from this sentence with Chinese meaning.
   - Line 3: "小提醒：" give ONE friendly plain-Chinese tip (e.g., why a word adds -ed/-ing, why "had to + 动词原形", or an easy-to-confuse word).
6. Create 6 "grammarDrills" testing word form ("word_form"), collocations ("collocation"), tense/voice ("tense"), or synonym nuances ("synonym") specifically anchored on these target words. Each drill must have exactly 4 distinct options and an easy-to-understand plain-Chinese explanation ("explanationZh", zero dry jargon).
7. Create 3 "writingPrompts" focusing on the hardest / [PRIORITY WEAK WORD] items, covering ALL 3 modes:
   - Task 1 ("en_to_zh"): provide an authentic English sentence in "sourceEn" containing 1-2 target words, "promptZh" asking to translate it into natural Chinese, and a polished Chinese "referenceAnswer".
   - Task 2 ("zh_to_en"): a Chinese-to-English translation task with natural English "referenceAnswer".
   - Task 3 ("free_sentence"): a free English sentence-making task with natural English "referenceAnswer".

Return STRICT JSON with this exact shape:
{
  "storyData": {
    "title": "English Title",
    "titleZh": "中文标题",
    "sentences": [
      {
        "id": 1,
        "en": "Full English sentence...",
        "zh": "地道中文翻译...",
        "targetWordsUsed": ["word1"],
        "grammarNote": "断句顺读：...\\n实用搭配：...\\n小提醒：..."
      }
    ],
    "blanks": []
  },
  "grammarDrills": [
    {
      "id": 1,
      "type": "word_form",
      "targetWord": "adapt",
      "question": "Sentence with ____ blank.",
      "options": ["optA", "optB", "optC", "optD"],
      "answerIndex": 0,
      "explanationZh": "大白话中文解析（初学者一眼能懂）"
    }
  ],
  "writingPrompts": [
    {
      "id": 1,
      "mode": "en_to_zh",
      "targetWords": ["word1", "word2"],
      "sourceEn": "An authentic English sentence using word1 and word2.",
      "promptZh": "请将上面的英文句子准确、流畅地翻译成中文。",
      "grammarFocus": "大白话说明本句重点表达",
      "referenceAnswer": "自然流畅的中文参考译文。"
    },
    {
      "id": 2,
      "mode": "zh_to_en",
      "targetWords": ["word3"],
      "promptZh": "请将这句话翻译成英语：...",
      "grammarFocus": "本句实用句型或搭配提醒",
      "referenceAnswer": "Natural native English reference sentence."
    },
    {
      "id": 3,
      "mode": "free_sentence",
      "targetWords": ["word4"],
      "promptZh": "请用指定词汇自由造一个英文句子。",
      "grammarFocus": "常用搭配",
      "referenceAnswer": "Natural native English example sentence."
    }
  ]
}`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

export function buildWritingGradeMessages(params: {
  mode: 'free_sentence' | 'zh_to_en' | 'en_to_zh';
  targetWords: string[];
  sourceEn?: string;
  promptZh: string;
  grammarFocus: string;
  userText: string;
}): ChatMessage[] {
  const { mode, targetWords, sourceEn, promptZh, grammarFocus, userText } = params;
  const isEnToZh = mode === 'en_to_zh';

  return [
    {
      role: 'system',
      content:
        'You are a friendly, sharp English-Chinese bilingual tutor. Return ONLY a strict valid JSON object without markdown fences.',
    },
    {
      role: 'user',
      content: isEnToZh
        ? `Evaluate the learner's Chinese translation of the following English sentence.
English source sentence: "${sourceEn || promptZh}"
Key target words to verify accurate comprehension: ${targetWords.join(', ')}
Grammar/structure focus: ${grammarFocus}
Learner's Chinese translation: "${userText}"

Return STRICT JSON:
{
  "score": 88,
  "isCorrect": true,
  "errors": [
    {
      "original": "不够准确或漏译的中文片段",
      "correction": "更精准的中文译法",
      "reasonZh": "清晰说明原句中对应英文词义或语法结构"
    }
  ],
  "nativeUpgrade": "一句信达雅、最自然流畅的中文参考译文。",
  "commentZh": "一句有针对性的中文总评（重点点评目标词义与句式理解是否到位）"
}`
        : `Evaluate the learner's English sentence.
Task mode: ${mode === 'zh_to_en' ? 'Chinese-to-English translation' : 'Free sentence creation'}
Prompt: ${promptZh}
Required target words: ${targetWords.join(', ')}
Grammar focus: ${grammarFocus}
Learner's submission: "${userText}"

Return STRICT JSON:
{
  "score": 85,
  "isCorrect": true,
  "errors": [
    {
      "original": "wrong phrase",
      "correction": "corrected phrase",
      "reasonZh": "清晰易懂的中文原因说明"
    }
  ],
  "nativeUpgrade": "A more natural, idiomatic native-speaker version of the learner's idea using the target words.",
  "commentZh": "一句鼓励且有针对性的中文总评（含是否准确用上了目标词）"
}`,
    },
  ];
}

export function buildTopicWordbookMessages(params: {
  topic: string;
  count: number;
  cefrLevel: CefrLevel;
}): ChatMessage[] {
  const { topic, count, cefrLevel } = params;
  return [
    {
      role: 'system',
      content:
        'You are an English lexicographer creating high-utility study wordbooks for Chinese learners. Return ONLY a valid JSON array.',
    },
    {
      role: 'user',
      content: `Generate ${count} practical, non-duplicate English vocabulary words for the topic: "${topic}" at CEFR level ${cefrLevel}.
Return STRICT JSON array:
[
  {
    "word": "example",
    "phoneticUs": "/ɪɡˈzæmpl/",
    "phoneticUk": "/ɪɡˈzɑːmpl/",
    "meanings": [{ "pos": "n.", "zh": "例子；榜样", "en": "a representative case" }],
    "examples": [{ "en": "Natural sentence using the word.", "zh": "对应中文翻译。" }],
    "collocations": ["set an example", "for example"],
    "mnemonic": "简短词根词缀或联想助记"
  }
]`,
    },
  ];
}

export function buildBatchEnrichMessages(words: string[]): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        'You are a concise English-Chinese dictionary API. Return ONLY a valid JSON array matching the requested schema.',
    },
    {
      role: 'user',
      content: `Enrich the following English words with accurate US/UK IPA phonetics, core part of speech & Chinese meaning, 1 natural bilingual example sentence, 2-3 collocations, and 1 short Chinese root/association mnemonic:
${words.join(', ')}

Return STRICT JSON array:
[
  {
    "word": "adapt",
    "phoneticUs": "/əˈdæpt/",
    "phoneticUk": "/əˈdæpt/",
    "meanings": [{ "pos": "v.", "zh": "适应；改编", "en": "adjust to new conditions" }],
    "examples": [{ "en": "Natural example sentence.", "zh": "例句中文翻译。" }],
    "collocations": ["adapt to", "highly adaptable"],
    "mnemonic": "ad-(去) + apt(适合) → 适应"
  }
]`,
    },
  ];
}

export function buildSingleMnemonicMessages(word: WordItem): ChatMessage[] {
  const meaningStr = word.meanings.map((m) => `${m.pos}${m.zh}`).join('；');
  return [
    {
      role: 'system',
      content: 'You are an English etymology and memory coach. Return ONLY a strict JSON object.',
    },
    {
      role: 'user',
      content: `For the English word "${word.word}" (${meaningStr}), provide:
1. A memorable Chinese root/affix or vivid association mnemonic ("mnemonic")
2. 3 common collocations ("collocations")
3. 1 natural example sentence with Chinese translation ("exampleEn", "exampleZh")

Return STRICT JSON:
{
  "mnemonic": "...",
  "collocations": ["...", "...", "..."],
  "exampleEn": "...",
  "exampleZh": "..."
}`,
    },
  ];
}

export function buildGeneratePhraseUnitMessages(params: {
  track: PhraseTrack;
  unitNumber: number;
  topic?: string;
  cefrLevel: CefrLevel;
  existingPhrases: string[];
}): ChatMessage[] {
  const { track, unitNumber, topic, cefrLevel, existingPhrases } = params;
  const trackLabel =
    track === 'daily'
      ? 'Daily Spoken English & Workplace Idiomatic Chunks (日常地道口语与职场高频短语)'
      : 'Chinese Exam & Academic High-Score Collocations (四六级/考研/雅思/托福阅读与写作高频搭配)';
  const excludeSlice = existingPhrases.slice(-160).join(', ');

  return [
    {
      role: 'system',
      content:
        'You are an expert English curriculum designer for Chinese learners. Return ONLY a strict valid JSON object with no markdown fences.',
    },
    {
      role: 'user',
      content: `Design Unit ${unitNumber} for the "${trackLabel}" track at CEFR ${cefrLevel} level.
${topic ? `Specific theme requested by learner: "${topic}".` : 'Choose a fresh, practical, cohesive theme that naturally continues the curriculum.'}
Generate exactly 10 high-value, authentic English phrases/collocations.
DO NOT repeat ANY of these existing phrases:
${excludeSlice || '(none)'}

Return STRICT JSON:
{
  "title": "6-12个汉字的简洁单元标题",
  "subtitle": "一句话说明本单元适用场景",
  "cefrLevel": "${cefrLevel}",
  "items": [
    {
      "phrase": "core English phrase",
      "pattern": "grammar skeleton, e.g. look forward to + n./doing",
      "zh": "精准简明的中文释义",
      "usageTip": "一句实用避坑或用法提示（中文）",
      "cefrLevel": "${cefrLevel}",
      "examples": [
        { "en": "Natural example sentence 1.", "zh": "对应中文翻译 1。" },
        { "en": "Natural example sentence 2.", "zh": "对应中文翻译 2。" }
      ]
    }
  ]
}`,
    },
  ];
}

export function buildEnrichPhrasesMessages(phrases: string[]): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        'You are a concise English phrase dictionary API for Chinese learners. Return ONLY a strict JSON array.',
    },
    {
      role: 'user',
      content: `Enrich these English phrases with structural pattern, Chinese meaning, 1 concise Chinese usage tip, and 2 natural bilingual example sentences:
${phrases.join('\n')}

Return STRICT JSON array:
[
  {
    "phrase": "exact input phrase",
    "pattern": "structural pattern",
    "zh": "中文释义",
    "usageTip": "实用避坑提示",
    "examples": [
      { "en": "Natural sentence 1.", "zh": "中文翻译 1。" },
      { "en": "Natural sentence 2.", "zh": "中文翻译 2。" }
    ]
  }
]`,
    },
  ];
}

export function buildSpeakingStartMessages(params: {
  scenarioTitle: string;
  scenarioPrompt: string;
  cefrLevel: CefrLevel;
  targetExpressions: string[];
}): ChatMessage[] {
  const { scenarioTitle, scenarioPrompt, cefrLevel, targetExpressions } = params;
  const targetsNote =
    targetExpressions.length > 0
      ? `Target words/phrases the learner wants to practice naturally during this chat:\n${targetExpressions.map((t) => `- ${t}`).join('\n')}`
      : 'This is a free-flow scenario chat without fixed target vocabulary.';

  return [
    {
      role: 'system',
      content: `You are a warm, natural native English conversation partner and coach for a Chinese learner at CEFR ${cefrLevel} level.
Keep your English replies concise (1-2 natural spoken sentences), friendly, and always end with an easy, concrete follow-up question so the learner never feels stuck.
Return ONLY a strict valid JSON object.`,
    },
    {
      role: 'user',
      content: `Start a realistic spoken roleplay for scenario: "${scenarioTitle}" (${scenarioPrompt}).
${targetsNote}

Return STRICT JSON:
{
  "replyEn": "Your friendly opening line in natural spoken English (1-2 sentences ending with an easy question).",
  "replyZh": "上面这句英文的自然中文翻译。",
  "hints": [
    {
      "zhIdea": "给学习者的中文回复思路 1（简短自然）",
      "enSuggestion": "Natural example English reply 1 (weave in one target word/phrase if applicable).",
      "targetUsed": "optional target word/phrase used here"
    },
    {
      "zhIdea": "给学习者的中文回复思路 2（另一种角度）",
      "enSuggestion": "Natural example English reply 2.",
      "targetUsed": "optional target word/phrase used here"
    }
  ]
}`,
    },
  ];
}

export function buildSpeakingTurnMessages(params: {
  scenarioTitle: string;
  scenarioPrompt: string;
  cefrLevel: CefrLevel;
  targetExpressions: string[];
  unusedTargets: string[];
  history: SpeakingMessage[];
  userText: string;
}): ChatMessage[] {
  const {
    scenarioTitle,
    scenarioPrompt,
    cefrLevel,
    targetExpressions,
    unusedTargets,
    history,
    userText,
  } = params;

  const recentTranscript = history
    .slice(-8)
    .map((m) => `${m.role === 'assistant' ? 'Partner' : 'Learner'}: ${m.textEn}`)
    .join('\n');

  return [
    {
      role: 'system',
      content: `You are a warm, encouraging native English conversation partner and speaking coach for a Chinese learner at CEFR ${cefrLevel} level.
You do TWO jobs in one strict JSON response:
1. Give brief, kind, actionable coaching feedback on the learner's latest reply (score 0-100, gentle grammar fix if needed, one more natural Native upgrade sentence, and 1-2 sentences of Chinese coaching).
2. Continue the roleplay naturally in 1-2 spoken English sentences (ending with an easy question) and provide 2 optional rescue reply ideas for the learner's next turn.
Return ONLY valid JSON with no markdown fences.`,
    },
    {
      role: 'user',
      content: `Scenario: "${scenarioTitle}" (${scenarioPrompt})
All target words/phrases: ${targetExpressions.length > 0 ? targetExpressions.join(', ') : '(free conversation)'}
Still unused targets (gently guide toward these in hints): ${unusedTargets.length > 0 ? unusedTargets.join(', ') : '(all used or free chat)'}

Recent conversation:
${recentTranscript}

Learner's latest reply:
"${userText}"

Return STRICT JSON:
{
  "feedback": {
    "score": 88,
    "corrected": "Grammatically fixed version of learner's sentence (or exact sentence if already accurate)",
    "nativeUpgrade": "A smoother, more idiomatic native speaker way to express the learner's exact idea",
    "commentZh": "1-2句中文口语教练点评：先肯定说得好的地方，再点出1个最关键的发音/用词/语法优化点"
  },
  "replyEn": "Your natural in-character reply in 1-2 spoken sentences ending with an easy follow-up question.",
  "replyZh": "回复的中文翻译。",
  "hints": [
    {
      "zhIdea": "下一轮可参考的中文回复思路 1",
      "enSuggestion": "Natural English reply idea 1 (try weaving in an unused target if natural).",
      "targetUsed": "optional target word/phrase used"
    },
    {
      "zhIdea": "下一轮可参考的中文回复思路 2",
      "enSuggestion": "Natural English reply idea 2.",
      "targetUsed": "optional target word/phrase used"
    }
  ]
}`,
    },
  ];
}
