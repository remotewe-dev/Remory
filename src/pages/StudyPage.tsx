import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Ear,
  Eye,
  EyeOff,
  Feather,
  Headphones,
  Keyboard,
  Lightbulb,
  ListOrdered,
  MessageSquare,
  Plus,
  RefreshCw,
  Shuffle,
  Volume2,
  Zap,
} from 'lucide-react';
import { ClickableText } from '../components/WordLookup';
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
      'border-black/[0.06] bg-[#FF3B30]/[0.07] text-[#D70015] hover:bg-[#FF3B30]/[0.13] dark:border-white/[0.08] dark:bg-[#FF453A]/15 dark:text-[#FF6961] dark:hover:bg-[#FF453A]/25',
  },
  {
    rating: 2,
    label: '模糊',
    keyHint: '2',
    style:
      'border-black/[0.06] bg-[#FF9500]/[0.08] text-[#B25E00] hover:bg-[#FF9500]/[0.15] dark:border-white/[0.08] dark:bg-[#FF9F0A]/15 dark:text-[#FFB340] dark:hover:bg-[#FF9F0A]/25',
  },
  {
    rating: 3,
    label: '认识',
    keyHint: '3',
    style:
      'border-black/[0.06] bg-[#34C759]/[0.09] text-[#1E7E34] hover:bg-[#34C759]/[0.16] dark:border-white/[0.08] dark:bg-[#30D158]/15 dark:text-[#30D158] dark:hover:bg-[#30D158]/25',
  },
  {
    rating: 4,
    label: '熟悉',
    keyHint: '4',
    style:
      'border-black/[0.06] bg-[#0071E3]/[0.08] text-[#0071E3] hover:bg-[#0071E3]/[0.15] dark:border-white/[0.08] dark:bg-[#0A84FF]/15 dark:text-[#409CFF] dark:hover:bg-[#0A84FF]/25',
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
          newWordOrder: settings.newWordOrder ?? 'random',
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
      settings.newWordOrder,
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
      globalThis.setTimeout(() => setCurrentIndex((idx) => idx + 1), 650);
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
      globalThis.setTimeout(() => setCurrentIndex((idx) => idx + 1), 700);
    } else {
      setSpellingFeedback('wrong');
      setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
    }
  };

  const handleAiEnrichWord = async () => {
    if (!currentItem) return;
    if (!settings.ai.apiKey) {
      showToast('请先在「设置」中填入模型 API Key', 'error');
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
      showToast('已补充词根助记并保存至本地词库', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '助记生成失败', 'error');
    } finally {
      setEnrichingMnemonic(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-neutral-400">
          <RefreshCw className="h-5 w-5 animate-spin" />
          <p className="text-xs">正在排布今日记忆队列…</p>
        </div>
      </div>
    );
  }

  if (isEmptyPlan || isFinished) {
    return (
      <div className="mx-auto max-w-2xl animate-fade-up space-y-6">
        <div className="surface-card p-8 text-center sm:p-10">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-400">
            <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-2xl font-bold tracking-tight">
            {isFinished ? '今日背词已完成' : '今日暂无待背单词'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-neutral-500 dark:text-neutral-400">
            趁记忆清晰，可将刚背的词生成语境短文，或可选进行一轮拼写默写巩固。
          </p>

          {isFinished && (
            <div className="mx-auto mt-6 grid max-w-md grid-cols-3 gap-3">
              <div className="surface-subtle p-3">
                <div className="font-mono text-xl font-bold">{sessionStats.newLearned}</div>
                <div className="text-[11px] text-neutral-400">本轮新学</div>
              </div>
              <div className="surface-subtle p-3">
                <div className="font-mono text-xl font-bold">{sessionStats.reviewed}</div>
                <div className="text-[11px] text-neutral-400">到期复习</div>
              </div>
              <div className="surface-subtle p-3">
                <div className="font-mono text-xl font-bold">{sessionStats.reinforced}</div>
                <div className="text-[11px] text-neutral-400">当场巩固</div>
              </div>
            </div>
          )}

          <div className="mt-8 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('context')}
              className="btn-primary px-5 py-2.5"
            >
              <Feather className="h-4 w-4" strokeWidth={1.75} />
              进入语境短文巩固
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => navigate('speaking')}
              className="btn-secondary"
            >
              <MessageSquare className="h-4 w-4 text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.75} />
              语音实战对练
            </button>
            <button
              type="button"
              onClick={() => navigate('spelling')}
              className="btn-secondary"
            >
              <Keyboard className="h-4 w-4 text-neutral-500" strokeWidth={1.75} />
              可选：拼写默写
            </button>
            <button
              type="button"
              onClick={() => void loadStudySession(true)}
              className="btn-secondary"
            >
              <Plus className="h-4 w-4 text-neutral-500" strokeWidth={1.75} />
              加练 10 词
            </button>
            <button
              type="button"
              onClick={() => navigate('autoplay')}
              className="btn-secondary"
            >
              <Headphones className="h-4 w-4 text-neutral-500" strokeWidth={1.75} />
              磨耳朵
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progressPct = Math.round((currentIndex / Math.max(1, queue.length)) * 100);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Top Apple Segmented Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="apple-segment">
          <button
            type="button"
            onClick={() => updateSettings({ studyMode: 'scientific' })}
            className={`inline-flex items-center gap-1.5 ${
              settings.studyMode === 'scientific'
                ? 'apple-segment-item-active'
                : 'apple-segment-item'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
            科学回忆
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ studyMode: 'fast' })}
            className={`inline-flex items-center gap-1.5 ${
              settings.studyMode === 'fast'
                ? 'apple-segment-item-active'
                : 'apple-segment-item'
            }`}
          >
            <Zap className="h-3.5 w-3.5" strokeWidth={1.75} />
            极简速刷
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const nextOrder =
                (settings.newWordOrder ?? 'random') === 'random' ? 'sequential' : 'random';
              updateSettings({ newWordOrder: nextOrder });
              showToast(
                nextOrder === 'random'
                  ? '已切换为新词乱序出词'
                  : '已切换为按词书原顺序出词',
                'info'
              );
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              (settings.newWordOrder ?? 'random') === 'random'
                ? 'bg-[#0071E3]/[0.1] text-[#0071E3] hover:bg-[#0071E3]/[0.15] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                : 'bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F] dark:bg-white/[0.09] dark:text-[#98989D] dark:hover:text-white'
            }`}
            title="切换新词出词顺序：乱序 / 顺序"
          >
            {(settings.newWordOrder ?? 'random') === 'random' ? (
              <Shuffle className="h-3.5 w-3.5" strokeWidth={1.75} />
            ) : (
              <ListOrdered className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            {(settings.newWordOrder ?? 'random') === 'random' ? '乱序' : '顺序'}
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ blindListenFirst: !settings.blindListenFirst })}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              settings.blindListenFirst
                ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                : 'bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F] dark:bg-white/[0.09] dark:text-[#98989D] dark:hover:text-white'
            }`}
            title="先听发音回忆单词，翻卡后再显示拼写"
          >
            {settings.blindListenFirst ? (
              <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
            ) : (
              <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            先听后看
          </button>
          <button
            type="button"
            onClick={() =>
              updateSettings({ accent: settings.accent === 'us' ? 'uk' : 'us' })
            }
            className="rounded-full bg-black/[0.05] px-3 py-1.5 font-mono text-xs font-semibold uppercase text-[#1D1D1F] transition hover:bg-black/[0.08] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
          >
            {settings.accent === 'us' ? 'US' : 'UK'}
          </button>
        </div>
      </div>

      {/* Apple Thin Progress Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-[#86868B]">
          <span className="font-mono tabular-nums">
            <strong className="text-[#1D1D1F] dark:text-white">{currentIndex + 1}</strong> /{' '}
            {queue.length}
          </span>
          <div className="flex items-center gap-2">
            {currentItem.kind !== 'card' && (
              <span className="rounded-full bg-[#FF9500]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#B25E00] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]">
                本轮强化
              </span>
            )}
            {currentProgress?.isLeech && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FF3B30]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#D70015] dark:bg-[#FF453A]/20 dark:text-[#FF6961]">
                <AlertTriangle className="h-3 w-3" />
                薄弱词
              </span>
            )}
            <span className="text-[11px] text-[#86868B]">
              {currentItem.isNew ? '新词' : '到期复习'}
            </span>
          </div>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-[#0071E3] transition-all duration-300 dark:bg-[#0A84FF]"
            style={{ width: `${Math.max(3, progressPct)}%` }}
          />
        </div>
      </div>

      {/* Mode 1: Minimalist Active Recall Card */}
      {currentItem.kind === 'card' && (
        <div className="surface-card animate-fade-up overflow-hidden">
          <div className="p-6 sm:p-9">
            <div className="flex flex-col items-center text-center">
              {settings.blindListenFirst && !revealed ? (
                <button
                  type="button"
                  onClick={handlePlayWord}
                  className="my-4 flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-neutral-300 bg-paper-50 px-10 py-6 text-neutral-600 transition hover:border-neutral-400 hover:text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900/50 dark:text-neutral-300"
                >
                  <Ear className="h-8 w-8" strokeWidth={1.6} />
                  <span className="text-xs font-medium">先听发音回忆 · 点击重听</span>
                </button>
              ) : (
                <h1 className="text-3xl font-bold tracking-tight text-neutral-950 dark:text-white sm:text-4xl">
                  {currentItem.word.word}
                </h1>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {(currentItem.word.phoneticUs || currentItem.word.phoneticUk) && (
                  <span className="font-mono text-sm text-neutral-400">
                    {settings.accent === 'uk'
                      ? currentItem.word.phoneticUk || currentItem.word.phoneticUs
                      : currentItem.word.phoneticUs || currentItem.word.phoneticUk}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handlePlayWord}
                  className="inline-flex items-center gap-1 rounded-full bg-[#0071E3]/[0.08] px-3 py-1 text-xs font-medium text-[#0071E3] transition hover:bg-[#0071E3]/[0.14] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]"
                >
                  <Volume2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  朗读
                </button>
              </div>
            </div>

            {!revealed ? (
              <div className="mt-10 flex flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="btn-primary w-full max-w-xs py-3"
                >
                  显示释义
                </button>
                <span className="hidden items-center gap-1.5 text-[11px] text-neutral-400 sm:inline-flex">
                  <Keyboard className="h-3 w-3" />
                  空格翻面 · 1–4 评分 · R 重听
                </span>
              </div>
            ) : (
              <div className="mt-7 animate-fade-up space-y-5 border-t border-neutral-100 pt-6 dark:border-neutral-800/80">
                {/* Meanings */}
                <div className="space-y-2">
                  {currentItem.word.meanings.map((m, idx) => (
                    <div key={idx} className="flex items-baseline gap-2.5">
                      {m.pos && (
                        <span className="rounded bg-paper-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                          {m.pos}
                        </span>
                      )}
                      <div>
                        <span className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                          {m.zh}
                        </span>
                        {m.en && (
                          <p className="mt-0.5 text-xs text-neutral-400">{m.en}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Calm Mnemonic Note */}
                {currentItem.word.mnemonic ? (
                  <div className="surface-subtle p-3.5">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-neutral-500">
                      <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                      词根与助记
                    </div>
                    <p className="text-sm text-neutral-800 dark:text-neutral-200">
                      {currentItem.word.mnemonic}
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleAiEnrichWord()}
                    disabled={enrichingMnemonic}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 underline underline-offset-4 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {enrichingMnemonic ? '正在补充助记与例句…' : '补充词根助记与例句'}
                  </button>
                )}

                {/* Collocations */}
                {currentItem.word.collocations && currentItem.word.collocations.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-neutral-400">常见搭配</div>
                    <div className="flex flex-wrap gap-1.5">
                      {currentItem.word.collocations.map((col, idx) => (
                        <span
                          key={idx}
                          className="rounded-lg border border-neutral-200/80 bg-paper-50 px-2.5 py-1 text-xs text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
                        >
                          {col}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Examples */}
                {currentItem.word.examples.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-medium text-neutral-400">
                      例句（点击任意单词查词 · 点喇叭朗读整句）
                    </div>
                    {currentItem.word.examples.map((ex, idx) => (
                      <div key={idx} className="surface-subtle p-3.5 text-left">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-serif text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-100">
                            <ClickableText text={ex.en} contextSentence={ex.en} />
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void playSentenceAudio({
                                text: ex.en,
                                accent: settings.accent,
                                rate: settings.speechRate,
                                cloudTts: settings.cloudTts,
                              })
                            }
                            className="mt-0.5 shrink-0 rounded-full p-1 text-neutral-400 transition hover:bg-black/[0.05] hover:text-[#0071E3] dark:hover:bg-white/[0.08] dark:hover:text-[#0A84FF]"
                            title="朗读整句"
                          >
                            <Volume2 className="h-4 w-4" strokeWidth={1.75} />
                          </button>
                        </div>
                        {ex.zh && (
                          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                            {ex.zh}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Minimal 4-Level Rating Bar */}
                <div className="pt-2">
                  <div className="grid grid-cols-4 gap-2">
                    {RATING_META.map((item) => {
                      const previewCard = ratingPreviews?.[item.rating];
                      const nextLabel = previewCard ? formatIntervalZh(previewCard.due) : '';
                      return (
                        <button
                          key={item.rating}
                          type="button"
                          onClick={() => void handleRateCard(item.rating)}
                          className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 transition active:scale-[0.98] ${item.style}`}
                        >
                          <span className="text-sm font-semibold">{item.label}</span>
                          <span className="mt-0.5 font-mono text-[10px] opacity-70">
                            {nextLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode 2: Choice Reinforcement */}
      {currentItem.kind === 'quiz_choice' && (
        <div className="surface-card animate-fade-up p-6 sm:p-8">
          <div className="text-center">
            <span className="inline-block rounded-md bg-paper-100 px-2.5 py-1 text-[11px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
              本轮强化 · 选择释义
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight">{currentItem.word.word}</h2>
            <button
              type="button"
              onClick={handlePlayWord}
              className="mt-2 inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
            >
              <Volume2 className="h-3.5 w-3.5" />
              朗读
            </button>
          </div>

          <div className="mt-6 space-y-2">
            {choiceOptions.map((opt) => {
              const isSelected = selectedChoice === opt.wordKey;
              let cls =
                'border-neutral-200 bg-white hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#141416] dark:hover:border-neutral-600';
              if (selectedChoice !== null) {
                if (opt.isCorrect) {
                  cls =
                    'border-emerald-500 bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200';
                } else if (isSelected) {
                  cls =
                    'border-rose-500 bg-rose-50/70 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200';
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
              <div className="mt-4 flex items-center justify-between rounded-xl bg-rose-50/80 px-4 py-3 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                <span>已重新排入队列稍后再测一次。</span>
                <button
                  type="button"
                  onClick={() => setCurrentIndex((idx) => idx + 1)}
                  className="font-semibold underline"
                >
                  继续 →
                </button>
              </div>
            )}
        </div>
      )}

      {/* Mode 3: Spelling Reinforcement */}
      {currentItem.kind === 'quiz_spelling' && (
        <div className="surface-card animate-fade-up p-6 sm:p-8">
          <div className="text-center">
            <span className="inline-block rounded-md bg-paper-100 px-2.5 py-1 text-[11px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
              本轮强化 · 拼写回忆
            </span>
            <p className="mt-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
              {currentItem.word.meanings
                .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.zh}`)
                .join('；')}
            </p>
            <div className="mt-2 flex items-center justify-center gap-3 text-xs text-neutral-400">
              <button
                type="button"
                onClick={handlePlayWord}
                className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-paper-50 px-2.5 py-1 text-neutral-600 hover:text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
              >
                <Volume2 className="h-3.5 w-3.5" />
                听发音
              </button>
              <span className="font-mono">
                {currentItem.word.word[0]}
                {'_'.repeat(Math.max(1, currentItem.word.word.length - 1))} ({currentItem.word.word.length})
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
              placeholder="输入完整拼写后回车…"
              className="input-field py-3 text-center font-mono text-lg tracking-wide"
            />
            <div className="flex gap-2">
              <button type="submit" className="btn-primary flex-1 py-2.5">
                核对
              </button>
              {spellingFeedback === 'wrong' && (
                <button
                  type="button"
                  onClick={() => setCurrentIndex((idx) => idx + 1)}
                  className="btn-secondary"
                >
                  继续
                </button>
              )}
            </div>
          </form>

          {spellingFeedback === 'correct' && (
            <p className="mt-3 text-center text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              拼写正确
            </p>
          )}
          {spellingFeedback === 'wrong' && (
            <div className="mt-3 rounded-xl bg-rose-50/70 p-3 text-center text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              正确拼写：<strong className="font-mono text-sm">{currentItem.word.word}</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
