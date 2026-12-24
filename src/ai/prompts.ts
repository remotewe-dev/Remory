import type {
  CefrLevel,
  MnemonicStyle,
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

  const systemPrompt = `You are a patient, crystal-clear Chinese English teacher explaining sentences to beginners.
STRICT BAN: NEVER write lazy or abstract grammar summaries like "使用了现在时态和被动语态" or "使用了不定式短语，表达了……" — those are useless to beginners and often factually wrong!
Instead, ALWAYS show EVERY sentence's core SVO/SVC skeleton ("core": 主语/谓语/宾语 or 主语/系动词/表语), break the sentence into building-block phrases ("chunks") each labeled with its exact Chinese grammatical role ("role"), highlight concrete reusable phrases ("collocations"), and give ONE super specific plain-Chinese tip ("beginnerTip") referencing exact words from that sentence.
You MUST reply ONLY with a valid JSON object matching the exact schema requested—no markdown fences, no commentary outside JSON.`;

  const userPrompt = `Create a cohesive, engaging learning pack using ALL of the following target words:
${wordSpec}

Requirements:
1. Story genre: ${genreMeta.promptHint}
2. Target CEFR difficulty: ${cefrLevel}. Keep the English completely natural, vivid, and enjoyable—like a real short article or novel excerpt, never robotic!
3. CRITICAL COLLOCATION QUALITY: Use every target word ONLY in 100% authentic, idiomatic native-English collocations (e.g., "allocate time/resources/funds", "play a significant role" — NEVER unnatural Chinglish like "allocate a role"). If a word needs its own dedicated clause to sound completely natural, give it one.
4. Write 6 to 7 sentences so every target word appears naturally at least once (inflections like past tense/plural are encouraged when grammatically natural). Give priority/weak words memorable spotlight roles.
5. For EVERY sentence, provide ALL of the following beginner-friendly fields:
   - "zh": natural, fluent Chinese translation.
   - "core": the main clause's core grammatical skeleton (stripping away modifiers/adverbials so beginners instantly see who does what to whom!):
     * "pattern": concise Chinese structure label ("主 + 谓 + 宾", "主 + 系 + 表", "主 + 谓", "主 + 谓 + 宾 + 宾补", or "主 + 谓 + 间宾 + 直宾").
     * "slots": 2 to 4 items of { "label", "en", "zh" } using exact core words from the sentence. Use accurate labels ("主语", "谓语", "宾语", "系动词", "表语", "补语", "间接宾语", "直接宾语"). NEVER invent a fake 宾语 for an intransitive or linking-verb sentence.
   - "chunks": break the EXACT English sentence in left-to-right order into 3 to 5 bite-sized phrases, each with:
     * "role": concise Chinese syntactic role! Use "主语", "谓语", "宾语", "系动词", "表语", "补语" for core parts (split 谓语 and 宾语/表语 into separate chunks whenever natural!), and specify what modifiers do (e.g. "定语·修饰plan", "状语·表目的", "状语·表时间", "状语·表方式", "从句·修饰...", "并列谓语", "连接词").
     * "en": exact slice of the sentence.
     * "zh": literal plain-Chinese meaning for left-to-right reading.
   - "collocations": 1 to 2 reusable English expressions taken directly from this sentence with plain Chinese meaning (e.g. { "en": "adapt one's plan", "zh": "调整方案" }).
   - "beginnerTip": ONE concrete, friendly tip pointing to an ACTUAL word/pattern in this sentence (e.g. "adapt 是及物动词，后面直接加要调整的东西（his plan），表示“调整某物”。"). NEVER write vague lines like "使用了现在时态/被动语态"!
6. Create 6 "grammarDrills" testing word form ("word_form"), collocations ("collocation"), tense/voice ("tense"), or synonym nuances ("synonym") specifically anchored on these target words. Each drill must have exactly 4 distinct options and a crystal-clear plain-Chinese explanation ("explanationZh") naming the exact reason why the right option fits.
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
        "en": "To solve the mystery, Detective James adapted his plan to fit the new clues.",
        "zh": "为了解开这个谜团，侦探詹姆斯调整了自己的方案以契合新线索。",
        "targetWordsUsed": ["adapt"],
        "core": {
          "pattern": "主 + 谓 + 宾",
          "slots": [
            { "label": "主语", "en": "Detective James", "zh": "侦探詹姆斯" },
            { "label": "谓语", "en": "adapted", "zh": "调整了" },
            { "label": "宾语", "en": "his plan", "zh": "他的方案" }
          ]
        },
        "chunks": [
          { "role": "状语·表目的", "en": "To solve the mystery,", "zh": "为了解开这个谜团，" },
          { "role": "主语", "en": "Detective James", "zh": "侦探詹姆斯" },
          { "role": "谓语", "en": "adapted", "zh": "调整了" },
          { "role": "宾语", "en": "his plan", "zh": "他的方案" },
          { "role": "状语·表目的", "en": "to fit the new clues.", "zh": "以契合新线索。" }
        ],
        "collocations": [
          { "en": "solve the mystery", "zh": "解开谜团" },
          { "en": "adapt one's plan", "zh": "调整方案" }
        ],
        "beginnerTip": "句首和句尾的 to solve / to fit 都是表目的的“为了……”，先把它们剥掉，主干就是超简单的 Detective James adapted his plan。"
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

export const MNEMONIC_STYLE_ORDER: MnemonicStyle[] = [
  'root',
  'scene',
  'contrast',
  'phonetic',
];

export const MNEMONIC_STYLE_LABELS: Record<MnemonicStyle, string> = {
  root: '词根拆解',
  scene: '画面联想',
  contrast: '熟词对比',
  phonetic: '谐音口诀',
};

const MNEMONIC_STYLE_INSTRUCTIONS: Record<MnemonicStyle, string> = {
  root:
    '【词根拆解】准确拆解这个词的前后缀、词根或合成部分，一步步推导出核心含义（示例："pre-(提前) + dict(说) → 提前说出来 → 预测；预言"）。切忌生造不存在的假词根；如果本身不是典型词根词，请用熟词拼接逻辑讲清。',
  scene:
    '【画面联想】不要拆词根！请用 1～2 句具体、有画面感的日常或电影场景，把这个英文词和它的中文意思牢牢绑在一起（示例："想象咖啡馆点单时，服务员问要美式还是换个燕麦拿铁——摆在面前的另一个备选方案就是 alternative"）。',
  contrast:
    '【熟词对比】不要拆词根！请拿中国学习者早已认识的简单熟词、同族词或易混近义词来做锚点对比，一句话讲清记忆抓手与微妙区别（示例："由熟词 alter(改变) 延伸而来：改掉原计划换成另一套备选方案就是 alternative；对比 option 偏普通选项，alternative 更强调「二选一 / 替代方案」"）。',
  phonetic:
    '【谐音口诀】不要拆词根！请结合这个单词的英文读音或拼写字母，编 1 句幽默、顺口、有记忆点的简体中文谐音口诀，自然带出中文词义（示例："读音像「奥特那踢」→ 选奥特曼还是那只爱踢球的？两者选一、另类替代方案"）。',
};

export function buildSingleMnemonicMessages(word: WordItem): ChatMessage[] {
  const meaningStr = word.meanings.map((m) => `${m.pos}${m.zh}`).join('；');
  return [
    {
      role: 'system',
      content:
        '你是面向中国英语学习者的资深词汇记忆教练。请严格只输出一个合法 JSON 对象，不要 markdown 代码块。mnemonic 和 exampleZh 必须使用简明自然的简体中文，严禁只写纯英文，严禁生造错误的词根词源。',
    },
    {
      role: 'user',
      content: `请为英文单词 "${word.word}"（中文释义：${meaningStr}）生成学习卡片补充内容：
1. "pos"：最常用词性缩写（如 "n."、"v."、"adj."、"adv."、"n./v."）
2. "mnemonic"：必须用**简体中文**写 1 条直观好记的记忆法——${MNEMONIC_STYLE_INSTRUCTIONS.root} 严禁只返回纯英文！
3. "collocations"：3 个地道高频英文搭配
4. "exampleEn" 与 "exampleZh"：1 句日常或职场常用英文例句及对应的自然简体中文翻译

严格返回 JSON（注意 mnemonic 和 exampleZh 必须是简体中文）：
{
  "pos": "v.",
  "mnemonic": "pre-(提前) + dict(说) → 提前说出来 → 预测；预言",
  "collocations": ["predict the future", "hard to predict", "accurately predict"],
  "exampleEn": "It is hard to predict how the weather will change tomorrow.",
  "exampleZh": "很难预测明天的天气会怎么变化。"
}`,
    },
  ];
}

export function buildMnemonicOnlyMessages(
  word: WordItem,
  options: { style: MnemonicStyle; previousMnemonics?: string[] }
): ChatMessage[] {
  const meaningStr = word.meanings.map((m) => `${m.pos}${m.zh}`).join('；');
  const phoneticHint = word.phoneticUs || word.phoneticUk || '';
  const avoidList = (options.previousMnemonics ?? [])
    .map((m) => m.trim())
    .filter(Boolean)
    .slice(-4);
  const avoidBlock =
    avoidList.length > 0
      ? `\n已给过以下助记（用户想换新角度，严禁重复或只改几个字）：\n${avoidList
          .map((m, idx) => `${idx + 1}. ${m}`)
          .join('\n')}\n`
      : '';

  return [
    {
      role: 'system',
      content:
        '你是面向中国英语学习者的创意词汇记忆教练，擅长根据不同记忆法给出真正令人拍案叫绝的中文助记。请严格只输出一个合法 JSON 对象，不要 markdown 代码块，不要加【】标签前缀，内容必须是自然简体中文。',
    },
    {
      role: 'user',
      content: `请为英文单词 "${word.word}"${phoneticHint ? `（音标 ${phoneticHint}）` : ''}（中文释义：${meaningStr}）换一种全新的记忆方法。
本次必须严格采用：
${MNEMONIC_STYLE_INSTRUCTIONS[options.style]}
${avoidBlock}
要求：
- 只输出 1 条精炼好记的简体中文助记（25～75 字以内，直接给正文，不要带「画面联想：」之类的前缀标签）。
- 严格返回 JSON：
{
  "mnemonic": "这里写全新的简体中文助记正文"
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

export function buildFoundationLessonMessages(params: {
  topic: string;
  cefrLevel: CefrLevel;
}): ChatMessage[] {
  const { topic, cefrLevel } = params;
  return [
    {
      role: 'system',
      content: `You are a beloved, crystal-clear English coach for Chinese beginners and intermediate learners (CEFR ${cefrLevel}).
Your superpower is explaining tricky English grammar, sentence patterns, or practical usage in PLAIN, friendly Chinese — NEVER intimidating textbook jargon!
Every lesson you design MUST include:
1. Exactly 2 clear formula blocks with plain-Chinese intuition, a concrete Chinese-English mistake comparison ("compareWrong" vs "compareRight"), and 2-3 natural spoken/daily examples with an exact substring "highlight".
2. Exactly 4 fun, practical exercises: 2 "word_order" (3-5 natural phrase chunks in "correctOrder" & "wordBank"), 1 "spot_fix" (4 options, 1 correct), and 1 "choice" (4 options, 1 correct), each with a warm plain-Chinese "explanationZh".
3. 3 reusable "speakingPromptHints" the learner can immediately practice in spoken conversation.
Return ONLY a strict valid JSON object with no markdown fences.`,
    },
    {
      role: 'user',
      content: `Create a custom zero-jargon mini-lesson on the learner's requested topic:
"${topic}"
Target level: CEFR ${cefrLevel}.

Return STRICT JSON:
{
  "title": "6-14个汉字的吸睛易懂课名",
  "subtitle": "一句话大白话说明本课解决什么痛点",
  "summaryGoal": "学完这节课能立刻掌握什么能力（1句话）",
  "cefrLevel": "${cefrLevel}",
  "formulas": [
    {
      "title": "规则/场景 1 的大白话标题",
      "formula": "一眼看懂的句型骨架公式",
      "plainExplain": "2-3句零术语大白话讲解，让初学者秒懂直觉。",
      "compareWrong": "常见中式错误例句（英文）",
      "compareRight": "地道正确英文例句",
      "examples": [
        {
          "en": "Natural English example sentence 1.",
          "zh": "自然中文翻译 1。",
          "highlight": "exact substring from en to highlight"
        },
        {
          "en": "Natural English example sentence 2.",
          "zh": "自然中文翻译 2。",
          "highlight": "exact substring from en to highlight"
        }
      ]
    }
  ],
  "exercises": [
    {
      "kind": "word_order",
      "promptZh": "把积木拼成地道英文：...",
      "wordBank": ["Chunk 1", "chunk 2", "chunk 3", "chunk 4."],
      "correctOrder": ["Chunk 1", "chunk 2", "chunk 3", "chunk 4."],
      "explanationZh": "大白话解释为什么按这个语序。"
    },
    {
      "kind": "spot_fix",
      "promptZh": "找出没有中式错误的一句：",
      "questionEn": "表达「...」",
      "options": ["Wrong A.", "Right B.", "Wrong C.", "Wrong D."],
      "answerIndex": 1,
      "explanationZh": "大白话解释为什么选 B。"
    },
    {
      "kind": "choice",
      "promptZh": "场景实战选择：",
      "questionEn": "Natural English sentence with ____ blank.",
      "options": ["opt1", "opt2", "opt3", "opt4"],
      "answerIndex": 0,
      "explanationZh": "大白话解释原因。"
    },
    {
      "kind": "word_order",
      "promptZh": "把积木拼成：...",
      "wordBank": ["Chunk 1", "chunk 2", "chunk 3."],
      "correctOrder": ["Chunk 1", "chunk 2", "chunk 3."],
      "explanationZh": "大白话解析。"
    }
  ],
  "speakingPromptHints": [
    "reusable pattern 1 ...",
    "reusable pattern 2 ...",
    "reusable pattern 3 ..."
  ]
}`,
    },
  ];
}
