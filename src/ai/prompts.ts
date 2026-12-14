import type { CefrLevel, StoryGenre, WordItem } from '../types';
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

  const systemPrompt = `You are an expert English linguistics coach and creative writer designing contextual memory exercises for Chinese learners.
You MUST reply ONLY with a valid JSON object matching the exact schema requested—no markdown fences, no commentary outside JSON.`;

  const userPrompt = `Create a cohesive, engaging learning pack using ALL of the following target words:
${wordSpec}

Requirements:
1. Story genre: ${genreMeta.promptHint}
2. Target CEFR difficulty: ${cefrLevel}. Keep the English completely natural, vivid, and enjoyable—never robotic!
3. Write 6 to 8 sentences so every target word appears naturally at least once (inflections like past tense/plural are encouraged when grammatically natural). Give priority/weak words memorable spotlight roles.
4. Create "blanks" covering 6 to 10 target word occurrences across the story. CRITICAL: Each blank's "answer" MUST match an EXACT substring inside the corresponding sentence's "en" text!
5. For each sentence, provide a natural Chinese translation ("zh") and a concise Chinese grammar breakdown ("grammarNote") pointing out clauses, tense, collocations, or word forms.
6. Create 6 "grammarDrills" testing word form ("word_form"), collocations ("collocation"), tense/voice ("tense"), or synonym nuances ("synonym") specifically anchored on these target words. Each drill must have exactly 4 distinct options and a clear Chinese explanation.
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
        "grammarNote": "精炼中文语法拆解（从句/时态/固定搭配）"
      }
    ],
    "blanks": [
      {
        "id": 1,
        "sentenceId": 1,
        "answer": "exact word form inside sentence en",
        "baseWord": "base word from target list",
        "posHint": "v. / adj. / n.",
        "zhHint": "简短中文提示"
      }
    ]
  },
  "grammarDrills": [
    {
      "id": 1,
      "type": "word_form",
      "targetWord": "adapt",
      "question": "Sentence with ____ blank.",
      "options": ["optA", "optB", "optC", "optD"],
      "answerIndex": 0,
      "explanationZh": "简洁准确的中文解析"
    }
  ],
  "writingPrompts": [
    {
      "id": 1,
      "mode": "en_to_zh",
      "targetWords": ["word1", "word2"],
      "sourceEn": "An authentic English sentence using word1 and word2.",
      "promptZh": "请将上面的英文句子准确、流畅地翻译成中文。",
      "grammarFocus": "长难句结构或核心词义辨析",
      "referenceAnswer": "自然流畅的中文参考译文。"
    },
    {
      "id": 2,
      "mode": "zh_to_en",
      "targetWords": ["word3"],
      "promptZh": "请将这句话翻译成英语：...",
      "grammarFocus": "定语从句 / 现在完成时等",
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
