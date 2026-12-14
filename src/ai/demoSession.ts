import type { PracticeSession } from '../types';
import { getLocalDateKey } from '../utils/date';

/**
 * Built-in high-craft Demo Context Studio session so users can experience
 * cloze story reading, grammar breakdown, drills, and writing prompts
 * even before entering an LLM API key.
 */
export function createDemoPracticeSession(): PracticeSession {
  return {
    id: `demo-session-${Date.now()}`,
    date: getLocalDateKey(),
    targetWords: [
      'adapt',
      'anticipate',
      'consistent',
      'context',
      'crucial',
      'efficient',
      'obstacle',
      'resolve',
    ],
    weakWords: ['anticipate', 'obstacle', 'crucial'],
    genre: 'mystery',
    cefrLevel: 'B1',
    isDemo: true,
    storyData: {
      title: 'The Midnight Note in Room 404',
      titleZh: '404 房间的午夜纸条（内置 Demo 体验）',
      genre: 'mystery',
      cefrLevel: 'B1',
      sentences: [
        {
          id: 1,
          en: 'Detective Lin did not anticipate finding a coded English diary inside the abandoned bookstore.',
          zh: '林侦探没有预料到会在这家废弃书店里发现一本加密的英文日记。',
          targetWordsUsed: ['anticipate'],
          grammarNote:
            'anticipate + doing（动名词）表示「预料做某事」，注意后接 finding 而非不定式 to find。',
        },
        {
          id: 2,
          en: 'At first, the missing pages seemed like an impossible obstacle to solving the case.',
          zh: '起初，缺失的书页看起来像是破案途中一道无法逾越的障碍。',
          targetWordsUsed: ['obstacle'],
          grammarNote:
            'an obstacle to doing sth 是固定搭配，这里的 to 是介词，因此后面接动名词 solving。',
        },
        {
          id: 3,
          en: 'However, Lin noticed a consistent pattern of underlined dates that pointed to a crucial meeting at midnight.',
          zh: '然而，林侦探注意到带有下划线的日期存在一种始终如一的规律，指向午夜一场至关重要的会面。',
          targetWordsUsed: ['consistent', 'crucial'],
          grammarNote:
            'that pointed to... 是定语从句，修饰先行词 pattern；point to 表示「指向、暗示」。',
        },
        {
          id: 4,
          en: 'By reading each mysterious phrase in its full context, she decoded the address in an efficient ten-minute burst.',
          zh: '通过结合完整上下文解读每句神秘短语，她在高效的十分钟冲刺里破译出了地址。',
          targetWordsUsed: ['context', 'efficient'],
          grammarNote:
            'By + doing 作方式状语，表示「通过某种手段」；in context 为高频搭配「在语境中」。',
        },
        {
          id: 5,
          en: 'When the lights suddenly went out in Room 404, Lin had to adapt quickly to the darkness.',
          zh: '当 404 房间的灯光突然熄灭时，林侦探必须迅速适应黑暗。',
          targetWordsUsed: ['adapt'],
          grammarNote:
            'adapt to 表示「适应……」（注意区分 adopt 收养/采纳）；when 引导时间状语从句。',
        },
        {
          id: 6,
          en: 'A quiet click echoed behind the bookshelf, and Lin smiled—she was finally ready to resolve the five-year mystery.',
          zh: '书架后传来一声轻响，林侦探微笑了——她终于准备好彻底解开这桩尘封五年的谜案。',
          targetWordsUsed: ['resolve'],
          grammarNote:
            '破折号用于引出进一步解释；be ready to resolve 表示「准备好解决/解开」。',
        },
      ],
      blanks: [
        {
          id: 1,
          sentenceId: 1,
          answer: 'anticipate',
          baseWord: 'anticipate',
          posHint: 'v.',
          zhHint: '预料；预期',
        },
        {
          id: 2,
          sentenceId: 2,
          answer: 'obstacle',
          baseWord: 'obstacle',
          posHint: 'n.',
          zhHint: '障碍；阻碍',
        },
        {
          id: 3,
          sentenceId: 3,
          answer: 'consistent',
          baseWord: 'consistent',
          posHint: 'adj.',
          zhHint: '一致的；始终如一的',
        },
        {
          id: 4,
          sentenceId: 3,
          answer: 'crucial',
          baseWord: 'crucial',
          posHint: 'adj.',
          zhHint: '至关重要的',
        },
        {
          id: 5,
          sentenceId: 4,
          answer: 'context',
          baseWord: 'context',
          posHint: 'n.',
          zhHint: '上下文；语境',
        },
        {
          id: 6,
          sentenceId: 4,
          answer: 'efficient',
          baseWord: 'efficient',
          posHint: 'adj.',
          zhHint: '高效的',
        },
        {
          id: 7,
          sentenceId: 5,
          answer: 'adapt',
          baseWord: 'adapt',
          posHint: 'v.',
          zhHint: '适应',
        },
        {
          id: 8,
          sentenceId: 6,
          answer: 'resolve',
          baseWord: 'resolve',
          posHint: 'v.',
          zhHint: '解决；解开',
        },
      ],
    },
    grammarDrills: [
      {
        id: 1,
        type: 'collocation',
        targetWord: 'anticipate',
        question: 'We did not anticipate ____ so many visitors on a rainy Monday morning.',
        options: ['seeing', 'to see', 'saw', 'seen'],
        answerIndex: 0,
        explanationZh: 'anticipate 后接动名词（doing）作宾语，固定用法为 anticipate doing sth。',
      },
      {
        id: 2,
        type: 'collocation',
        targetWord: 'obstacle',
        question: 'Lack of daily review is often the biggest obstacle ____ mastering new vocabulary.',
        options: ['of', 'for', 'to', 'at'],
        answerIndex: 2,
        explanationZh: '固定搭配 obstacle to (doing) sth 表示「做某事的障碍」，其中 to 为介词。',
      },
      {
        id: 3,
        type: 'synonym',
        targetWord: 'adapt',
        question: 'New employees usually need a few weeks to ____ to the fast-paced workflow.',
        options: ['adopt', 'adapt', 'adept', 'admit'],
        answerIndex: 1,
        explanationZh:
          'adapt to 表示「适应」；adopt 意为「采纳/收养」，adept 是形容词「熟练的」，注意拼写辨析。',
      },
      {
        id: 4,
        type: 'word_form',
        targetWord: 'efficient',
        question: 'Spaced repetition significantly improves the ____ of long-term word retention.',
        options: ['efficient', 'efficiently', 'efficiency', 'sufficient'],
        answerIndex: 2,
        explanationZh: '定冠词 the 后、介词 of 前需要填入名词形式 efficiency（效率）。',
      },
      {
        id: 5,
        type: 'collocation',
        targetWord: 'crucial',
        question: 'Active recall plays a ____ role in transferring words to long-term memory.',
        options: ['crucial', 'casual', 'mutual', 'gradual'],
        answerIndex: 0,
        explanationZh: '高频固定搭配 play a crucial role in... 表示「在……中起至关重要的作用」。',
      },
      {
        id: 6,
        type: 'tense',
        targetWord: 'resolve',
        question: 'By the time the meeting ended, the team ____ all the technical conflicts.',
        options: ['resolves', 'has resolved', 'had resolved', 'will resolve'],
        answerIndex: 2,
        explanationZh: 'By the time + 过去时（ended）常与过去完成时（had resolved）连用，强调「过去的过去」已完成。',
      },
    ],
    writingPrompts: [
      {
        id: 1,
        mode: 'en_to_zh',
        targetWords: ['anticipate', 'resolve'],
        sourceEn:
          'Although she did not anticipate such a complex obstacle, consistent reading helped her resolve the mystery efficiently.',
        promptZh: '请将上面的英文句子准确、流畅地翻译成中文：',
        grammarFocus: 'Although 让步状语从句 + anticipate / resolve 核心词义',
        referenceAnswer:
          '尽管她没有预料到会遇到如此复杂的障碍，但坚持不懈的阅读帮她高效地解开了谜团。',
      },
      {
        id: 2,
        mode: 'zh_to_en',
        targetWords: ['context', 'crucial'],
        promptZh: '把这句话翻译成英语：结合语境背单词对于提升阅读速度至关重要。',
        grammarFocus: '动名词作主语 + be crucial for/to doing sth',
        referenceAnswer: 'Memorizing words in context is crucial for improving your reading speed.',
      },
      {
        id: 3,
        mode: 'free_sentence',
        targetWords: ['adapt', 'efficient'],
        promptZh: '用 adapt 和 efficient 自由造一个关于你工作或学习经历的英语句子。',
        grammarFocus: 'adapt to + 名词/动名词',
        referenceAnswer:
          'I adapted quickly to the new study app because its spaced review plan is so efficient.',
      },
    ],
    createdAt: Date.now(),
  };
}
