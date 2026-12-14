import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Ear,
  Eye,
  EyeOff,
  Flame,
  Headphones,
  Keyboard,
  RefreshCw,
  Sparkles,
  Volume2,
  Zap,
} from 'lucide-react';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import { recordWordReview } from '../db/studyActions';
import { playSentenceAudio, playWordAudio, stopAllAudio } from '../engine/audio';
import { buildDailyStudyPlan, createEmptyCard, previewRatings } from '../engine/fsrs';
import {
  advanceQueueAfterCardRating,
  buildMultipleChoiceOptions,
  createInitialStudyQueue,
  reinsertFailedQuiz,
  type QuizChoiceOption,
  type StudyQueueItem,
} from '../engine/sessionQueue';
import { enrichSingleWordMnemonic } from '../ai/client';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { FsrsRating, UserWordProgress, WordItem } from '../types';
import { formatIntervalZh, getLocalDateKey } from '../utils/date';

const RATING_META: Array<{
  rating: FsrsRating;
  label: string;
  keyHint: string;
  style: string;
}> = [
  {
    rating: 1,
    label: '忘记',
    keyHint: '1',
    style:
      'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60',
  },
  {
    rating: 2,
    label: '模糊',
    keyHint: '2',
    style:
      'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/60',
  },
  {
    rating: 3,
    label: '认识',
    keyHint: '3',
    style:
      'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60',
  },
  {
    rating: 4,
    label: '太简单',
    keyHint: '4',
    style:
      'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-900/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60',
  },
];

export function StudyPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { navigate, showToast } = useAppStore();

  const [loading, setLoading] = useState(true);
  const [bookWords, setBookWords] = useState<WordItem[]>([]);
  const [progressMap, setProgressMap] = useState<Map<string, UserWordProgress>>(new Map());
  const [queue, setQueue] = useState<StudyQueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [sessionStats, setSessionStats] = useState({
    reviewed: 0,
    newLearned: 0,
    reinforced: 0,
    weakFlagged: 0,
  });

  // Reinforcement quiz state
  const [choiceOptions, setChoiceOptions] = useState<QuizChoiceOption[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [spellingInput, setSpellingInput] = useState('');
  const [spellingFeedback, setSpellingFeedback] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [enrichingMnemonic, setEnrichingMnemonic] = useState(false);

  const cardStartTimeRef = useRef<number>(Date.now());

  const loadStudySession = useCallback(
    async (extraPracticeBatch: boolean = false) => {
      setLoading(true);
      stopAllAudio();
      try {
        await ensureWordbookLoaded(settings.activeWordbookId);
        const words = await db.words
          .where('wordbookId')
          .equals(settings.activeWordbookId)
          .sortBy('frequencyRank');
        const allProgress = await db.userWordProgress.toArray();
        const pMap = new Map(allProgress.map((p) => [p.wordKey, p]));
        const todayLog = await db.dailyLogs.get(getLocalDateKey());

        const plan = buildDailyStudyPlan({
          bookWords: words,
          progressMap: pMap,
          todayLog,
          dailyNewWords: extraPracticeBatch
            ? (todayLog?.newLearnedWords.length ?? 0) + 10
            : settings.dailyNewWords,
          dailyReviewCap: settings.dailyReviewCap,
          reviewOnlyMode: extraPracticeBatch ? false : settings.reviewOnlyMode,
        });

        setBookWords(words);
        setProgressMap(pMap);
        setQueue(createInitialStudyQueue(plan.dueReviews, plan.newWords));
        setCurrentIndex(0);
        setRevealed(false);
        setSelectedChoice(null);
        setSpellingInput('');
        setSpellingFeedback('idle');
        cardStartTimeRef.current = Date.now();
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载词库失败', 'error');
      } finally {
        setLoading(false);
      }
    },
    [
      settings.activeWordbookId,
      settings.dailyNewWords,
      settings.dailyReviewCap,
      settings.reviewOnlyMode,
      showToast,
    ]
  );

  useEffect(() => {
    void loadStudySession(false);
    return () => stopAllAudio();
  }, [loadStudySession]);

  const currentItem = queue[currentIndex];
  const isFinished = !loading && queue.length > 0 && currentIndex >= queue.length;
  const isEmptyPlan = !loading && queue.length === 0;

  // Prepare quiz options and autoplay audio whenever card changes
  useEffect(() => {
    if (!currentItem) return;
    cardStartTimeRef.current = Date.now();
    setRevealed(false);
    setSelectedChoice(null);
    setSpellingInput('');
    setSpellingFeedback('idle');

    if (currentItem.kind === 'quiz_choice') {
      setChoiceOptions(buildMultipleChoiceOptions(currentItem.word, bookWords));
    }

    if (settings.autoPlayPronunciation) {
      void playWordAudio({
        word: currentItem.word.word,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });
    }
  }, [
    currentItem,
    bookWords,
    settings.autoPlayPronunciation,
    settings.accent,
    settings.speechRate,
    settings.cloudTts,
  ]);

  const currentProgress = currentItem ? progressMap.get(currentItem.word.wordKey) : undefined;
  const ratingPreviews = useMemo(() => {
    if (!currentItem) return null;
    const baseCard = currentProgress?.fsrsCard ?? createEmptyCard();
    return previewRatings(baseCard);
  }, [currentItem, currentProgress]);

  const handlePlayWord = useCallback(() => {
    if (!currentItem) return;
    void playWordAudio({
      word: currentItem.word.word,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });
  }, [currentItem, settings.accent, settings.speechRate, settings.cloudTts]);

  const handleRateCard = useCallback(
    async (rating: FsrsRating) => {
      if (!currentItem || currentItem.kind !== 'card') return;
      const elapsedSec = Math.max(1, (Date.now() - cardStartTimeRef.current) / 1000);

      const updated = await recordWordReview({
        wordKey: currentItem.word.wordKey,
        rating,
        isNewWord: currentItem.isNew,
        elapsedSeconds: elapsedSec,
      });

      setProgressMap((prev) => {
        const next = new Map(prev);
        next.set(updated.wordKey, updated);
        return next;
      });

      setSessionStats((prev) => ({
        ...prev,
        newLearned: prev.newLearned + (currentItem.isNew ? 1 : 0),
        reviewed: prev.reviewed + (currentItem.isNew ? 0 : 1),
        weakFlagged: prev.weakFlagged + (rating === 1 || rating === 2 ? 1 : 0),
      }));

      const nextQueue = advanceQueueAfterCardRating({
        queue,
        currentIndex,
        rating,
        studyMode: settings.studyMode,
      });
      setQueue(nextQueue);
      setCurrentIndex((idx) => idx + 1);
    },
    [currentItem, currentIndex, queue, settings.studyMode]
  );

  // Keyboard shortcuts for desktop fast/scientific study
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentItem || currentItem.kind !== 'card') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed) setRevealed(true);
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handlePlayWord();
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        void handleRateCard(Number(e.key) as FsrsRating);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentItem, revealed, handlePlayWord, handleRateCard]);

  const handleSelectChoice = (opt: QuizChoiceOption) => {
    if (selectedChoice !== null) return;
    setSelectedChoice(opt.wordKey);
    if (opt.isCorrect) {
      setSessionStats((prev) => ({ ...prev, reinforced: prev.reinforced + 1 }));
      setTimeout(() => setCurrentIndex((idx) => idx + 1), 650);
    } else {
      setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
    }
  };

  const handleCheckSpelling = (e: FormEvent) => {
    e.preventDefault();
    if (!currentItem) return;
    const expected = currentItem.word.word.trim().toLowerCase();
    const actual = spellingInput.trim().toLowerCase();
    if (actual === expected) {
      setSpellingFeedback('correct');
      setSessionStats((prev) => ({ ...prev, reinforced: prev.reinforced + 1 }));
      setTimeout(() => setCurrentIndex((idx) => idx + 1), 700);
    } else {
      setSpellingFeedback('wrong');
      setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
    }
  };

  const handleAiEnrichWord = async () => {
    if (!currentItem) return;
    if (!settings.ai.apiKey) {
      showToast('请先在「设置」中填入大模型 API Key', 'error');
      return;
    }
    setEnrichingMnemonic(true);
    try {
      const enriched = await enrichSingleWordMnemonic(settings.ai, currentItem.word);
      const updatedWord: WordItem = {
        ...currentItem.word,
        mnemonic: enriched.mnemonic || currentItem.word.mnemonic,
        collocations:
          enriched.collocations.length > 0
            ? enriched.collocations
            : currentItem.word.collocations,
        examples:
          enriched.exampleEn && currentItem.word.examples.length === 0
            ? [{ en: enriched.exampleEn, zh: enriched.exampleZh }]
            : currentItem.word.examples,
      };
      await db.words.put(updatedWord);
      setQueue((prev) =>
        prev.map((q) => (q.word.id === updatedWord.id ? { ...q, word: updatedWord } : q))
      );
      showToast('已生成词根助记并永久缓存至本地词库', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 助记生成失败', 'error');
    } finally {
      setEnrichingMnemonic(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <RefreshCw className="h-6 w-6 animate-spin text-brand-500" />
          <p className="text-sm">正在通过 FSRS 算法排布今日记忆队列…</p>
        </div>
      </div>
    );
  }

  if (isEmptyPlan || isFinished) {
    return (
      <div className="mx-auto max-w-2xl animate-fade-up space-y-6">
        <div className="surface-card p-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight">
            {isFinished ? '今日背词任务全部达成！' : '今天的计划已完成或暂无到期复习'}
          </h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            趁热打铁！把刚背过的单词送进「AI 语境工坊」，做成一篇有趣短文和语法微测，记忆留存率能翻倍。
          </p>

          {isFinished && (
            <div className="mt-6 grid grid-cols-3 gap-3">
              <div className="surface-subtle p-3">
                <div className="text-xl font-bold text-brand-600 dark:text-brand-400">
                  {sessionStats.newLearned}
                </div>
                <div className="text-xs text-slate-500">本轮新学</div>
              </div>
              <div className="surface-subtle p-3">
                <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
                  {sessionStats.reviewed}
                </div>
                <div className="text-xs text-slate-500">到期复习</div>
              </div>
              <div className="surface-subtle p-3">
                <div className="text-xl font-bold text-amber-600 dark:text-amber-400">
                  {sessionStats.reinforced}
                </div>
                <div className="text-xs text-slate-500">当场强化过关</div>
              </div>
            </div>
          )}

          <div className="mt-7 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('context')}
              className="btn-primary py-3 text-sm sm:text-base"
            >
              <Sparkles className="h-4 w-4" />
              进入 AI 语境工坊巩固
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => navigate('spelling')}
              className="btn-secondary border-slate-300 py-3 dark:border-slate-700"
            >
              <Keyboard className="h-4 w-4 text-slate-700 dark:text-slate-200" />
              可选：拼写默写今日词
            </button>
            <button
              type="button"
              onClick={() => void loadStudySession(true)}
              className="btn-secondary py-3"
            >
              <Flame className="h-4 w-4 text-amber-500" />
              加练 10 词
            </button>
            <button
              type="button"
              onClick={() => navigate('autoplay')}
              className="btn-secondary py-3"
            >
              <Headphones className="h-4 w-4 text-brand-500" />
              磨耳朵巩固
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progressPct = Math.round((currentIndex / Math.max(1, queue.length)) * 100);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Top Mode & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => updateSettings({ studyMode: 'scientific' })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              settings.studyMode === 'scientific'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            科学分级回忆
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ studyMode: 'fast' })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              settings.studyMode === 'fast'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            极简速刷
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => updateSettings({ blindListenFirst: !settings.blindListenFirst })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              settings.blindListenFirst
                ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-950/60 dark:text-brand-300'
                : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
            }`}
            title="先听发音回忆单词，翻卡后再显示拼写"
          >
            {settings.blindListenFirst ? (
              <EyeOff className="h-3.5 w-3.5" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
            先听后看
          </button>
          <button
            type="button"
            onClick={() =>
              updateSettings({ accent: settings.accent === 'us' ? 'uk' : 'us' })
            }
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold uppercase text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            {settings.accent === 'us' ? '美音 US' : '英音 UK'}
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>
            进度 <strong className="text-slate-800 dark:text-slate-200">{currentIndex + 1}</strong> /{' '}
            {queue.length}
          </span>
          <div className="flex items-center gap-2">
            {currentItem.kind !== 'card' && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/80 dark:text-amber-300">
                本轮当场强化微测
              </span>
            )}
            {currentProgress?.isLeech && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/80 dark:text-rose-300">
                <AlertTriangle className="h-3 w-3" />
                薄弱重点词
              </span>
            )}
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {currentItem.isNew ? '今日新词' : 'FSRS 到期复习'}
            </span>
          </div>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
          <div
            className="h-full rounded-full bg-gradient-to-r from-brand-500 to-sky-500 transition-all duration-300"
            style={{ width: `${Math.max(4, progressPct)}%` }}
          />
        </div>
      </div>

      {/* Mode 1: Standard / Fast Active Recall Card */}
      {currentItem.kind === 'card' && (
        <div className="surface-card animate-fade-up overflow-hidden">
          <div className="p-6 sm:p-8">
            {/* Word Header */}
            <div className="flex flex-col items-center text-center">
              {settings.blindListenFirst && !revealed ? (
                <button
                  type="button"
                  onClick={handlePlayWord}
                  className="my-4 flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-brand-300 bg-brand-50/60 px-10 py-6 text-brand-700 transition hover:bg-brand-50 dark:border-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
                >
                  <Ear className="h-10 w-10" />
                  <span className="text-sm font-medium">盲听回忆模式 · 点击重听发音</span>
                </button>
              ) : (
                <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
                  {currentItem.word.word}
                </h1>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {(currentItem.word.phoneticUs || currentItem.word.phoneticUk) && (
                  <span className="font-mono text-sm text-slate-500 dark:text-slate-400">
                    {settings.accent === 'uk'
                      ? currentItem.word.phoneticUk || currentItem.word.phoneticUs
                      : currentItem.word.phoneticUs || currentItem.word.phoneticUk}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handlePlayWord}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 dark:bg-brand-950/70 dark:text-brand-300 dark:hover:bg-brand-900/60"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  朗读
                </button>
              </div>
            </div>

            {/* Recall Prompt vs Revealed Details */}
            {!revealed ? (
              <div className="mt-8 flex flex-col items-center gap-3">
                <p className="text-xs text-slate-400">
                  先在脑海中主动回忆读音、释义与用法，再点击翻开自评
                </p>
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="btn-primary w-full max-w-xs py-3 text-base"
                >
                  显示释义与助记
                </button>
                <span className="hidden items-center gap-1 text-[11px] text-slate-400 sm:inline-flex">
                  <Keyboard className="h-3 w-3" />
                  快捷键：空格翻面 · 1-4 评分 · R 重听
                </span>
              </div>
            ) : (
              <div className="mt-6 animate-fade-up space-y-5 border-t border-slate-100 pt-6 dark:border-slate-800">
                {/* Meanings */}
                <div className="space-y-2">
                  {currentItem.word.meanings.map((m, idx) => (
                    <div key={idx} className="flex items-baseline gap-2">
                      {m.pos && (
                        <span className="rounded-md bg-brand-50 px-2 py-0.5 font-mono text-xs font-semibold text-brand-700 dark:bg-brand-950/70 dark:text-brand-300">
                          {m.pos}
                        </span>
                      )}
                      <div>
                        <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {m.zh}
                        </span>
                        {m.en && (
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {m.en}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Mnemonic / Word Root */}
                {currentItem.word.mnemonic ? (
                  <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/30">
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                      <Sparkles className="h-3.5 w-3.5" />
                      词根 / 联想助记
                    </div>
                    <p className="text-sm text-amber-950 dark:text-amber-100">
                      {currentItem.word.mnemonic}
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleAiEnrichWord()}
                    disabled={enrichingMnemonic}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {enrichingMnemonic ? 'AI 正在生成词根助记…' : '用 AI 生成词根助记与搭配'}
                  </button>
                )}

                {/* Collocations */}
                {currentItem.word.collocations && currentItem.word.collocations.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      高频搭配
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {currentItem.word.collocations.map((col, idx) => (
                        <span
                          key={idx}
                          className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {col}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Examples */}
                {currentItem.word.examples.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      语境例句（点击可朗读）
                    </div>
                    {currentItem.word.examples.map((ex, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() =>
                          void playSentenceAudio({
                            text: ex.en,
                            accent: settings.accent,
                            rate: settings.speechRate,
                            cloudTts: settings.cloudTts,
                          })
                        }
                        className="surface-subtle block w-full p-3.5 text-left transition hover:border-brand-300 dark:hover:border-brand-700"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-serif text-[15px] leading-relaxed text-slate-800 dark:text-slate-100">
                            {ex.en}
                          </p>
                          <Volume2 className="mt-1 h-4 w-4 shrink-0 text-brand-500" />
                        </div>
                        {ex.zh && (
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            {ex.zh}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {/* FSRS 4-Level Rating Bar */}
                <div className="pt-2">
                  <div className="grid grid-cols-4 gap-2">
                    {RATING_META.map((item) => {
                      const previewCard = ratingPreviews?.[item.rating];
                      const nextLabel = previewCard
                        ? formatIntervalZh(previewCard.due)
                        : '';
                      return (
                        <button
                          key={item.rating}
                          type="button"
                          onClick={() => void handleRateCard(item.rating)}
                          className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 transition active:scale-[0.97] ${item.style}`}
                        >
                          <span className="text-sm font-bold">{item.label}</span>
                          <span className="mt-0.5 text-[11px] opacity-80">{nextLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                  {settings.studyMode === 'scientific' && (
                    <p className="mt-2 text-center text-[11px] text-slate-400">
                      提示：选择「忘记」或「模糊」的词将在本轮稍后触发当场强化微测
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode 2: In-Session Choice Reinforcement Quiz */}
      {currentItem.kind === 'quiz_choice' && (
        <div className="surface-card animate-fade-up p-6 sm:p-8">
          <div className="text-center">
            <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
              当场巩固 · 选出正确释义
            </span>
            <h2 className="mt-4 text-3xl font-extrabold">{currentItem.word.word}</h2>
            <button
              type="button"
              onClick={handlePlayWord}
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-400"
            >
              <Volume2 className="h-3.5 w-3.5" />
              听发音
            </button>
          </div>

          <div className="mt-6 space-y-2.5">
            {choiceOptions.map((opt) => {
              const isSelected = selectedChoice === opt.wordKey;
              let cls =
                'border-slate-200 bg-white hover:border-brand-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-700';
              if (selectedChoice !== null) {
                if (opt.isCorrect) {
                  cls =
                    'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200';
                } else if (isSelected) {
                  cls =
                    'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200';
                }
              }
              return (
                <button
                  key={opt.wordKey}
                  type="button"
                  onClick={() => handleSelectChoice(opt)}
                  className={`w-full rounded-xl border p-3.5 text-left text-sm font-medium transition ${cls}`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {selectedChoice !== null &&
            !choiceOptions.find((o) => o.wordKey === selectedChoice)?.isCorrect && (
              <div className="mt-4 flex items-center justify-between rounded-xl bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                <span>别急，已重新排到后面再巩固一次！</span>
                <button
                  type="button"
                  onClick={() => setCurrentIndex((idx) => idx + 1)}
                  className="font-semibold underline"
                >
                  继续下一词 →
                </button>
              </div>
            )}
        </div>
      )}

      {/* Mode 3: In-Session Spelling Reinforcement Quiz */}
      {currentItem.kind === 'quiz_spelling' && (
        <div className="surface-card animate-fade-up p-6 sm:p-8">
          <div className="text-center">
            <span className="inline-block rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950/80 dark:text-brand-300">
              当场巩固 · 听音看义拼写
            </span>
            <p className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
              {currentItem.word.meanings
                .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.zh}`)
                .join('；')}
            </p>
            <div className="mt-2 flex items-center justify-center gap-3 text-xs text-slate-500">
              <button
                type="button"
                onClick={handlePlayWord}
                className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 font-medium text-brand-700 dark:bg-brand-950/70 dark:text-brand-300"
              >
                <Volume2 className="h-3.5 w-3.5" />
                播放发音提示
              </button>
              <span>
                提示：{currentItem.word.word[0]}
                {'_'.repeat(Math.max(1, currentItem.word.word.length - 1))}（
                {currentItem.word.word.length} 字母）
              </span>
            </div>
          </div>

          <form onSubmit={handleCheckSpelling} className="mt-6 space-y-3">
            <input
              type="text"
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={spellingInput}
              onChange={(e) => {
                setSpellingInput(e.target.value);
                if (spellingFeedback !== 'idle') setSpellingFeedback('idle');
              }}
              placeholder="输入完整英文单词后按回车…"
              className="input-field py-3 text-center font-mono text-lg tracking-wide"
            />
            <div className="flex gap-2">
              <button type="submit" className="btn-primary flex-1 py-2.5">
                提交核对
              </button>
              {spellingFeedback === 'wrong' && (
                <button
                  type="button"
                  onClick={() => setCurrentIndex((idx) => idx + 1)}
                  className="btn-secondary"
                >
                  跳过继续
                </button>
              )}
            </div>
          </form>

          {spellingFeedback === 'correct' && (
            <p className="mt-3 text-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
              ✓ 拼写完全正确！记忆牢固度 +1
            </p>
          )}
          {spellingFeedback === 'wrong' && (
            <div className="mt-3 rounded-xl bg-rose-50 p-3 text-center text-sm text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              正确拼写是：<strong className="font-mono text-base">{currentItem.word.word}</strong>
              （稍后会再考一次）
            </div>
          )}
        </div>
      )}
    </div>
  );
}
