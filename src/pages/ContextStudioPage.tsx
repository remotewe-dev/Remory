import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  Briefcase,
  Check,
  CheckCircle2,
  Coffee,
  Eye,
  EyeOff,
  Feather,
  FileText,
  Film,
  History,
  KeyRound,
  Languages,
  Lightbulb,
  Loader2,
  Newspaper,
  Orbit,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Send,
  Settings,
  Shuffle,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { generateContextSession, gradeUserWriting, isAiConfigured } from '../ai/client';
import { createDemoPracticeSession } from '../ai/demoSession';
import { getGenreMeta, STORY_GENRES } from '../ai/presets';
import { ClickableText } from '../components/WordLookup';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import {
  getTodayWordsForContext,
  markTodayContextCompleted,
  recordWeaknessFromDrills,
} from '../db/studyActions';
import { playSentenceAudio, stopAllAudio } from '../engine/audio';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type {
  CefrLevel,
  ClozeBlank,
  PracticeSession,
  StoryGenre,
  StorySentence,
  WordItem,
  WritingFeedback,
  WritingPromptItem,
} from '../types';

type StudioTab = 'story' | 'grammar' | 'writing';
type StoryViewMode = 'cloze' | 'reading';
type ClozeInputMode = 'chips' | 'typing';

const DRILL_TYPE_LABEL: Record<string, string> = {
  word_form: '词性变形',
  collocation: '固定搭配',
  tense: '时态语态',
  synonym: '近义辨析',
};

const GENRE_ICONS: Record<StoryGenre, typeof KeyRound> = {
  mystery: KeyRound,
  scifi: Orbit,
  workplace: Briefcase,
  tech: Newspaper,
  humor: Coffee,
  cinema: Film,
};

const CEFR_OPTIONS: Array<{ level: CefrLevel; hint: string }> = [
  { level: 'A2', hint: '基础' },
  { level: 'B1', hint: '四级' },
  { level: 'B2', hint: '六级/雅思' },
  { level: 'C1', hint: '托福/外刊' },
];

function chunkWords<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function splitSentenceForBlanks(
  sentence: StorySentence,
  blanks: ClozeBlank[]
): Array<{ type: 'text'; text: string } | { type: 'blank'; blank: ClozeBlank }> {
  const sentenceBlanks = blanks.filter((b) => b.sentenceId === sentence.id);
  if (sentenceBlanks.length === 0) {
    return [{ type: 'text', text: sentence.en }];
  }

  type FoundSpan = { start: number; end: number; blank: ClozeBlank };
  const spans: FoundSpan[] = [];
  const lower = sentence.en.toLowerCase();

  for (const blank of sentenceBlanks) {
    const needle = blank.answer.trim().toLowerCase();
    if (!needle) continue;
    let searchFrom = 0;
    let matchedIdx = -1;
    while (searchFrom < lower.length) {
      const idx = lower.indexOf(needle, searchFrom);
      if (idx === -1) break;
      const before = idx > 0 ? lower[idx - 1] : ' ';
      const after = idx + needle.length < lower.length ? lower[idx + needle.length] : ' ';
      const overlaps = spans.some((s) => !(idx + needle.length <= s.start || idx >= s.end));
      if (!overlaps && !/[a-z]/.test(before) && !/[a-z]/.test(after)) {
        matchedIdx = idx;
        break;
      }
      searchFrom = idx + 1;
    }
    if (matchedIdx !== -1) {
      spans.push({ start: matchedIdx, end: matchedIdx + needle.length, blank });
    }
  }

  if (spans.length === 0) {
    return [{ type: 'text', text: sentence.en }];
  }

  spans.sort((a, b) => a.start - b.start);
  const parts: Array<{ type: 'text'; text: string } | { type: 'blank'; blank: ClozeBlank }> = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      parts.push({ type: 'text', text: sentence.en.slice(cursor, span.start) });
    }
    parts.push({ type: 'blank', blank: span.blank });
    cursor = span.end;
  }
  if (cursor < sentence.en.length) {
    parts.push({ type: 'text', text: sentence.en.slice(cursor) });
  }
  return parts;
}

export function ContextStudioPage() {
  const { settings } = useSettingsStore();
  const { navigate, showToast } = useAppStore();

  const [todayWords, setTodayWords] = useState<WordItem[]>([]);
  const [fallbackWords, setFallbackWords] = useState<WordItem[]>([]);
  const [weakWordKeys, setWeakWordKeys] = useState<string[]>([]);
  const [selectedBatchIdx, setSelectedBatchIdx] = useState(0);
  const [selectedGenre, setSelectedGenre] = useState<StoryGenre>('mystery');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>('B1');

  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [activeSession, setActiveSession] = useState<PracticeSession | null>(null);
  const [generating, setGenerating] = useState(false);

  // Workspace UI state (default to immersive reading first; cloze is spoiler-free challenge)
  const [tab, setTab] = useState<StudioTab>('story');
  const [storyMode, setStoryMode] = useState<StoryViewMode>('reading');
  const [clozeInputMode, setClozeInputMode] = useState<ClozeInputMode>('chips');
  const [showClozeHints, setShowClozeHints] = useState(false);
  const [clozeAnswers, setClozeAnswers] = useState<Record<number, string>>({});
  const [activeBlankId, setActiveBlankId] = useState<number | null>(null);
  const [clozeChecked, setClozeChecked] = useState(false);

  // Reading aids (hide Chinese by default for pure English immersion; click per sentence or toggle all)
  const [showTranslation, setShowTranslation] = useState(false);
  const [revealedZhIds, setRevealedZhIds] = useState<Set<number>>(new Set());
  const [expandedGrammarIds, setExpandedGrammarIds] = useState<Set<number>>(new Set());
  const [playingSentenceId, setPlayingSentenceId] = useState<number | null>(null);
  const [isAutoReadingStory, setIsAutoReadingStory] = useState(false);

  // Writing state
  const [writingDrafts, setWritingDrafts] = useState<Record<number, string>>({});
  const [gradingPromptId, setGradingPromptId] = useState<number | null>(null);
  const [revealedRefIds, setRevealedRefIds] = useState<Set<number>>(new Set());
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const storyAudioTokenRef = useRef(0);

  // Load today's words & saved sessions
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      await ensureWordbookLoaded(settings.activeWordbookId);
      const book = await db.wordbooks.get(settings.activeWordbookId);
      const { todayWords: tWords, weakWordKeys: wKeys } = await getTodayWordsForContext(
        settings.activeWordbookId
      );
      const bookSample = await db.words
        .where('wordbookId')
        .equals(settings.activeWordbookId)
        .limit(12)
        .toArray();
      const saved = await db.practiceSessions.orderBy('createdAt').reverse().limit(12).toArray();

      if (!mounted) return;
      setTodayWords(tWords);
      setFallbackWords(bookSample);
      setWeakWordKeys(wKeys);
      if (book?.cefrLevel) setCefrLevel(book.cefrLevel);
      setSessions(saved);
      if (saved.length > 0) {
        setActiveSession(saved[0]);
      }
    };
    void init();
    return () => {
      mounted = false;
      storyAudioTokenRef.current += 1;
      stopAllAudio();
    };
  }, [settings.activeWordbookId]);

  // Reset per-session local draft state whenever activeSession switches
  useEffect(() => {
    storyAudioTokenRef.current += 1;
    stopAllAudio();
    setIsAutoReadingStory(false);
    setPlayingSentenceId(null);
    setExpandedGrammarIds(new Set());
    setRevealedZhIds(new Set());
    setRevealedRefIds(new Set());
    setShowClozeHints(false);

    if (!activeSession) return;
    setClozeAnswers({});
    setClozeChecked(Boolean(activeSession.clozeCompleted));
    setStoryMode('reading');
    setActiveBlankId(activeSession.storyData.blanks[0]?.id ?? null);

    const drafts: Record<number, string> = {};
    if (activeSession.writingSubmissions) {
      for (const [k, v] of Object.entries(activeSession.writingSubmissions)) {
        drafts[Number(k)] = v.userText;
      }
    }
    setWritingDrafts(drafts);
  }, [activeSession?.id]);

  const effectiveSourceWords = todayWords.length > 0 ? todayWords : fallbackWords;
  const wordBatches = useMemo(
    () => chunkWords(effectiveSourceWords, 10),
    [effectiveSourceWords]
  );
  const activeBatchWords = wordBatches[selectedBatchIdx] ?? wordBatches[0] ?? [];

  const shuffledWordBank = useMemo(() => {
    if (!activeSession) return [];
    const answers = activeSession.storyData.blanks.map((b) => ({
      blankId: b.id,
      word: b.answer,
      baseWord: b.baseWord,
      posHint: b.posHint,
    }));
    // Deterministic stable shuffle by word length + char code so it doesn't jump while typing
    return [...answers].sort((a, b) => a.word.localeCompare(b.word));
  }, [activeSession]);

  const handleRollBlindBox = () => {
    const others = STORY_GENRES.filter((g) => g.id !== selectedGenre);
    const picked = others[Math.floor(Math.random() * others.length)] ?? STORY_GENRES[0];
    setSelectedGenre(picked.id);
    showToast(`已随机切换风格：${picked.label}`, 'info');
  };

  const handleLoadDemo = async () => {
    const demo = createDemoPracticeSession();
    await db.practiceSessions.put(demo);
    setSessions((prev) => [demo, ...prev.filter((s) => s.id !== demo.id)].slice(0, 12));
    setActiveSession(demo);
    setTab('story');
    showToast('已加载内置 Demo 语境短文与语法练习，无需 API Key 即可体验！', 'success');
  };

  const handleGenerateSession = async () => {
    if (!isAiConfigured(settings.ai)) {
      showToast('请先在「设置」中启用内置免费 AI 或配置 API Key，也可先点击「内置示例」', 'error');
      return;
    }
    if (activeBatchWords.length === 0) {
      showToast('暂无可用单词，请先到词库或背词页加载词单', 'error');
      return;
    }

    setGenerating(true);
    try {
      const session = await generateContextSession({
        config: settings.ai,
        words: activeBatchWords,
        weakWordKeys,
        genre: selectedGenre,
        cefrLevel,
      });
      await db.practiceSessions.put(session);
      setSessions((prev) => [session, ...prev].slice(0, 12));
      setActiveSession(session);
      setTab('story');
      showToast('AI 语境短文、语法微测与造句题已生成完毕！', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成失败，请检查模型配置', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const updateActiveSession = async (patch: Partial<PracticeSession>) => {
    if (!activeSession) return;
    const updated: PracticeSession = { ...activeSession, ...patch };
    setActiveSession(updated);
    setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    await db.practiceSessions.put(updated);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await db.practiceSessions.delete(sessionId);
    const remaining = sessions.filter((s) => s.id !== sessionId);
    setSessions(remaining);
    if (activeSession?.id === sessionId) {
      setActiveSession(remaining[0] ?? null);
    }
    showToast('已删除该条历史档案', 'info');
  };

  const handleClearAllSessions = async () => {
    if (!confirmClearHistory) {
      setConfirmClearHistory(true);
      globalThis.setTimeout(() => setConfirmClearHistory(false), 3500);
      return;
    }
    await db.practiceSessions.clear();
    setSessions([]);
    setActiveSession(null);
    setConfirmClearHistory(false);
    showToast('已清空全部历史档案', 'info');
  };

  const handleResetDrillAnswer = async (drillId?: number) => {
    if (!activeSession) return;
    if (drillId === undefined) {
      await updateActiveSession({ grammarAnswers: {} });
      showToast('已重置本组语法微测', 'info');
      return;
    }
    const next = { ...(activeSession.grammarAnswers ?? {}) };
    delete next[drillId];
    await updateActiveSession({ grammarAnswers: next });
  };

  // Cloze handlers
  const handlePickChip = (wordText: string) => {
    if (!activeSession || clozeChecked) return;
    const blanks = activeSession.storyData.blanks;
    let targetId = activeBlankId;
    if (targetId === null || (clozeAnswers[targetId] && clozeAnswers[targetId].trim() !== '')) {
      const firstEmpty = blanks.find((b) => !clozeAnswers[b.id]?.trim());
      targetId = firstEmpty?.id ?? targetId ?? blanks[0]?.id ?? null;
    }
    if (targetId === null) return;

    const nextAnswers = { ...clozeAnswers, [targetId]: wordText };
    setClozeAnswers(nextAnswers);

    const nextEmpty = blanks.find((b) => !nextAnswers[b.id]?.trim());
    setActiveBlankId(nextEmpty?.id ?? null);
  };

  const handleSubmitCloze = async () => {
    if (!activeSession) return;
    const blanks = activeSession.storyData.blanks;
    let correct = 0;
    const wrongBaseWords: string[] = [];

    for (const b of blanks) {
      const userVal = (clozeAnswers[b.id] ?? '').trim().toLowerCase();
      if (userVal === b.answer.trim().toLowerCase()) {
        correct += 1;
      } else {
        wrongBaseWords.push(b.baseWord);
      }
    }

    const score = blanks.length > 0 ? Math.round((correct / blanks.length) * 100) : 100;
    setClozeChecked(true);
    await updateActiveSession({ clozeCompleted: true, clozeScore: score });
    await markTodayContextCompleted({
      quizCorrect: correct,
      quizTotal: blanks.length,
      studySeconds: 90,
    });
    if (wrongBaseWords.length > 0) {
      await recordWeaknessFromDrills(wrongBaseWords);
    }
    showToast(`完形填空得分 ${score} 分（${correct}/${blanks.length}）`, 'success');
  };

  // Story full-passage sequential TTS playback
  const handleToggleReadStory = async () => {
    if (!activeSession) return;
    if (isAutoReadingStory) {
      storyAudioTokenRef.current += 1;
      stopAllAudio();
      setIsAutoReadingStory(false);
      setPlayingSentenceId(null);
      return;
    }

    const token = ++storyAudioTokenRef.current;
    setIsAutoReadingStory(true);
    for (const s of activeSession.storyData.sentences) {
      if (storyAudioTokenRef.current !== token) break;
      setPlayingSentenceId(s.id);
      await playSentenceAudio({
        text: s.en,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });
    }
    if (storyAudioTokenRef.current === token) {
      setIsAutoReadingStory(false);
      setPlayingSentenceId(null);
    }
  };

  const handleReadSingleSentence = async (sentence: StorySentence) => {
    storyAudioTokenRef.current += 1;
    setIsAutoReadingStory(false);
    setPlayingSentenceId(sentence.id);
    await playSentenceAudio({
      text: sentence.en,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });
    setPlayingSentenceId(null);
  };

  // Grammar drill handler
  const handleAnswerDrill = async (drillId: number, optionIdx: number) => {
    if (!activeSession) return;
    const prevAnswers = activeSession.grammarAnswers ?? {};
    if (prevAnswers[drillId] !== undefined) return;

    const drill = activeSession.grammarDrills.find((d) => d.id === drillId);
    const nextAnswers = { ...prevAnswers, [drillId]: optionIdx };
    await updateActiveSession({ grammarAnswers: nextAnswers });

    if (drill) {
      const isRight = optionIdx === drill.answerIndex;
      await markTodayContextCompleted({
        quizCorrect: isRight ? 1 : 0,
        quizTotal: 1,
        studySeconds: 20,
      });
      if (!isRight && drill.targetWord) {
        await recordWeaknessFromDrills([drill.targetWord]);
      }
    }
  };

  // Writing grade handler
  const handleGradeWriting = async (prompt: WritingPromptItem) => {
    if (!activeSession) return;
    const userText = (writingDrafts[prompt.id] ?? '').trim();
    if (!userText) {
      showToast(
        prompt.mode === 'en_to_zh' ? '请先输入你的中文译文再提交批改' : '请先输入你的英文句子再提交批改',
        'error'
      );
      return;
    }

    setGradingPromptId(prompt.id);
    try {
      let feedback: WritingFeedback;
      if (isAiConfigured(settings.ai)) {
        feedback = await gradeUserWriting({
          config: settings.ai,
          prompt,
          userText,
        });
      } else if (prompt.mode === 'en_to_zh') {
        const hasChinese = /[\u4e00-\u9fa5]{4,}/.test(userText);
        feedback = {
          score: hasChinese ? 85 : 60,
          isCorrect: hasChinese,
          errors: [],
          nativeUpgrade: prompt.referenceAnswer,
          commentZh: hasChinese
            ? '已收到你的中文译文（当前为离线 Demo 模式），请对照下方参考译文核对目标词义与句式；配置大模型 Key 后可获得逐句精批。'
            : '请尝试用完整的中文句子进行翻译。',
        };
      } else {
        const lower = userText.toLowerCase();
        const missing = prompt.targetWords.filter(
          (w) => !lower.includes(w.toLowerCase().slice(0, Math.max(4, w.length - 1)))
        );
        const usedAll = missing.length === 0;
        feedback = {
          score: usedAll ? 88 : 70,
          isCorrect: usedAll,
          errors: usedAll
            ? []
            : [
                {
                  original: userText,
                  correction: `建议包含目标词：${missing.join(', ')}`,
                  reasonZh: '当前为 Demo 离线校验模式；配置大模型 API Key 后可获得逐词深度语法批改。',
                },
              ],
          nativeUpgrade: prompt.referenceAnswer,
          commentZh: usedAll
            ? '太棒了，你成功用上了全部目标词！对照下方的参考地道表达看看语序与搭配是否可以更自然。'
            : `句子不错，但还漏掉了目标词（${missing.join(', ')}）。配好 API Key 后可获得更精细的逐词批改！`,
        };
      }

      const nextSubmissions = {
        ...(activeSession.writingSubmissions ?? {}),
        [prompt.id]: { userText, feedback },
      };
      await updateActiveSession({ writingSubmissions: nextSubmissions });
      await markTodayContextCompleted({ studySeconds: 60 });
      showToast(`批改完成 · 得分 ${feedback.score} 分`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 批改失败', 'error');
    } finally {
      setGradingPromptId(null);
    }
  };

  const renderHighlightedSentence = (sentence: StorySentence) => {
    const targets = new Set(
      [
        ...sentence.targetWordsUsed,
        ...(activeSession?.targetWords ?? []),
        ...(activeSession?.storyData.blanks
          .filter((b) => b.sentenceId === sentence.id)
          .map((b) => b.answer) ?? []),
      ].map((w) => w.toLowerCase())
    );

    return (
      <ClickableText
        text={sentence.en}
        contextSentence={sentence.en}
        highlightWords={targets}
      />
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Header & Generator Control Card */}
      <div className="surface-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
              <Feather className="h-5 w-5 text-neutral-600 dark:text-neutral-300" strokeWidth={1.75} />
              语境短文
            </h1>
            <p className="mt-0.5 text-xs text-neutral-400">
              将当天单词编成短文挖空、双语精读、语法微测与造句练习
            </p>
          </div>
          {!isAiConfigured(settings.ai) && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleLoadDemo()}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5 text-neutral-500" strokeWidth={1.75} />
                离线示例
              </button>
              <button
                type="button"
                onClick={() => navigate('settings')}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <Settings className="h-3.5 w-3.5 text-neutral-500" strokeWidth={1.75} />
                配置模型
              </button>
            </div>
          )}
        </div>

        {/* Today's Words Preview + Smart Batching */}
        <div className="surface-subtle mt-4 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-neutral-600 dark:text-neutral-300">
              {todayWords.length > 0
                ? `今日词汇（共 ${todayWords.length} 词 · 每 10 词一组）`
                : '今日尚未背词 · 已预选当前词书前 10 词'}
            </span>
            {wordBatches.length > 1 && (
              <div className="flex items-center gap-1">
                {wordBatches.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedBatchIdx(idx)}
                    className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition ${
                      selectedBatchIdx === idx
                        ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                        : 'bg-white text-neutral-500 hover:text-neutral-900 dark:bg-neutral-800 dark:text-neutral-300'
                    }`}
                  >
                    第 {idx + 1} 组{idx === 0 ? ' · 优先薄弱词' : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {activeBatchWords.map((w) => {
              const isWeak = weakWordKeys.includes(w.wordKey);
              return (
                <span
                  key={w.id}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-xs font-medium ${
                    isWeak
                      ? 'border-rose-200/80 bg-rose-50/60 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
                      : 'border-neutral-200/80 bg-white text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200'
                  }`}
                >
                  {isWeak && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />}
                  {w.word}
                </span>
              );
            })}
          </div>
        </div>

        {/* Minimalist Genre & Difficulty Selector */}
        <div className="mt-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold tracking-wide text-slate-700 dark:text-slate-200">
                短文题材风格
              </span>
              <button
                type="button"
                onClick={handleRollBlindBox}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-white"
              >
                <Shuffle className="h-3 w-3" />
                随机切换
              </button>
            </div>

            {/* Apple Segmented CEFR Difficulty Switcher */}
            <div className="apple-segment">
              {CEFR_OPTIONS.map((opt) => {
                const isSelected = cefrLevel === opt.level;
                return (
                  <button
                    key={opt.level}
                    type="button"
                    onClick={() => setCefrLevel(opt.level)}
                    title={`难度 ${opt.level}（${opt.hint}）`}
                    className={
                      isSelected ? 'apple-segment-item-active' : 'apple-segment-item'
                    }
                  >
                    {opt.level}
                    <span className="ml-1 hidden font-normal opacity-70 sm:inline">
                      {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {STORY_GENRES.map((g) => {
              const Icon = GENRE_ICONS[g.id];
              const isSelected = selectedGenre === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGenre(g.id)}
                  className={`group relative flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 active:scale-[0.985] ${
                    isSelected
                      ? 'border-[#0071E3] bg-[#0071E3]/[0.06] text-[#1D1D1F] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15 dark:text-white'
                      : 'border-black/[0.06] bg-[#F5F5F7]/70 text-[#1D1D1F] hover:border-black/[0.12] hover:bg-white dark:border-white/[0.08] dark:bg-[#2C2C2E]/60 dark:text-[#F5F5F7] dark:hover:border-white/[0.15]'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition ${
                      isSelected
                        ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                        : 'bg-white text-[#6E6E73] shadow-sm dark:bg-[#3A3A3C] dark:text-[#98989D]'
                    }`}
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[13.5px] font-semibold tracking-tight">{g.label}</span>
                      {isSelected && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-[#0071E3] dark:text-[#0A84FF]"
                          strokeWidth={2.5}
                        />
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-[#86868B]">
                      {g.tagline}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateSession()}
            className="btn-primary w-full py-3 text-sm sm:text-base"
          >
            {generating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在生成「{getGenreMeta(selectedGenre).label}」短文、语法微测与造句练习…
              </>
            ) : (
              <>
                <Feather className="h-4 w-4" strokeWidth={1.75} />
                用这 {activeBatchWords.length} 个单词生成短文与语法练习
              </>
            )}
          </button>
        </div>
      </div>

      {/* Saved History Strip with Single Delete & Clear All */}
      {sessions.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#86868B]">
            <History className="h-3.5 w-3.5" />
            历史档案：
          </span>
          {sessions.map((s) => {
            const gMeta = getGenreMeta(s.genre);
            const GenreIcon = GENRE_ICONS[s.genre] ?? KeyRound;
            const active = activeSession?.id === s.id;
            const shortTitle = s.storyData.titleZh
              .replace(/\s*[（(][^）)]*[）)]\s*/g, '')
              .trim()
              .slice(0, 12)
              .replace(/[（(]$/, '');
            return (
              <div
                key={s.id}
                className={`inline-flex shrink-0 items-center rounded-full pl-3 pr-1.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                    : 'bg-white text-[#6E6E73] shadow-card hover:text-[#1D1D1F] dark:bg-[#1C1C1E] dark:text-[#98989D] dark:hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveSession(s)}
                  className="inline-flex items-center gap-1.5 py-0.5"
                >
                  <GenreIcon className="h-3 w-3 opacity-80" strokeWidth={1.75} />
                  <span>
                    {gMeta.label} · {shortTitle} · {s.date.slice(5)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteSession(s.id);
                  }}
                  title="删除此条记录"
                  className={`ml-1.5 flex h-5 w-5 items-center justify-center rounded-full transition ${
                    active
                      ? 'text-white/75 hover:bg-white/20 hover:text-white'
                      : 'text-[#86868B] hover:bg-black/[0.08] hover:text-[#FF3B30] dark:hover:bg-white/[0.12] dark:hover:text-[#FF453A]'
                  }`}
                >
                  <X className="h-3 w-3" strokeWidth={2.2} />
                </button>
              </div>
            );
          })}

          {sessions.length >= 2 && (
            <button
              type="button"
              onClick={() => void handleClearAllSessions()}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                confirmClearHistory
                  ? 'bg-[#FF3B30] text-white dark:bg-[#FF453A]'
                  : 'text-[#86868B] hover:bg-black/[0.05] hover:text-[#FF3B30] dark:hover:bg-white/[0.08]'
              }`}
            >
              <Trash2 className="h-3 w-3" />
              {confirmClearHistory ? '确认清空全部？' : '清空'}
            </button>
          )}
        </div>
      )}

      {/* Active Practice Workspace */}
      {activeSession ? (
        <div className="space-y-4">
          {/* Apple Segmented 3-Step Tabs */}
          <div className="apple-segment grid w-full grid-cols-3">
            <button
              type="button"
              onClick={() => setTab('story')}
              className={`flex items-center justify-center gap-1.5 py-2 sm:text-[13px] ${
                tab === 'story' ? 'apple-segment-item-active' : 'apple-segment-item'
              }`}
            >
              <FileText className="h-4 w-4" strokeWidth={1.75} />
              <span>1. 语境短文</span>
              {activeSession.clozeCompleted && (
                <Check className="h-3.5 w-3.5 text-[#34C759]" strokeWidth={2.5} />
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('grammar')}
              className={`flex items-center justify-center gap-1.5 py-2 sm:text-[13px] ${
                tab === 'grammar' ? 'apple-segment-item-active' : 'apple-segment-item'
              }`}
            >
              <BookOpenCheck className="h-4 w-4" strokeWidth={1.75} />
              <span>2. 语法微测 ({activeSession.grammarDrills.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('writing')}
              className={`flex items-center justify-center gap-1.5 py-2 sm:text-[13px] ${
                tab === 'writing' ? 'apple-segment-item-active' : 'apple-segment-item'
              }`}
            >
              <PenLine className="h-4 w-4" strokeWidth={1.75} />
              <span>3. 翻译与造句 ({activeSession.writingPrompts.length})</span>
            </button>
          </div>

          {/* TAB 1: CONTEXTUAL STORY (CLOZE + INTENSIVE READING) */}
          {tab === 'story' && (
            <div className="surface-card animate-fade-up p-5 sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                      {(() => {
                        const ActiveGenreIcon = GENRE_ICONS[activeSession.genre] ?? KeyRound;
                        return <ActiveGenreIcon className="h-3.5 w-3.5" strokeWidth={1.75} />;
                      })()}
                      {getGenreMeta(activeSession.genre).label}
                    </span>
                    <span>·</span>
                    <span>CEFR {activeSession.cefrLevel}</span>
                    {activeSession.isDemo && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                        内置示例
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1 font-serif text-2xl font-bold text-slate-900 dark:text-white">
                    {activeSession.storyData.title}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {activeSession.storyData.titleZh}
                  </p>
                </div>

                {/* Switch between Intensive Reading (default) & Spoiler-Free Cloze Challenge */}
                <div className="apple-segment inline-grid grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setStoryMode('reading')}
                    className={
                      storyMode === 'reading'
                        ? 'apple-segment-item-active px-3 py-1.5'
                        : 'apple-segment-item px-3 py-1.5'
                    }
                  >
                    沉浸精读
                  </button>
                  <button
                    type="button"
                    onClick={() => setStoryMode('cloze')}
                    className={
                      storyMode === 'cloze'
                        ? 'apple-segment-item-active px-3 py-1.5'
                        : 'apple-segment-item px-3 py-1.5'
                    }
                  >
                    盲填挑战
                  </button>
                </div>
              </div>

              {/* CLOZE VIEW */}
              {storyMode === 'cloze' && (
                <div className="mt-5 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#6E6E73] dark:text-[#98989D]">
                      结合上下文语境推断填词（默认无中文剧透，点击句中任意英文词可查词）：
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowClozeHints((v) => !v)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          showClozeHints
                            ? 'bg-[#FF9500]/15 text-[#B25E00] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]'
                            : 'bg-black/[0.05] text-[#6E6E73] hover:text-[#1D1D1F] dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white'
                        }`}
                        title="卡壳时可临时开启词性与中文提示"
                      >
                        <Lightbulb className="h-3 w-3" />
                        {showClozeHints ? '隐藏提示' : '显示提示'}
                      </button>
                      <div className="inline-flex rounded-lg border border-neutral-200/80 bg-paper-100/80 p-0.5 dark:border-neutral-800 dark:bg-neutral-900">
                        <button
                          type="button"
                          onClick={() => setClozeInputMode('chips')}
                          className={`rounded-md px-2.5 py-1 font-medium transition ${
                            clozeInputMode === 'chips'
                              ? 'bg-white text-neutral-950 shadow-sm dark:bg-neutral-800 dark:text-white'
                              : 'text-neutral-500'
                          }`}
                        >
                          点选词库
                        </button>
                        <button
                          type="button"
                          onClick={() => setClozeInputMode('typing')}
                          className={`rounded-md px-2.5 py-1 font-medium transition ${
                            clozeInputMode === 'typing'
                              ? 'bg-white text-neutral-950 shadow-sm dark:bg-neutral-800 dark:text-white'
                              : 'text-neutral-500'
                          }`}
                        >
                          手打拼写
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Interactive Cloze Passage */}
                  <div className="space-y-4 font-serif text-base leading-8 text-slate-800 dark:text-slate-100 sm:text-[17px]">
                    {activeSession.storyData.sentences.map((sentence) => {
                      const parts = splitSentenceForBlanks(
                        sentence,
                        activeSession.storyData.blanks
                      );
                      return (
                        <p key={sentence.id} className="leading-9">
                          {parts.map((part, idx) => {
                            if (part.type === 'text') {
                              return (
                                <ClickableText
                                  key={idx}
                                  text={part.text}
                                  contextSentence={sentence.en}
                                />
                              );
                            }
                            const blank = part.blank;
                            const blankOrder =
                              activeSession.storyData.blanks.findIndex((b) => b.id === blank.id) +
                              1;
                            const val = clozeAnswers[blank.id] ?? '';
                            const isCorrect =
                              clozeChecked &&
                              val.trim().toLowerCase() === blank.answer.trim().toLowerCase();
                            const isWrong = clozeChecked && !isCorrect;
                            const isFocused = activeBlankId === blank.id && !clozeChecked;

                            if (clozeInputMode === 'typing') {
                              return (
                                <span key={idx} className="mx-1 inline-flex items-baseline gap-1">
                                  <input
                                    type="text"
                                    disabled={clozeChecked}
                                    value={val}
                                    onFocus={() => setActiveBlankId(blank.id)}
                                    onChange={(e) =>
                                      setClozeAnswers((prev) => ({
                                        ...prev,
                                        [blank.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={
                                      showClozeHints
                                        ? `${blank.posHint || ''} ${blank.zhHint || ''}`.trim() || `(${blankOrder})`
                                        : `(${blankOrder}) ____`
                                    }
                                    className={`w-32 rounded-lg border-b-2 px-2 py-0.5 text-center font-sans text-sm font-semibold focus:outline-none ${
                                      isCorrect
                                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        : isWrong
                                          ? 'border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                          : 'border-brand-400 bg-brand-50/50 text-brand-800 dark:bg-brand-950/40 dark:text-brand-200'
                                    }`}
                                  />
                                  {isWrong && (
                                    <span className="font-sans text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                      ({blank.answer})
                                    </span>
                                  )}
                                </span>
                              );
                            }

                            return (
                              <span key={idx} className="mx-1 inline-flex items-baseline gap-1">
                                <button
                                  type="button"
                                  disabled={clozeChecked}
                                  onClick={() => {
                                    if (val) {
                                      setClozeAnswers((prev) => ({ ...prev, [blank.id]: '' }));
                                    }
                                    setActiveBlankId(blank.id);
                                  }}
                                  className={`min-w-[82px] rounded-lg border-b-2 px-2.5 py-0.5 font-sans text-sm font-semibold transition ${
                                    isCorrect
                                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : isWrong
                                        ? 'border-rose-500 bg-rose-50 text-rose-700 line-through dark:bg-rose-950/60 dark:text-rose-300'
                                        : isFocused
                                          ? 'border-[#0071E3] bg-[#0071E3] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]'
                                          : 'border-black/15 bg-[#F2F2F7] text-[#1D1D1F] hover:border-[#0071E3] dark:border-white/15 dark:bg-[#2C2C2E] dark:text-[#F5F5F7]'
                                  }`}
                                >
                                  {val ||
                                    (showClozeHints
                                      ? `[${blank.posHint || '空'} · ${blank.zhHint}]`
                                      : `(${blankOrder}) ____`)}
                                </button>
                                {isWrong && (
                                  <span className="font-sans text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                    → {blank.answer}
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </p>
                      );
                    })}
                  </div>

                  {/* Word Bank Chips */}
                  {clozeInputMode === 'chips' && !clozeChecked && (
                    <div className="rounded-xl border border-slate-200 bg-paper-50 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="mb-2 text-xs font-semibold text-slate-500">
                        候选词库（点击填入当前高亮空格，点击已填空格可清空）：
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {shuffledWordBank.map((chip) => {
                          const usedCount = Object.values(clozeAnswers).filter(
                            (v) => v.toLowerCase() === chip.word.toLowerCase()
                          ).length;
                          const totalOccurrences = shuffledWordBank.filter(
                            (c) => c.word.toLowerCase() === chip.word.toLowerCase()
                          ).length;
                          const exhausted = usedCount >= totalOccurrences;
                          return (
                            <button
                              key={chip.blankId}
                              type="button"
                              disabled={exhausted}
                              onClick={() => handlePickChip(chip.word)}
                              className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition ${
                                exhausted
                                  ? 'border-transparent bg-black/[0.04] text-[#86868B] line-through dark:bg-white/[0.06]'
                                  : 'border-black/[0.08] bg-white text-[#1D1D1F] shadow-sm hover:border-[#0071E3] hover:bg-[#0071E3] hover:text-white active:scale-95 dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#F5F5F7] dark:hover:border-[#0A84FF] dark:hover:bg-[#0A84FF]'
                              }`}
                            >
                              {chip.word}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Submit / Unlock Reading Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    {!clozeChecked ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleSubmitCloze()}
                          className="btn-primary px-6"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          提交填空核对
                        </button>
                        <button
                          type="button"
                          onClick={() => setStoryMode('reading')}
                          className="text-xs font-medium text-slate-500 hover:text-brand-600"
                        >
                          返回沉浸精读 →
                        </button>
                      </>
                    ) : (
                      <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 px-4 py-3 dark:bg-emerald-950/40">
                        <span className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                          ✓ 填空核对完成{activeSession.clozeScore !== undefined ? `（得分 ${activeSession.clozeScore} 分）` : ''}
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setStoryMode('reading')}
                            className="btn-primary px-4 py-2 text-xs"
                          >
                            进入双语精读 & 语法拆解 →
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setClozeChecked(false);
                              setClozeAnswers({});
                              setActiveBlankId(activeSession.storyData.blanks[0]?.id ?? null);
                            }}
                            className="btn-secondary px-3 py-2 text-xs"
                          >
                            重填一次
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* INTENSIVE READING VIEW */}
              {storyMode === 'reading' && (
                <div className="mt-5 space-y-4">
                  {/* Reading Toolbar */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleReadStory()}
                      className="btn-primary px-3.5 py-2 text-xs"
                    >
                      {isAutoReadingStory ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          暂停整篇连读
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          整篇逐句连读
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowTranslation((v) => !v)}
                      className="btn-secondary px-3 py-2 text-xs"
                    >
                      {showTranslation ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {showTranslation ? '隐藏全部译文' : '显示全部译文'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (expandedGrammarIds.size === activeSession.storyData.sentences.length) {
                          setExpandedGrammarIds(new Set());
                        } else {
                          setExpandedGrammarIds(
                            new Set(activeSession.storyData.sentences.map((s) => s.id))
                          );
                        }
                      }}
                      className="btn-secondary px-3 py-2 text-xs"
                    >
                      <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                      {expandedGrammarIds.size === activeSession.storyData.sentences.length
                        ? '收起全部语法'
                        : '全部语法拆解'}
                    </button>
                  </div>

                  {/* Sentence Cards (Pure English by default, tap per-sentence 译文 / 语法解析) */}
                  <div className="space-y-3">
                    {activeSession.storyData.sentences.map((sentence) => {
                      const isPlayingThis = playingSentenceId === sentence.id;
                      const zhOpen = showTranslation || revealedZhIds.has(sentence.id);
                      const grammarOpen = expandedGrammarIds.has(sentence.id);
                      return (
                        <div
                          key={sentence.id}
                          className={`rounded-2xl border p-4 transition ${
                            isPlayingThis
                              ? 'border-[#0071E3] bg-white shadow-sm dark:border-[#0A84FF] dark:bg-[#1C1C1E]'
                              : 'border-black/[0.06] bg-[#F5F5F7]/65 dark:border-white/[0.08] dark:bg-[#2C2C2E]/45'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p className="font-serif text-[17px] leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                              {renderHighlightedSentence(sentence)}
                            </p>
                            <button
                              type="button"
                              onClick={() => void handleReadSingleSentence(sentence)}
                              className="mt-0.5 shrink-0 rounded-full p-1.5 text-[#0071E3] transition hover:bg-[#0071E3]/10 dark:text-[#409CFF] dark:hover:bg-[#0A84FF]/15"
                              title="朗读本句"
                            >
                              <Volume2 className="h-4 w-4" />
                            </button>
                          </div>

                          {zhOpen && (
                            <p className="mt-2 animate-fade-up text-sm leading-relaxed text-[#6E6E73] dark:text-[#D1D1D6]">
                              {sentence.zh}
                            </p>
                          )}

                          <div className="mt-2.5 flex flex-wrap items-center gap-3">
                            {!showTranslation && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedZhIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(sentence.id)) next.delete(sentence.id);
                                    else next.add(sentence.id);
                                    return next;
                                  })
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                              >
                                {revealedZhIds.has(sentence.id) ? (
                                  <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                                )}
                                {revealedZhIds.has(sentence.id) ? '隐藏译文' : '查看译文'}
                              </button>
                            )}
                            {sentence.grammarNote && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedGrammarIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(sentence.id)) next.delete(sentence.id);
                                    else next.add(sentence.id);
                                    return next;
                                  })
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                              >
                                <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                                {grammarOpen ? '收起语法解析' : '语法解析'}
                              </button>
                            )}
                          </div>

                          {sentence.grammarNote && grammarOpen && (
                            <div className="mt-2 animate-fade-up rounded-xl border border-black/[0.06] bg-white p-3 text-xs leading-relaxed text-[#1D1D1F] dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#D1D1D6]">
                              {sentence.grammarNote}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowClozeHints(false);
                        setStoryMode('cloze');
                      }}
                      className="btn-secondary text-xs"
                    >
                      读熟了？去盲填挑战检验语境 →
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('grammar')}
                      className="btn-primary text-xs"
                    >
                      下一步：语法专项微测 →
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: GRAMMAR MICRO-DRILLS */}
          {tab === 'grammar' && (
            <div className="animate-fade-up space-y-4">
              {Object.keys(activeSession.grammarAnswers ?? {}).length > 0 && (
                <div className="flex items-center justify-between px-1 text-xs text-[#6E6E73] dark:text-[#98989D]">
                  <span>
                    已作答 {Object.keys(activeSession.grammarAnswers ?? {}).length} /{' '}
                    {activeSession.grammarDrills.length} 题（点错可随时重选）
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleResetDrillAnswer()}
                    className="inline-flex items-center gap-1 font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    全部重置重做
                  </button>
                </div>
              )}

              {activeSession.grammarDrills.map((drill, idx) => {
                const chosen = activeSession.grammarAnswers?.[drill.id];
                const answered = chosen !== undefined;
                return (
                  <div key={drill.id} className="surface-card p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#86868B]">Q{idx + 1}</span>
                        <span className="rounded-md bg-[#0071E3]/[0.08] px-2 py-0.5 font-medium text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                          {DRILL_TYPE_LABEL[drill.type] ?? '语法巩固'}
                        </span>
                        {drill.targetWord && (
                          <span className="rounded-md bg-black/[0.05] px-2 py-0.5 font-mono text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
                            考查词：{drill.targetWord}
                          </span>
                        )}
                      </div>
                      {answered && (
                        <button
                          type="button"
                          onClick={() => void handleResetDrillAnswer(drill.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#86868B] transition hover:text-[#0071E3] dark:hover:text-[#0A84FF]"
                          title="点错了？重做本题"
                        >
                          <RotateCcw className="h-3 w-3" />
                          重选
                        </button>
                      )}
                    </div>

                    <p className="mt-3 font-serif text-base font-medium leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                      <ClickableText text={drill.question} contextSentence={drill.question} />
                    </p>

                    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {drill.options.map((opt, optIdx) => {
                        let style =
                          'border-slate-200 bg-white hover:border-brand-400 dark:border-slate-800 dark:bg-slate-900';
                        if (answered) {
                          if (optIdx === drill.answerIndex) {
                            style =
                              'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200';
                          } else if (optIdx === chosen) {
                            style =
                              'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200';
                          } else {
                            style =
                              'border-slate-200 bg-slate-50/50 text-slate-400 dark:border-slate-800 dark:bg-slate-900/40';
                          }
                        }

                        return (
                          <button
                            key={optIdx}
                            type="button"
                            disabled={answered}
                            onClick={() => void handleAnswerDrill(drill.id, optIdx)}
                            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium transition ${style}`}
                          >
                            <span>
                              <strong className="mr-2 font-mono text-xs opacity-60">
                                {String.fromCharCode(65 + optIdx)}.
                              </strong>
                              {opt}
                            </span>
                            {answered && optIdx === drill.answerIndex && (
                              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                            )}
                            {answered && optIdx === chosen && optIdx !== drill.answerIndex && (
                              <XCircle className="h-4 w-4 text-rose-600" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {answered && (
                      <div className="mt-3 rounded-xl bg-paper-100/90 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                        <strong className="text-brand-700 dark:text-brand-300">语法解析：</strong>
                        {drill.explanationZh}
                        {chosen !== drill.answerIndex && (
                          <span className="ml-2 text-rose-600 dark:text-rose-400">
                            （已自动提高该词的薄弱权重，后续重点复习）
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setTab('writing')}
                  className="btn-primary text-xs"
                >
                  下一步：薄弱词实战造句与 AI 批改 →
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: WRITING / TRANSLATION + AI TUTOR */}
          {tab === 'writing' && (
            <div className="animate-fade-up space-y-4">
              {activeSession.writingPrompts.map((prompt, idx) => {
                const submission = activeSession.writingSubmissions?.[prompt.id];
                const feedback = submission?.feedback;
                const refOpen = revealedRefIds.has(prompt.id);

                return (
                  <div key={prompt.id} className="surface-card p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-400">
                          TASK {idx + 1}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-paper-50 px-2 py-0.5 font-medium text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
                          <Languages className="h-3 w-3" />
                          {prompt.mode === 'en_to_zh'
                            ? '英译中'
                            : prompt.mode === 'zh_to_en'
                              ? '中译英'
                              : '自由造句'}
                        </span>
                        {prompt.targetWords.map((tw) => (
                          <span
                            key={tw}
                            className="rounded-full bg-[#0071E3]/[0.09] px-2.5 py-0.5 font-mono font-medium text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]"
                          >
                            {tw}
                          </span>
                        ))}
                      </div>
                      <span className="text-[11px] text-slate-500">
                        语法焦点：{prompt.grammarFocus}
                      </span>
                    </div>

                    <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {prompt.promptZh}
                    </p>

                    {prompt.mode === 'en_to_zh' && prompt.sourceEn && (
                      <div className="surface-subtle mt-3 flex items-start justify-between gap-3 p-3.5">
                        <p className="font-serif text-[16px] leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                          <ClickableText
                            text={prompt.sourceEn}
                            contextSentence={prompt.sourceEn}
                            highlightWords={new Set(prompt.targetWords.map((w) => w.toLowerCase()))}
                          />
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            void playSentenceAudio({
                              text: prompt.sourceEn!,
                              accent: settings.accent,
                              rate: settings.speechRate,
                              cloudTts: settings.cloudTts,
                            })
                          }
                          className="mt-0.5 shrink-0 rounded-full p-1.5 text-[#0071E3] transition hover:bg-black/[0.05] dark:text-[#0A84FF] dark:hover:bg-white/[0.08]"
                          title="朗读原句"
                        >
                          <Volume2 className="h-4 w-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    )}

                    <textarea
                      rows={3}
                      value={writingDrafts[prompt.id] ?? ''}
                      onChange={(e) =>
                        setWritingDrafts((prev) => ({ ...prev, [prompt.id]: e.target.value }))
                      }
                      placeholder={
                        prompt.mode === 'en_to_zh'
                          ? '在这里输入流畅、准确的中文翻译…'
                          : '在这里用英文写出你的句子…'
                      }
                      className="input-field mt-3 font-sans text-sm"
                    />

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={gradingPromptId === prompt.id}
                        onClick={() => void handleGradeWriting(prompt)}
                        className="btn-primary px-4 py-2 text-xs"
                      >
                        {gradingPromptId === prompt.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            AI 私教批改中…
                          </>
                        ) : (
                          <>
                            <Send className="h-3.5 w-3.5" />
                            提交 AI 语法批改
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setRevealedRefIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(prompt.id)) next.delete(prompt.id);
                            else next.add(prompt.id);
                            return next;
                          })
                        }
                        className="text-xs font-medium text-slate-500 hover:text-brand-600"
                      >
                        {refOpen ? '隐藏参考答案' : '偷看参考答案'}
                      </button>
                    </div>

                    {refOpen && (
                      <div className="mt-3 rounded-xl bg-slate-100/80 p-3 text-xs text-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                        <span className="font-semibold">
                          {prompt.mode === 'en_to_zh' ? '参考译文：' : '参考表达：'}
                        </span>
                        <span className={prompt.mode === 'en_to_zh' ? 'text-sm' : 'font-serif text-sm'}>
                          {prompt.mode === 'en_to_zh' ? (
                            prompt.referenceAnswer
                          ) : (
                            <ClickableText
                              text={prompt.referenceAnswer}
                              contextSentence={prompt.referenceAnswer}
                            />
                          )}
                        </span>
                      </div>
                    )}

                    {/* Structured Tutor Feedback */}
                    {feedback && (
                      <div className="surface-subtle mt-4 animate-fade-up space-y-3 p-4">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                            语法批改反馈
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-bold ${
                              feedback.score >= 85
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                                : feedback.score >= 65
                                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                                  : 'bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                            }`}
                          >
                            {feedback.score} / 100
                          </span>
                        </div>

                        <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-200">
                          {feedback.commentZh}
                        </p>

                        {feedback.errors.length > 0 && (
                          <div className="space-y-1.5">
                            {feedback.errors.map((err, eIdx) => (
                              <div
                                key={eIdx}
                                className="rounded-lg border border-neutral-200/70 bg-white p-2.5 text-xs dark:border-neutral-800 dark:bg-[#141416]"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 font-mono">
                                  <span className="text-rose-600 line-through dark:text-rose-400">
                                    {err.original}
                                  </span>
                                  <span className="text-neutral-400">→</span>
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    {err.correction}
                                  </span>
                                </div>
                                <p className="mt-1 text-neutral-600 dark:text-neutral-300">
                                  {err.reasonZh}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex items-start justify-between gap-2 rounded-lg border border-neutral-200/80 bg-white p-3 dark:border-neutral-800 dark:bg-[#141416]">
                          <div>
                            <div className="text-[11px] font-medium text-neutral-400">
                              {prompt.mode === 'en_to_zh' ? '信达雅参考译文' : '地道表达参考'}
                            </div>
                            <p
                              className={`mt-0.5 text-sm text-neutral-900 dark:text-neutral-100 ${
                                prompt.mode === 'en_to_zh' ? '' : 'font-serif'
                              }`}
                            >
                              {prompt.mode === 'en_to_zh' ? (
                                feedback.nativeUpgrade
                              ) : (
                                <ClickableText
                                  text={feedback.nativeUpgrade}
                                  contextSentence={feedback.nativeUpgrade}
                                />
                              )}
                            </p>
                          </div>
                          {prompt.mode !== 'en_to_zh' && (
                            <button
                              type="button"
                              onClick={() =>
                                void playSentenceAudio({
                                  text: feedback.nativeUpgrade,
                                  accent: settings.accent,
                                  rate: settings.speechRate,
                                  cloudTts: settings.cloudTts,
                                })
                              }
                              className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white"
                              title="朗读参考句"
                            >
                              <Volume2 className="h-4 w-4" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="surface-card p-10 text-center">
          <Feather className="mx-auto h-8 w-8 text-neutral-300 dark:text-neutral-700" strokeWidth={1.5} />
          <h3 className="mt-3 text-sm font-semibold">尚未生成今日语境短文</h3>
          <p className="mt-1 text-xs text-neutral-400">
            在上方挑选一种短文风格后点击生成，或点右上角「内置示例」直接体验。
          </p>
        </div>
      )}
    </div>
  );
}
