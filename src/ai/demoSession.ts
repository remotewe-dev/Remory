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
          core: {
            pattern: '主 + 谓 + 宾',
            slots: [
              { label: '主语', en: 'Detective Lin', zh: '林侦探' },
              { label: '谓语', en: 'did not anticipate', zh: '没有预料到' },
              { label: '宾语', en: 'finding a coded English diary', zh: '发现一本加密英文日记' },
            ],
          },
          chunks: [
            { role: '主语', en: 'Detective Lin', zh: '林侦探' },
            { role: '谓语', en: 'did not anticipate', zh: '没有预料到' },
            { role: '非谓语·动名词作宾语', en: 'finding a coded English diary', zh: '发现一本加密英文日记' },
            { role: '介词短语·表地点', en: 'inside the abandoned bookstore.', zh: '在废弃书店里面。' },
          ],
          collocations: [
            { en: 'anticipate doing sth', zh: '预料到会做某事' },
          ],
          grammarPoints: [
            {
              tag: '非谓语·动名词作宾语',
              target: 'anticipate finding',
              explanation: 'anticipate 后固定接动名词（V-ing）作宾语，因此用 finding，不能接不定式 to find。',
            },
            {
              tag: '过去分词作前置定语',
              target: 'coded / abandoned',
              explanation: 'coded（被加密的）与 abandoned（被废弃的）都是过去分词作定语，带被动与完成含义。',
            },
          ],
          grammarNote:
            'anticipate + doing（动名词）表示「预料做某事」，注意后接 finding 而非不定式 to find。',
        },
        {
          id: 2,
          en: 'At first, the missing pages seemed like an impossible obstacle to solving the case.',
          zh: '起初，缺失的书页看起来像是破案途中一道无法逾越的障碍。',
          targetWordsUsed: ['obstacle'],
          core: {
            pattern: '主 + 系 + 表',
            slots: [
              { label: '主语', en: 'the missing pages', zh: '缺失的书页' },
              { label: '系动词', en: 'seemed like', zh: '看起来像' },
              { label: '表语', en: 'an impossible obstacle', zh: '一道无法逾越的障碍' },
            ],
          },
          chunks: [
            { role: '状语·表时间', en: 'At first,', zh: '起初，' },
            { role: '主语', en: 'the missing pages', zh: '缺失的书页' },
            { role: '系动词', en: 'seemed like', zh: '看起来像是' },
            { role: '表语', en: 'an impossible obstacle', zh: '一道无法逾越的障碍' },
            { role: '非谓语·动名词作介宾', en: 'to solving the case.', zh: '通往破案的（障碍）。' },
          ],
          collocations: [
            { en: 'an obstacle to doing sth', zh: '做某事的障碍' },
          ],
          grammarPoints: [
            {
              tag: '系表结构',
              target: 'seemed like an impossible obstacle',
              explanation: 'seem 是常见感官/状态系动词，seem like + 名词表示“看起来像……”。',
            },
            {
              tag: '介词 to + 动名词',
              target: 'to solving the case',
              explanation: 'an obstacle to doing sth 中的 to 是介词而非不定式符号，因此后接动名词 solving。',
            },
          ],
          grammarNote:
            'an obstacle to doing sth 是固定搭配，这里的 to 是介词，因此后面接动名词 solving。',
        },
        {
          id: 3,
          en: 'However, Lin noticed a consistent pattern of underlined dates that pointed to a crucial meeting at midnight.',
          zh: '然而，林侦探注意到带有下划线的日期存在一种始终如一的规律，指向午夜一场至关重要的会面。',
          targetWordsUsed: ['consistent', 'crucial'],
          core: {
            pattern: '主 + 谓 + 宾',
            slots: [
              { label: '主语', en: 'Lin', zh: '林侦探' },
              { label: '谓语', en: 'noticed', zh: '注意到了' },
              { label: '宾语', en: 'a consistent pattern', zh: '一种一致的规律' },
            ],
          },
          chunks: [
            { role: '连接词', en: 'However,', zh: '然而，' },
            { role: '主语', en: 'Lin', zh: '林侦探' },
            { role: '谓语', en: 'noticed', zh: '注意到了' },
            { role: '宾语', en: 'a consistent pattern of underlined dates', zh: '划线日期里一种一贯的规律' },
            { role: '定语从句·修饰pattern', en: 'that pointed to a crucial meeting at midnight.', zh: '（它）指向午夜一场至关重要的会面。' },
          ],
          collocations: [
            { en: 'a consistent pattern', zh: '一贯的规律' },
            { en: 'point to', zh: '指向；暗示' },
          ],
          grammarPoints: [
            {
              tag: '定语从句',
              target: 'that pointed to a crucial meeting at midnight',
              explanation: 'that 引导限制性定语从句，修饰先行词 pattern（规律），that 在从句中作主语。',
            },
            {
              tag: '过去分词作定语',
              target: 'underlined dates',
              explanation: 'underlined 是 underline 的过去分词，修饰 dates，表示被动含义“被划了线的日期”。',
            },
          ],
          grammarNote:
            'that pointed to... 是定语从句，修饰先行词 pattern；point to 表示「指向、暗示」。',
        },
        {
          id: 4,
          en: 'By reading each mysterious phrase in its full context, she decoded the address in an efficient ten-minute burst.',
          zh: '通过结合完整上下文解读每句神秘短语，她在高效的十分钟冲刺里破译出了地址。',
          targetWordsUsed: ['context', 'efficient'],
          core: {
            pattern: '主 + 谓 + 宾',
            slots: [
              { label: '主语', en: 'she', zh: '她' },
              { label: '谓语', en: 'decoded', zh: '破译出了' },
              { label: '宾语', en: 'the address', zh: '那个地址' },
            ],
          },
          chunks: [
            { role: '非谓语·动名词表方式', en: 'By reading each mysterious phrase in its full context,', zh: '通过在完整语境里读懂每句神秘短语，' },
            { role: '主语', en: 'she', zh: '她' },
            { role: '谓语', en: 'decoded', zh: '破译出了' },
            { role: '宾语', en: 'the address', zh: '那个地址' },
            { role: '介词短语·表方式', en: 'in an efficient ten-minute burst.', zh: '在一次高效的十分钟冲刺里。' },
          ],
          collocations: [
            { en: 'in its full context', zh: '在完整语境中' },
          ],
          grammarPoints: [
            {
              tag: '介词 + 动名词作方式状语',
              target: 'By reading each mysterious phrase...',
              explanation: 'By + V-ing 构成方式状语，表示“通过做某事”；介词 by 后动词需变为动名词 reading。',
            },
            {
              tag: '复合形容词作定语',
              target: 'ten-minute',
              explanation: '用连字符构成的“数词-单数名词”作前置定语修饰 burst，minute 不加复数 -s。',
            },
          ],
          grammarNote:
            'By + doing 作方式状语，表示「通过某种手段」；in context 为高频搭配「在语境中」。',
        },
        {
          id: 5,
          en: 'When the lights suddenly went out in Room 404, Lin had to adapt quickly to the darkness.',
          zh: '当 404 房间的灯光突然熄灭时，林侦探必须迅速适应黑暗。',
          targetWordsUsed: ['adapt'],
          core: {
            pattern: '主 + 谓 + 状语',
            slots: [
              { label: '主语', en: 'Lin', zh: '林侦探' },
              { label: '谓语', en: 'had to adapt', zh: '不得不适应' },
              { label: '宾语（介词to后）', en: 'to the darkness', zh: '适应黑暗' },
            ],
          },
          chunks: [
            { role: '状语从句·表时间', en: 'When the lights suddenly went out in Room 404,', zh: '当 404 房间的灯光突然熄灭时，' },
            { role: '主语', en: 'Lin', zh: '林侦探' },
            { role: '谓语', en: 'had to adapt quickly', zh: '必须迅速适应' },
            { role: '宾语·配adapt to', en: 'to the darkness.', zh: '适应这片黑暗。' },
          ],
          collocations: [
            { en: 'adapt to sth', zh: '适应某事物' },
            { en: 'go out', zh: '（灯光）熄灭' },
          ],
          grammarPoints: [
            {
              tag: '时间状语从句',
              target: 'When the lights suddenly went out...',
              explanation: 'When 引导时间状语从句，交代主句动作发生的时间背景，从句与主句同用一般过去时保持时态一致。',
            },
            {
              tag: '情态短语 + 不及物动词搭配',
              target: 'had to adapt quickly to',
              explanation: 'had to（过去不得不）后接动词原形 adapt；adapt 作“适应”时不及物，需加介词 to 再接宾语。',
            },
          ],
          grammarNote:
            'adapt to 表示「适应……」（注意区分 adopt 收养/采纳）；when 引导时间状语从句。',
        },
        {
          id: 6,
          en: 'A quiet click echoed behind the bookshelf, and Lin smiled—she was finally ready to resolve the five-year mystery.',
          zh: '书架后传来一声轻响，林侦探微笑了——她终于准备好彻底解开这桩尘封五年的谜案。',
          targetWordsUsed: ['resolve'],
          core: {
            pattern: '主 + 谓 / 主 + 系 + 表',
            slots: [
              { label: '主语', en: 'she', zh: '她' },
              { label: '系动词', en: 'was', zh: '是/处于' },
              { label: '表语', en: 'ready to resolve the mystery', zh: '准备好解开谜案' },
            ],
          },
          chunks: [
            { role: '主语', en: 'A quiet click', zh: '一声轻响' },
            { role: '谓语', en: 'echoed', zh: '回荡起来' },
            { role: '介词短语·表地点', en: 'behind the bookshelf,', zh: '在书架后面，' },
            { role: '并列分句', en: 'and Lin smiled—', zh: '林侦探微笑了——' },
            { role: '主语', en: 'she', zh: '她' },
            { role: '系动词', en: 'was finally', zh: '终于处于' },
            { role: '表语', en: 'ready', zh: '准备好的状态' },
            { role: '非谓语·不定式补足', en: 'to resolve the five-year mystery.', zh: '去解开这桩五年的谜案。' },
          ],
          collocations: [
            { en: 'be ready to do', zh: '准备好做某事' },
            { en: 'resolve a mystery', zh: '解开谜团' },
          ],
          grammarPoints: [
            {
              tag: '并列句与破折号解释',
              target: 'echoed..., and Lin smiled—she was...',
              explanation: 'and 连接两个并列主句；破折号引出具体解释，说明林侦探微笑的原因。',
            },
            {
              tag: '形容词 + 不定式结构',
              target: 'ready to resolve',
              explanation: 'be ready to do sth 中，不定式 to resolve 补充说明形容词 ready 的具体指向（准备好去解开）。',
            },
          ],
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
        type: 'syntax',
        targetWord: 'anticipate',
        question: 'We did not anticipate ____ so many visitors on a rainy Monday morning.',
        options: ['seeing', 'to see', 'saw', 'seen'],
        answerIndex: 0,
        explanationZh: '【非谓语·动名词作宾语】anticipate 后固定接动名词（doing）作宾语，构成 anticipate doing sth（预料做某事），不能接不定式 to see。',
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
