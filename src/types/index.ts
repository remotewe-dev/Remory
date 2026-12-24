export type AppPage =
  | 'dashboard'
  | 'study'
  | 'phrases'
  | 'speaking'
  | 'spelling'
  | 'context'
  | 'wordbooks'
  | 'settings';

export type FsrsState = 0 | 1 | 2 | 3; // 0: New, 1: Learning, 2: Review, 3: Relearning
export type FsrsRating = 1 | 2 | 3 | 4; // 1: Again, 2: Hard, 3: Good, 4: Easy

export interface FsrsCard {
  due: number; // Unix timestamp in ms
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: FsrsState;
  lastReview?: number;
}

export type WordbookCategory = 'daily' | 'exam' | 'custom' | 'ai';
export type CefrLevel = 'A2' | 'B1' | 'B2' | 'C1';

export interface WordMeaning {
  pos: string;
  zh: string;
  en?: string;
}

export interface WordExample {
  en: string;
  zh: string;
}

export interface Wordbook {
  id: string;
  name: string;
  subtitle: string;
  category: WordbookCategory;
  cefrLevel: CefrLevel;
  totalWords: number;
  isBuiltin: boolean;
  sourceFile?: string;
  createdAt: number;
}

export type MnemonicStyle = 'root' | 'scene' | 'contrast' | 'phonetic';

export interface WordItem {
  id: string;
  wordbookId: string;
  wordKey: string;
  word: string;
  phoneticUs?: string;
  phoneticUk?: string;
  meanings: WordMeaning[];
  examples: WordExample[];
  collocations?: string[];
  mnemonic?: string;
  mnemonicStyle?: MnemonicStyle;
  frequencyRank?: number;
}

export interface RawWordSeedItem {
  word: string;
  phoneticUs?: string;
  phoneticUk?: string;
  meanings: WordMeaning[];
  examples: WordExample[];
  collocations?: string[];
  mnemonic?: string;
}

export interface WordbookManifestEntry {
  id: string;
  name: string;
  subtitle: string;
  category: WordbookCategory;
  cefrLevel: CefrLevel;
  wordCount: number;
  file: string;
}

export interface UserWordProgress {
  wordKey: string;
  fsrsCard: FsrsCard;
  weakScore: number;
  isLeech: boolean;
  lastReviewedAt?: number;
  firstLearnedDate?: string;
}

export interface DailyLog {
  date: string; // YYYY-MM-DD
  newLearnedWords: string[];
  reviewedWords: string[];
  weakWords: string[];
  completedContextStudio: boolean;
  studySeconds: number;
  quizTotal: number;
  quizCorrect: number;
}

export interface AudioCacheItem {
  key: string;
  blob: Blob;
  updatedAt: number;
}

export type StoryGenre =
  | 'mystery'
  | 'scifi'
  | 'workplace'
  | 'tech'
  | 'humor'
  | 'cinema';

export interface StorySentenceChunk {
  en: string;
  zh: string;
  /** Concise Chinese syntactic role, e.g. "主语", "谓语", "宾语", "系动词", "表语", "定语·修饰plan", "状语·表目的" */
  role?: string;
}

export interface SentenceCoreSlot {
  /** Core slot label, e.g. "主语", "谓语", "宾语", "系动词", "表语", "间接宾语", "直接宾语", "补语" */
  label: string;
  en: string;
  zh?: string;
}

export interface SentenceCoreStructure {
  /** Pattern summary, e.g. "主 + 谓 + 宾", "主 + 系 + 表", "主 + 谓" */
  pattern?: string;
  slots: SentenceCoreSlot[];
}

export interface SentenceGrammarPoint {
  /** Concise grammar category name, e.g. "非谓语·不定式作定语", "定语从句", "被动语态", "虚拟语气", "倒装句", "完成时" */
  tag: string;
  /** Exact English words/phrase from the sentence that trigger this grammar point */
  target: string;
  /** Clear Chinese explanation combining accurate grammar logic with plain-language comprehension */
  explanation: string;
}

export interface StorySentence {
  id: number;
  en: string;
  zh: string;
  targetWordsUsed: string[];
  grammarNote: string;
  /** One-glance SVO / SVC sentence skeleton */
  core?: SentenceCoreStructure;
  /** Beginner-friendly chunk-by-chunk reading breakdown with optional syntactic role labels */
  chunks?: StorySentenceChunk[];
  /** Reusable collocations highlighted from this sentence */
  collocations?: StorySentenceChunk[];
  /** Comprehensive structured grammar explanations for any grammar phenomena appearing in this sentence */
  grammarPoints?: SentenceGrammarPoint[];
  /** Legacy/fallback single plain-Chinese tip */
  beginnerTip?: string;
}

export interface ClozeBlank {
  id: number;
  sentenceId: number;
  answer: string;
  baseWord: string;
  posHint: string;
  zhHint: string;
}

export interface StoryData {
  title: string;
  titleZh: string;
  genre: StoryGenre;
  cefrLevel: CefrLevel;
  sentences: StorySentence[];
  blanks: ClozeBlank[];
}

export interface GrammarDrillItem {
  id: number;
  type: 'word_form' | 'collocation' | 'tense' | 'synonym' | 'syntax';
  targetWord: string;
  question: string;
  options: string[];
  answerIndex: number;
  explanationZh: string;
}

export interface WritingPromptItem {
  id: number;
  mode: 'free_sentence' | 'zh_to_en' | 'en_to_zh';
  targetWords: string[];
  /** English source sentence for en_to_zh tasks */
  sourceEn?: string;
  promptZh: string;
  grammarFocus: string;
  referenceAnswer: string;
}

export interface WritingFeedbackError {
  original: string;
  correction: string;
  reasonZh: string;
}

export interface WritingFeedback {
  score: number;
  isCorrect: boolean;
  errors: WritingFeedbackError[];
  nativeUpgrade: string;
  commentZh: string;
}

export interface PracticeSession {
  id: string;
  date: string;
  targetWords: string[];
  weakWords: string[];
  genre: StoryGenre;
  cefrLevel: CefrLevel;
  isDemo?: boolean;
  storyData: StoryData;
  grammarDrills: GrammarDrillItem[];
  writingPrompts: WritingPromptItem[];
  clozeCompleted?: boolean;
  clozeScore?: number;
  grammarAnswers?: Record<number, number>;
  writingSubmissions?: Record<
    number,
    {
      userText: string;
      feedback?: WritingFeedback;
    }
  >;
  createdAt: number;
}

export type PhraseTrack = 'daily' | 'exam';

export interface PhraseItem {
  id: string;
  phrase: string;
  /** Structural pattern highlight, e.g. "look forward to + n./doing" */
  pattern: string;
  zh: string;
  usageTip?: string;
  examples: WordExample[];
  cefrLevel: CefrLevel;
}

export interface PhraseUnit {
  id: string;
  track: PhraseTrack;
  unitNumber: number;
  title: string;
  subtitle: string;
  cefrLevel: CefrLevel;
  items: PhraseItem[];
  isBuiltin: boolean;
  createdAt: number;
}

export interface UserPhraseProgress {
  phraseId: string;
  unitId: string;
  track: PhraseTrack;
  fsrsCard: FsrsCard;
  weakScore: number;
  isLeech: boolean;
  lastReviewedAt?: number;
  firstLearnedDate?: string;
}

export type FoundationStage =
  | '起步小词'
  | '时间与动作'
  | '日常交流'
  | '进阶长句'
  | '听懂与地道输出'
  | 'AI 专属补课';

export interface FoundationExample {
  en: string;
  zh: string;
  highlight?: string;
}

export interface FoundationFormulaBlock {
  title: string;
  formula: string;
  plainExplain: string;
  compareWrong?: string;
  compareRight?: string;
  examples: FoundationExample[];
}

export interface FoundationExercise {
  id: string;
  kind: 'word_order' | 'choice' | 'spot_fix';
  promptZh: string;
  questionEn?: string;
  options?: string[];
  answerIndex?: number;
  wordBank?: string[];
  correctOrder?: string[];
  explanationZh: string;
}

export interface FoundationLesson {
  id: string;
  unitNumber: number;
  stage: FoundationStage;
  cefrLevel: CefrLevel;
  title: string;
  subtitle: string;
  summaryGoal: string;
  formulas: FoundationFormulaBlock[];
  exercises: FoundationExercise[];
  speakingPromptHints: string[];
  isCustom?: boolean;
  createdAt?: number;
}

export interface FoundationLessonProgress {
  lessonId: string;
  completedAt: number;
  bestScore: number;
  totalExercises: number;
  completedDate?: string;
}

export type SpeakingScenarioId =
  | 'cafe'
  | 'interview'
  | 'travel'
  | 'workplace'
  | 'daily_help'
  | 'ielts'
  | 'custom';

export type SpeakingSourceKind = 'today_words' | 'phrase_unit' | 'free';

export interface SpeakingTurnFeedback {
  score: number;
  corrected?: string;
  nativeUpgrade: string;
  commentZh: string;
  matchedTargets: string[];
}

export interface SpeakingHintOption {
  zhIdea: string;
  enSuggestion: string;
  targetUsed?: string;
}

export interface SpeakingMessage {
  id: string;
  role: 'assistant' | 'user';
  textEn: string;
  textZh?: string;
  feedback?: SpeakingTurnFeedback;
  hints?: SpeakingHintOption[];
  createdAt: number;
}

export interface SpeakingSession {
  id: string;
  date: string;
  scenarioId: SpeakingScenarioId;
  scenarioTitle: string;
  cefrLevel: CefrLevel;
  sourceKind: SpeakingSourceKind;
  targetExpressions: string[];
  usedExpressions: string[];
  messages: SpeakingMessage[];
  isDemo?: boolean;
  createdAt: number;
}

export type StudyMode = 'scientific' | 'fast';
export type NewWordOrder = 'random' | 'sequential';
export type StudyMixMode = 'mixed' | 'new_first' | 'review_first';
export type ReviewCapMode = 'ratio' | 'custom';
export type Accent = 'us' | 'uk';
export type ThemeMode = 'light' | 'dark' | 'system';
export type AiProviderId =
  | 'builtin_free'
  | 'deepseek'
  | 'qwen'
  | 'gemini'
  | 'siliconflow'
  | 'openrouter'
  | 'openai'
  | 'custom';

export interface AiConfig {
  providerId: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  useProxy: boolean;
  temperature: number;
}

export interface CloudTtsConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  voice: string;
}

export interface CloudSyncConfig {
  enabled: boolean;
  passphrase: string;
  autoSync: boolean;
  /** Optional override (empty uses same-origin /api/sync on Web or https://remory.dpdns.org/api/sync on APK) */
  endpointUrl: string;
  deviceId: string;
  lastSyncedAt?: number;
  lastRevision?: number;
}

export interface AppSettings {
  activeWordbookId: string;
  dailyNewWords: number;
  dailyReviewCap: number;
  reviewCapMode: ReviewCapMode;
  reviewToNewRatio: number;
  reviewOnlyMode: boolean;
  newWordOrder: NewWordOrder;
  studyMixMode: StudyMixMode;
  studyMode: StudyMode;
  blindListenFirst: boolean;
  autoPlayPronunciation: boolean;
  accent: Accent;
  speechRate: number;
  theme: ThemeMode;
  reminderTime: string;
  browserNotifications: boolean;
  settingsUpdatedAt?: number;
  ai: AiConfig;
  cloudTts: CloudTtsConfig;
  cloudSync: CloudSyncConfig;
}
