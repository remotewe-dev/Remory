import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  Ear,
  Eye,
  EyeOff,
  Feather,
  Keyboard,
  Lightbulb,
  ListOrdered,
  Loader2,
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
import {
  recordReinforcementPass,
  recordWeaknessFromDrills,
  recordWordReview,
} from '../db/studyActions';
import {
  playSentenceAudio,
  playWordAudio,
  preloadWordAudio,
  stopAllAudio,
  unlockAudioPlayback,
} from '../engine/audio';
import { scheduleAutoSync } from '../engine/cloudSync';
import { buildDailyStudyPlan, createEmptyCard, isWeakWordProgress, previewRatings } from '../engine/fsrs';
import {
  advanceQueueAfterCardRating,
  advanceQueueAfterQuizPass,
  buildMultipleChoiceOptions,
  createInitialStudyQueue,
  formatWordFullMeaning,
  formatWordPosLabel,
  reinsertFailedQuiz,
  removeRemainingRetriesForWord,
  type QuizChoiceOption,
  type StudyQueueItem,
} from '../engine/sessionQueue';
import {
  clearStudySessionCheckpoint,
  loadStudySessionCheckpoint,
  saveStudySessionCheckpoint,
  type StudySessionMatchCriteria,
} from '../engine/studySessionStorage';
import { hydrateWordPos } from '../engine/wordLookup';
import { enrichSingleWordMnemonic, generateWordMnemonicOnly, isAiConfigured } from '../ai/client';
import { MNEMONIC_STYLE_LABELS, MNEMONIC_STYLE_ORDER } from '../ai/prompts';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { FsrsRating, MnemonicStyle, StudyMixMode, UserWordProgress, WordItem } from '../types';
import { formatIntervalZh, getLocalDateKey } from '../utils/date';

const STUDY_MIX_META: Record<StudyMixMode, { short: string; toast: string }> = {
  mixed: { short: '混合', toast: '已切换为：新词与复习穿插学习' },
  new_first: { short: '先新词', toast: '已切换为：先学新词，再做复习' },
  review_first: { short: '先复习', toast: '已切换为：先做复习，再学新词' },
};

const STUDY_MIX_CYCLE: StudyMixMode[] = ['mixed', 'new_first', 'review_first'];

const RATING_META: Array<{
  rating: FsrsRating;
  label: string;
  keyHint: string;
  style: string;
}> = [
  {
    rating: 1,
    label: '不认识',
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

function PassDots({
  total,
  passed,
  justLitIndex,
}: {
  total: number;
  passed: number;
  justLitIndex?: number;
}) {
  if (total <= 0) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5"
      aria-label={`本轮过关进度 ${passed}/${total}`}
    >
      {Array.from({ length: total }).map((_, idx) => {
        const isLit = idx < passed;
        const isJustLit = isLit && justLitIndex === idx;
        return (
          <span
            key={idx}
            className={`h-2.5 w-2.5 rounded-full transition-all duration-300 ${
              isLit
                ? `bg-[#34C759] dark:bg-[#30D158] ${isJustLit ? 'animate-pass-dot-pop' : ''}`
                : 'border-[1.5px] border-black/20 bg-transparent dark:border-white/25'
            }`}
          />
        );
      })}
    </span>
  );
}

export function StudyPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { navigate, showToast } = useAppStore();

  const [loading, setLoading] = useState(true);
  const [bookWords, setBookWords] = useState<WordItem[]>([]);
  const [progressMap, setProgressMap] = useState<Map<string, UserWordProgress>>(new Map());
  const [queue, setQueue] = useState<StudyQueueItem[]>([]);
  const [sessionId, setSessionId] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [pendingRating, setPendingRating] = useState<FsrsRating | null>(null);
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
  const [lastWrongSpelling, setLastWrongSpelling] = useState<string | null>(null);
  const [inputShaking, setInputShaking] = useState(false);
  const [enrichingWordIds, setEnrichingWordIds] = useState<string[]>([]);
  const [enrichErrorWordId, setEnrichErrorWordId] = useState<string | null>(null);
  const [postSessionPendingDueCount, setPostSessionPendingDueCount] = useState(0);

  const cardStartTimeRef = useRef<number>(Date.now());
  const submittingRef = useRef(false);
  const completingFinalCardRef = useRef(false);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const shakeTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const spellingInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightEnrichIdsRef = useRef<Set<string>>(new Set());
  const seenMnemonicsByWordRef = useRef<Map<string, string[]>>(new Map());
  const queueRef = useRef<StudyQueueItem[]>([]);
  const bookWordsRef = useRef<WordItem[]>([]);
  const currentIndexRef = useRef<number>(0);
  const sessionCriteriaRef = useRef<StudySessionMatchCriteria | null>(null);

  queueRef.current = queue;
  bookWordsRef.current = bookWords;
  currentIndexRef.current = currentIndex;

  const clearAutoAdvanceTimer = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      globalThis.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  const clearShakeTimer = useCallback(() => {
    if (shakeTimerRef.current !== null) {
      globalThis.clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = null;
    }
  }, []);

  const triggerSpellingShake = useCallback(() => {
    clearShakeTimer();
    setInputShaking(false);
    globalThis.requestAnimationFrame(() => {
      setInputShaking(true);
      shakeTimerRef.current = globalThis.setTimeout(() => {
        setInputShaking(false);
        shakeTimerRef.current = null;
      }, 360);
    });
  }, [clearShakeTimer]);

  const loadStudySession = useCallback(
    async (extraPracticeBatch: boolean = false) => {
      setLoading(true);
      clearAutoAdvanceTimer();
      stopAllAudio();
      try {
        await ensureWordbookLoaded(settings.activeWordbookId);
        const words = await db.words
          .where('wordbookId')
          .equals(settings.activeWordbookId)
          .sortBy('frequencyRank');
        const allProgress = await db.userWordProgress.toArray();
        const pMap = new Map(allProgress.map((p) => [p.wordKey, p]));
        const todayKey = getLocalDateKey();
        const todayLog = await db.dailyLogs.get(todayKey);
        const mixMode: StudyMixMode = settings.studyMixMode ?? 'mixed';
        const newWordOrder = settings.newWordOrder ?? 'random';
        const criteria: StudySessionMatchCriteria = {
          date: todayKey,
          wordbookId: settings.activeWordbookId,
          mixMode,
          newWordOrder,
          reviewOnlyMode: settings.reviewOnlyMode,
        };
        sessionCriteriaRef.current = criteria;

        const plan = buildDailyStudyPlan({
          bookWords: words,
          progressMap: pMap,
          todayLog,
          dailyNewWords: extraPracticeBatch
            ? (todayLog?.newLearnedWords.length ?? 0) + 10
            : settings.dailyNewWords,
          dailyReviewCap: settings.dailyReviewCap,
          reviewOnlyMode: extraPracticeBatch ? false : settings.reviewOnlyMode,
          newWordOrder,
        });

        setBookWords(words);
        setProgressMap(pMap);

        const restored = extraPracticeBatch
          ? null
          : loadStudySessionCheckpoint({
              criteria,
              bookWords: words,
              extraPlanDueReviews: plan.dueReviews,
              extraPlanNewWords: plan.newWords,
            });

        if (restored) {
          setQueue(restored.queue);
          setCurrentIndex(restored.currentIndex);
          setSessionStats(restored.sessionStats);
          if (restored.currentIndex > 0) {
            showToast(
              `已接续上次进度（第 ${restored.currentIndex + 1} / ${restored.queue.length} 词）`,
              'info'
            );
          }
        } else {
          clearStudySessionCheckpoint({ onlyIfActive: true });
          const freshQueue = createInitialStudyQueue(plan.dueReviews, plan.newWords, mixMode);
          setQueue(freshQueue);
          setCurrentIndex(0);
          setSessionStats({
            reviewed: 0,
            newLearned: 0,
            reinforced: 0,
            weakFlagged: 0,
          });
        }

        completingFinalCardRef.current = false;
        setSessionId((n) => n + 1);
        setPostSessionPendingDueCount(0);
        setRevealed(false);
        setPendingRating(null);
        setSelectedChoice(null);
        setSpellingInput('');
        setSpellingFeedback('idle');
        submittingRef.current = false;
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
      settings.studyMixMode,
      showToast,
      clearAutoAdvanceTimer,
    ]
  );

  useEffect(() => {
    void loadStudySession(false);
    return () => {
      clearAutoAdvanceTimer();
      clearShakeTimer();
      stopAllAudio();
    };
  }, [loadStudySession, clearAutoAdvanceTimer, clearShakeTimer]);

  // Persist in-progress queue & index so exiting mid-session always resumes right where you left off
  useEffect(() => {
    if (loading || !sessionCriteriaRef.current) return;
    if (queue.length === 0) {
      clearStudySessionCheckpoint({ onlyIfActive: true });
      return;
    }
    if (completingFinalCardRef.current || currentIndex >= queue.length) {
      clearStudySessionCheckpoint();
      scheduleAutoSync(1200);
      return;
    }
    saveStudySessionCheckpoint({
      criteria: sessionCriteriaRef.current,
      queue,
      currentIndex,
      sessionStats,
    });
  }, [loading, queue, currentIndex, sessionStats]);

  const currentItem = queue[currentIndex];
  const currentUid = currentItem?.uid ?? null;
  const isFinished = !loading && queue.length > 0 && currentIndex >= queue.length;
  const isEmptyPlan = !loading && queue.length === 0;

  // Check after finishing a batch whether cloud sync or a wordbook change left due reviews pending
  useEffect(() => {
    if (!isFinished) {
      setPostSessionPendingDueCount(0);
      return;
    }
    let active = true;
    const checkPendingDue = async () => {
      try {
        const allProgress = await db.userWordProgress.toArray();
        const pMap = new Map(allProgress.map((p) => [p.wordKey, p]));
        const todayLog = await db.dailyLogs.get(getLocalDateKey());
        const remainingPlan = buildDailyStudyPlan({
          bookWords: bookWordsRef.current,
          progressMap: pMap,
          todayLog,
          dailyNewWords: settings.dailyNewWords,
          dailyReviewCap: settings.dailyReviewCap,
          reviewOnlyMode: settings.reviewOnlyMode,
          newWordOrder: settings.newWordOrder ?? 'random',
        });
        if (active) {
          setPostSessionPendingDueCount(remainingPlan.dueReviews.length);
        }
      } catch {
        // Non-critical check
      }
    };
    void checkPendingDue();
    return () => {
      active = false;
    };
  }, [
    isFinished,
    settings.dailyNewWords,
    settings.dailyReviewCap,
    settings.reviewOnlyMode,
    settings.newWordOrder,
  ]);

  // Trigger ONLY when advancing to a different card/quiz (sessionId or currentUid changes),
  // NEVER when queue mutates in place (e.g. re-queuing a failed quiz or enriching mnemonic).
  useEffect(() => {
    if (!currentUid) return;
    const idx = currentIndexRef.current;
    const item = queueRef.current[idx];
    if (!item || item.uid !== currentUid) return;

    let active = true;
    cardStartTimeRef.current = Date.now();
    setRevealed(false);
    setPendingRating(null);
    setSelectedChoice(null);
    setSpellingInput('');
    setSpellingFeedback('idle');
    setLastWrongSpelling(null);
    setInputShaking(false);

    const wordsToHydrate: WordItem[] = [];
    if (item.word.meanings.every((m) => !m.pos?.trim())) {
      wordsToHydrate.push(item.word);
    }

    if (item.kind === 'quiz_choice') {
      const builtOpts = buildMultipleChoiceOptions(item.word, bookWordsRef.current);
      setChoiceOptions(builtOpts);
      for (const opt of builtOpts) {
        if (opt.posLabel || opt.wordKey === item.word.wordKey) continue;
        const found = bookWordsRef.current.find((w) => w.wordKey === opt.wordKey);
        if (found && found.meanings.every((m) => !m.pos?.trim())) {
          wordsToHydrate.push(found);
        }
      }
    }

    if (wordsToHydrate.length > 0) {
      void Promise.all(wordsToHydrate.map((w) => hydrateWordPos(w))).then((hydratedList) => {
        const updatedMap = new Map<string, WordItem>();
        for (const updated of hydratedList) {
          if (updated) updatedMap.set(updated.wordKey, updated);
        }
        if (updatedMap.size === 0) return;

        bookWordsRef.current = bookWordsRef.current.map((w) => updatedMap.get(w.wordKey) ?? w);
        setQueue((prev) =>
          prev.map((q) => {
            const hit = updatedMap.get(q.word.wordKey);
            return hit ? { ...q, word: { ...q.word, meanings: hit.meanings } } : q;
          })
        );

        if (active && item.kind === 'quiz_choice') {
          setChoiceOptions((prev) =>
            prev.map((opt) => {
              const hit = updatedMap.get(opt.wordKey);
              if (!hit) return opt;
              return {
                ...opt,
                posLabel: formatWordPosLabel(hit) || opt.posLabel,
                fullMeaning: formatWordFullMeaning(hit) || opt.fullMeaning,
              };
            })
          );
        }
      });
    }

    if (settings.autoPlayPronunciation) {
      void playWordAudio({
        word: item.word.word,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });
    }

    // Preload next card's audio so the next word sounds instant
    const nextItem = queueRef.current[idx + 1];
    if (nextItem) {
      preloadWordAudio(nextItem.word.word, settings.accent);
    }

    return () => {
      active = false;
    };
  }, [
    sessionId,
    currentUid,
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
      if (!currentItem || currentItem.kind !== 'card' || submittingRef.current) return;
      submittingRef.current = true;
      unlockAudioPlayback();
      const elapsedSec = Math.max(1, (Date.now() - cardStartTimeRef.current) / 1000);

      try {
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
        // Synchronously reset card UI state BEFORE incrementing index so next card never flashes revealed
        setRevealed(false);
        setPendingRating(null);
        setSelectedChoice(null);
        setSpellingInput('');
        setSpellingFeedback('idle');
        setLastWrongSpelling(null);
        setInputShaking(false);
        setQueue(nextQueue);
        setCurrentIndex((idx) => idx + 1);
      } finally {
        submittingRef.current = false;
      }
    },
    [currentItem, currentIndex, queue, settings.studyMode]
  );

  const enrichWordInPlace = useCallback(
    async (
      targetWord: WordItem,
      options: { silent?: boolean; forceRefresh?: boolean } = {}
    ) => {
      if (inFlightEnrichIdsRef.current.has(targetWord.id)) return;
      if (!isAiConfigured(settings.ai)) {
        if (!options.silent) {
          showToast('请先在「设置」中启用内置免费 AI 或填入模型 API Key', 'error');
        }
        return;
      }

      inFlightEnrichIdsRef.current.add(targetWord.id);
      setEnrichingWordIds((prev) => (prev.includes(targetWord.id) ? prev : [...prev, targetWord.id]));
      setEnrichErrorWordId((prev) => (prev === targetWord.id ? null : prev));

      try {
        const enriched = await enrichSingleWordMnemonic(settings.ai, targetWord);
        const hasNewContent = Boolean(
          enriched.mnemonic?.trim() ||
            enriched.exampleEn?.trim() ||
            enriched.collocations.length > 0
        );
        if (!hasNewContent) {
          throw new Error('模型未返回有效助记与例句，请重试');
        }

        const latestWord = (await db.words.get(targetWord.id).catch(() => undefined)) ?? targetWord;
        const nextMeanings =
          enriched.pos?.trim() && latestWord.meanings.every((m) => !m.pos?.trim())
            ? latestWord.meanings.map((m, idx) =>
                idx === 0 ? { ...m, pos: enriched.pos.trim() } : m
              )
            : latestWord.meanings;

        const incomingMnemonic = enriched.mnemonic?.trim();
        const shouldReplaceMnemonic =
          Boolean(incomingMnemonic) &&
          (options.forceRefresh ||
            !latestWord.mnemonic?.trim() ||
            !/[\u4e00-\u9fa5]/.test(latestWord.mnemonic));

        const updatedWord: WordItem = {
          ...latestWord,
          meanings: nextMeanings,
          mnemonic: shouldReplaceMnemonic ? incomingMnemonic : latestWord.mnemonic,
          mnemonicStyle: shouldReplaceMnemonic
            ? 'root'
            : latestWord.mnemonicStyle,
          collocations:
            enriched.collocations.length > 0 &&
            (options.forceRefresh || !latestWord.collocations?.length)
              ? enriched.collocations
              : latestWord.collocations,
          examples:
            enriched.exampleEn?.trim() &&
            (options.forceRefresh || latestWord.examples.length === 0)
              ? [{ en: enriched.exampleEn.trim(), zh: enriched.exampleZh?.trim() || '' }]
              : latestWord.examples,
        };

        await db.words.put(updatedWord);
        bookWordsRef.current = bookWordsRef.current.map((w) =>
          w.id === updatedWord.id ? updatedWord : w
        );
        setQueue((prev) =>
          prev.map((q) => (q.word.id === updatedWord.id ? { ...q, word: updatedWord } : q))
        );
        if (!options.silent) {
          showToast('已更新中文词根助记与例句', 'success');
        }
      } catch (err) {
        setEnrichErrorWordId(targetWord.id);
        if (!options.silent) {
          showToast(err instanceof Error ? err.message : '助记生成失败，请稍后重试', 'error');
        }
      } finally {
        inFlightEnrichIdsRef.current.delete(targetWord.id);
        setEnrichingWordIds((prev) => prev.filter((id) => id !== targetWord.id));
      }
    },
    [settings.ai, showToast]
  );

  const handleSwitchMnemonicStyle = useCallback(
    async (targetWord: WordItem) => {
      if (inFlightEnrichIdsRef.current.has(targetWord.id)) return;
      if (!isAiConfigured(settings.ai)) {
        showToast('请先在「设置」中启用内置免费 AI 或填入模型 API Key', 'error');
        return;
      }

      const currentStyle: MnemonicStyle = targetWord.mnemonicStyle ?? 'root';
      const curIdx = MNEMONIC_STYLE_ORDER.indexOf(currentStyle);
      const nextStyle = MNEMONIC_STYLE_ORDER[(curIdx + 1) % MNEMONIC_STYLE_ORDER.length];

      const prevList = seenMnemonicsByWordRef.current.get(targetWord.id) ?? [];
      const currentText = targetWord.mnemonic?.trim();
      const history =
        currentText && !prevList.includes(currentText) ? [...prevList, currentText] : prevList;
      seenMnemonicsByWordRef.current.set(targetWord.id, history.slice(-6));

      inFlightEnrichIdsRef.current.add(targetWord.id);
      setEnrichingWordIds((prev) => (prev.includes(targetWord.id) ? prev : [...prev, targetWord.id]));

      try {
        const nextMnemonic = await generateWordMnemonicOnly(settings.ai, targetWord, {
          style: nextStyle,
          previousMnemonics: history,
        });

        seenMnemonicsByWordRef.current.set(
          targetWord.id,
          Array.from(new Set([...history, nextMnemonic])).slice(-6)
        );

        const latestWord = (await db.words.get(targetWord.id).catch(() => undefined)) ?? targetWord;
        const updatedWord: WordItem = {
          ...latestWord,
          mnemonic: nextMnemonic,
          mnemonicStyle: nextStyle,
        };

        await db.words.put(updatedWord);
        bookWordsRef.current = bookWordsRef.current.map((w) =>
          w.id === updatedWord.id ? updatedWord : w
        );
        setQueue((prev) =>
          prev.map((q) => (q.word.id === updatedWord.id ? { ...q, word: updatedWord } : q))
        );
        showToast(`已切换为「${MNEMONIC_STYLE_LABELS[nextStyle]}」记法`, 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '换一种记法失败，请稍后重试', 'error');
      } finally {
        inFlightEnrichIdsRef.current.delete(targetWord.id);
        setEnrichingWordIds((prev) => prev.filter((id) => id !== targetWord.id));
      }
    },
    [settings.ai, showToast]
  );

  const handleFrontRatingClick = useCallback(
    (rating: FsrsRating) => {
      if (!currentItem || currentItem.kind !== 'card') return;
      unlockAudioPlayback();
      // Always reveal meaning/examples first (even for 熟悉) so you can verify
      // you didn't confuse similar words before locking in a long FSRS interval.
      setPendingRating(rating);
      setRevealed(true);
      // Replay word pronunciation as meaning reveals to reinforce sound-spelling-meaning binding
      if (settings.autoPlayPronunciation) {
        handlePlayWord();
      }

      // Auto-enrich missing (or English-only) mnemonic & example quietly when learner clicks 不认识 or 模糊
      const needsChineseMnemonic =
        !currentItem.word.mnemonic?.trim() || !/[\u4e00-\u9fa5]/.test(currentItem.word.mnemonic);
      if (
        (rating === 1 || rating === 2) &&
        isAiConfigured(settings.ai) &&
        (needsChineseMnemonic || currentItem.word.examples.length === 0)
      ) {
        void enrichWordInPlace(currentItem.word, { silent: true });
      }
    },
    [currentItem, settings.ai, settings.autoPlayPronunciation, enrichWordInPlace, handlePlayWord]
  );

  const advanceCleanly = useCallback(() => {
    clearAutoAdvanceTimer();
    clearShakeTimer();
    unlockAudioPlayback();
    setRevealed(false);
    setPendingRating(null);
    setSelectedChoice(null);
    setSpellingInput('');
    setSpellingFeedback('idle');
    setLastWrongSpelling(null);
    setInputShaking(false);
    setCurrentIndex((idx) => idx + 1);
  }, [clearAutoAdvanceTimer, clearShakeTimer]);

  const applyQuizWeakness = useCallback((wordKey: string, delta: number = 1.0) => {
    void recordWeaknessFromDrills([wordKey], delta).then((updatedList) => {
      if (updatedList.length === 0) return;
      setProgressMap((prev) => {
        const next = new Map(prev);
        for (const item of updatedList) {
          next.set(item.wordKey, item);
        }
        return next;
      });
    });
  }, []);

  const handleSelectChoice = useCallback(
    (opt: QuizChoiceOption) => {
      if (selectedChoice !== null || !currentItem) return;
      unlockAudioPlayback();
      setSelectedChoice(opt.wordKey);
      if (opt.isCorrect) {
        const passRes = advanceQueueAfterQuizPass(queueRef.current, currentIndex);
        if (passRes.wordMasteredThisSession && currentIndex + 1 >= passRes.queue.length) {
          completingFinalCardRef.current = true;
          clearStudySessionCheckpoint();
          scheduleAutoSync(1200);
        }
        setQueue(passRes.queue);
        if (passRes.wordMasteredThisSession) {
          setSessionStats((prev) => ({ ...prev, reinforced: prev.reinforced + 1 }));
          void recordReinforcementPass(currentItem.word.wordKey).then((updated) => {
            if (updated) {
              setProgressMap((prev) => {
                const next = new Map(prev);
                next.set(updated.wordKey, updated);
                return next;
              });
            }
          });
        }
        clearAutoAdvanceTimer();
        autoAdvanceTimerRef.current = globalThis.setTimeout(() => advanceCleanly(), 950);
      } else {
        setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
        applyQuizWeakness(currentItem.word.wordKey, 1.0);
      }
    },
    [selectedChoice, currentItem, currentIndex, clearAutoAdvanceTimer, advanceCleanly, applyQuizWeakness]
  );

  const handleChoiceUnknown = useCallback(() => {
    if (selectedChoice !== null || !currentItem) return;
    unlockAudioPlayback();
    setSelectedChoice('__unknown__');
    setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
    applyQuizWeakness(currentItem.word.wordKey, 1.0);
    handlePlayWord();
  }, [selectedChoice, currentItem, currentIndex, applyQuizWeakness, handlePlayWord]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentItem) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (currentItem.kind === 'card') {
        if (e.code === 'Space') {
          e.preventDefault();
          if (!revealed) {
            unlockAudioPlayback();
            setRevealed(true);
            if (settings.autoPlayPronunciation) {
              handlePlayWord();
            }
          } else if (pendingRating !== null) {
            void handleRateCard(pendingRating);
          }
        } else if (e.key === 'Enter' && revealed && pendingRating !== null) {
          e.preventDefault();
          void handleRateCard(pendingRating);
        } else if (e.key.toLowerCase() === 'r') {
          e.preventDefault();
          handlePlayWord();
        } else if (['1', '2', '3', '4'].includes(e.key)) {
          e.preventDefault();
          const r = Number(e.key) as FsrsRating;
          if (!revealed) {
            handleFrontRatingClick(r);
          } else {
            void handleRateCard(r);
          }
        }
        return;
      }

      if (currentItem.kind === 'quiz_choice') {
        if (e.key.toLowerCase() === 'r') {
          e.preventDefault();
          handlePlayWord();
        } else if (selectedChoice === null && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = choiceOptions[Number(e.key) - 1];
          if (opt) {
            e.preventDefault();
            handleSelectChoice(opt);
          }
        } else if (selectedChoice === null && e.key === '5') {
          e.preventDefault();
          handleChoiceUnknown();
        } else if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          if (selectedChoice !== null) {
            advanceCleanly();
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentItem,
    revealed,
    pendingRating,
    selectedChoice,
    choiceOptions,
    settings.autoPlayPronunciation,
    handlePlayWord,
    handleRateCard,
    handleFrontRatingClick,
    handleSelectChoice,
    handleChoiceUnknown,
    advanceCleanly,
  ]);

  const handleCheckSpelling = (e: FormEvent) => {
    e.preventDefault();
    if (!currentItem || spellingFeedback === 'correct') return;
    const rawTyped = spellingInput.trim();
    const actual = rawTyped.toLowerCase();
    if (!actual) {
      spellingInputRef.current?.focus();
      return;
    }

    unlockAudioPlayback();
    const expected = currentItem.word.word.trim().toLowerCase();
    if (actual === expected) {
      setLastWrongSpelling(null);
      setInputShaking(false);
      setSpellingFeedback('correct');
      const passRes = advanceQueueAfterQuizPass(queueRef.current, currentIndex);
      if (passRes.wordMasteredThisSession && currentIndex + 1 >= passRes.queue.length) {
        completingFinalCardRef.current = true;
        clearStudySessionCheckpoint();
        scheduleAutoSync(1200);
      }
      setQueue(passRes.queue);
      if (passRes.wordMasteredThisSession) {
        setSessionStats((prev) => ({ ...prev, reinforced: prev.reinforced + 1 }));
        void recordReinforcementPass(currentItem.word.wordKey).then((updated) => {
          if (updated) {
            setProgressMap((prev) => {
              const next = new Map(prev);
              next.set(updated.wordKey, updated);
              return next;
            });
          }
        });
      }
      clearAutoAdvanceTimer();
      autoAdvanceTimerRef.current = globalThis.setTimeout(() => advanceCleanly(), 800);
    } else {
      const isFirstMissOnThisCard = spellingFeedback !== 'wrong';
      setLastWrongSpelling(rawTyped);
      setSpellingInput('');
      setSpellingFeedback('wrong');
      triggerSpellingShake();
      setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
      if (isFirstMissOnThisCard) {
        applyQuizWeakness(currentItem.word.wordKey, 1.0);
      }
      handlePlayWord();
      spellingInputRef.current?.focus();
    }
  };

  const handleSpellingUnknown = () => {
    if (!currentItem || spellingFeedback !== 'idle') return;
    unlockAudioPlayback();
    setLastWrongSpelling(null);
    setSpellingInput('');
    setSpellingFeedback('wrong');
    setQueue((prev) => reinsertFailedQuiz(prev, currentIndex));
    applyQuizWeakness(currentItem.word.wordKey, 1.0);
    handlePlayWord();
    spellingInputRef.current?.focus();
  };

  const handleDeferToughWord = () => {
    if (!currentItem) return;
    const wordKey = currentItem.word.wordKey;
    setQueue((prev) => removeRemainingRetriesForWord(prev, currentIndex, wordKey));
    applyQuizWeakness(wordKey, 1.2);
    showToast('已标记为薄弱词，明天会重点安排复习', 'info');
    advanceCleanly();
  };

  const handleAiEnrichWord = () => {
    if (!currentItem) return;
    void enrichWordInPlace(currentItem.word, { silent: false });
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
            {isFinished
              ? postSessionPendingDueCount > 0
                ? '本轮已完成 · 还有到期旧词待复习'
                : '今日背词已完成'
              : '今日暂无待背单词'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-neutral-500 dark:text-neutral-400">
            {isFinished && postSessionPendingDueCount > 0
              ? `检测到有 ${postSessionPendingDueCount} 个前几天学过的到期旧词（来自云同步或跨词书共享进度），顺手复习完今天就 100% 达标。`
              : '趁记忆清晰，可将刚背的词生成语境短文，或可选进行一轮拼写默写巩固。'}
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
            {isFinished && postSessionPendingDueCount > 0 && (
              <button
                type="button"
                onClick={() => void loadStudySession(false)}
                className="btn-primary px-5 py-2.5"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                立即复习剩余 {postSessionPendingDueCount} 词
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('context')}
              className={
                isFinished && postSessionPendingDueCount > 0
                  ? 'btn-secondary px-5 py-2.5'
                  : 'btn-primary px-5 py-2.5'
              }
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

        <div className="flex flex-wrap items-center gap-1.5">
          {!settings.reviewOnlyMode && (
            <button
              type="button"
              onClick={() => {
                const currentMode: StudyMixMode = settings.studyMixMode ?? 'mixed';
                const nextMode =
                  STUDY_MIX_CYCLE[(STUDY_MIX_CYCLE.indexOf(currentMode) + 1) % STUDY_MIX_CYCLE.length];
                updateSettings({ studyMixMode: nextMode });
                showToast(STUDY_MIX_META[nextMode].toast, 'info');
              }}
              className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.08] dark:bg-white/[0.09] dark:text-[#F5F5F7] dark:hover:bg-white/[0.14]"
              title="切换每日顺序：混合穿插 / 先新词后复习 / 先复习后新词"
            >
              <ArrowUpDown className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#409CFF]" strokeWidth={1.75} />
              {STUDY_MIX_META[settings.studyMixMode ?? 'mixed'].short}
            </button>
          )}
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
            {isWeakWordProgress(currentProgress) && (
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
        <div key={currentItem.uid} className="surface-card animate-fade-up overflow-hidden">
          <div className="p-6 sm:p-9">
            {revealed &&
              settings.studyMode === 'scientific' &&
              (pendingRating === 1 || pendingRating === 2) && (
                <div className="mb-3 flex justify-center animate-fade-up">
                  <PassDots total={pendingRating === 1 ? 2 : 1} passed={0} />
                </div>
              )}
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
              <div className="mt-10 space-y-3">
                <p className="text-center text-xs text-[#86868B]">
                  先回忆中文意思，点击自评并核对释义
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {RATING_META.map((item) => (
                    <button
                      key={item.rating}
                      type="button"
                      onClick={() => handleFrontRatingClick(item.rating)}
                      className={`flex items-center justify-center rounded-xl border px-2 py-3 text-sm font-semibold transition active:scale-[0.98] ${item.style}`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="hidden justify-center sm:flex">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-[#86868B]">
                    <Keyboard className="h-3 w-3" />
                    1–4 自评核对 · 空格/回车确认下一个 · R 重听
                  </span>
                </div>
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
                {currentItem.word.mnemonic && (
                  <div className="surface-subtle animate-fade-up p-3.5">
                    <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-neutral-500">
                      <span className="inline-flex items-center gap-1.5">
                        <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                        助记 · {MNEMONIC_STYLE_LABELS[currentItem.word.mnemonicStyle ?? 'root']}
                      </span>
                      {isAiConfigured(settings.ai) && (
                        <button
                          type="button"
                          disabled={enrichingWordIds.includes(currentItem.word.id)}
                          onClick={() => void handleSwitchMnemonicStyle(currentItem.word)}
                          className="inline-flex items-center gap-1 text-[11px] text-[#86868B] transition hover:text-[#0071E3] disabled:opacity-50 dark:hover:text-[#409CFF]"
                          title="轮换：词根拆解 / 画面联想 / 熟词对比 / 谐音口诀（不影响下方搭配与例句）"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${
                              enrichingWordIds.includes(currentItem.word.id) ? 'animate-spin' : ''
                            }`}
                          />
                          {enrichingWordIds.includes(currentItem.word.id) ? '切换中…' : '换一种记法'}
                        </button>
                      )}
                    </div>
                    <p className="text-sm text-neutral-800 dark:text-neutral-200">
                      {currentItem.word.mnemonic}
                    </p>
                  </div>
                )}

                {(!currentItem.word.mnemonic || currentItem.word.examples.length === 0) && (
                  <div>
                    {enrichingWordIds.includes(currentItem.word.id) ? (
                      <div className="inline-flex items-center gap-2 rounded-full bg-[#0071E3]/[0.07] px-3 py-1.5 text-xs font-medium text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        正在补充词根助记与例句…
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleAiEnrichWord}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 underline underline-offset-4 hover:text-neutral-900 dark:hover:text-white"
                      >
                        <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                        {enrichErrorWordId === currentItem.word.id
                          ? '补充超时或失败 · 点此重试'
                          : '补充词根助记与例句'}
                      </button>
                    )}
                  </div>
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

                {/* Bottom Action Bar after Revealing Meaning */}
                <div className="pt-2">
                  {pendingRating !== null ? (() => {
                    const previewCard = ratingPreviews?.[pendingRating];
                    const nextIntervalLabel = previewCard ? formatIntervalZh(previewCard.due) : '';
                    const isPositiveSelfCheck = pendingRating === 3 || pendingRating === 4;
                    return (
                      <div className="space-y-2.5">
                        <div className="flex gap-2">
                          {isPositiveSelfCheck ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleRateCard(1)}
                                className="btn-secondary flex-1 py-3 text-xs text-[#D70015] dark:text-[#FF6961]"
                              >
                                记错了 · 标为不认识
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRateCard(pendingRating)}
                                className="btn-primary flex-[1.6] py-3 text-sm"
                              >
                                {pendingRating === 4 ? '确实熟悉' : '确认认识'} · 下一个
                                {nextIntervalLabel ? `（${nextIntervalLabel}）` : ''}
                                <ArrowRight className="h-4 w-4" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleRateCard(pendingRating)}
                              className="btn-primary w-full py-3 text-sm"
                            >
                              {pendingRating === 1 ? '记住了，下一个' : '看清楚了，下一个'}
                              <ArrowRight className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                        {!isPositiveSelfCheck && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => void handleRateCard(3)}
                              className="text-[11px] text-[#86868B] hover:text-[#0071E3] hover:underline dark:hover:text-[#0A84FF]"
                            >
                              点错了？其实认识，直接过
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })() : (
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
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode 2: Choice Reinforcement */}
      {currentItem.kind === 'quiz_choice' && (() => {
        const required = currentItem.requiredPasses ?? 2;
        const basePassed = currentItem.passCount ?? 0;
        const choiceIsCorrect =
          selectedChoice !== null &&
          Boolean(choiceOptions.find((o) => o.wordKey === selectedChoice)?.isCorrect);
        const selectedWrongOption =
          selectedChoice !== null && selectedChoice !== '__unknown__'
            ? choiceOptions.find((o) => o.wordKey === selectedChoice && !o.isCorrect)
            : undefined;
        const correctOption = choiceOptions.find((o) => o.isCorrect);
        const displayPassed = Math.min(required, basePassed + (choiceIsCorrect ? 1 : 0));
        const canDefer = (currentItem.missCount ?? 0) >= 2;
        return (
          <div key={currentItem.uid} className="surface-card animate-fade-up p-6 sm:p-8">
            <div className="text-center">
              <div className="inline-flex items-center gap-2 rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
                <span>选择释义</span>
                <PassDots
                  total={required}
                  passed={displayPassed}
                  justLitIndex={choiceIsCorrect ? displayPassed - 1 : undefined}
                />
              </div>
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
              {choiceOptions.map((opt, optIdx) => {
                const isSelected = selectedChoice === opt.wordKey;
                const answered = selectedChoice !== null;
                const showDetail = answered && (opt.isCorrect || isSelected);
                let cls =
                  'border-neutral-200 bg-white hover:border-neutral-400 dark:border-neutral-800 dark:bg-[#141416] dark:hover:border-neutral-600';
                if (answered) {
                  if (opt.isCorrect) {
                    cls =
                      'border-emerald-500 bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200';
                  } else if (isSelected) {
                    cls =
                      'border-rose-500 bg-rose-50/70 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200';
                  } else {
                    cls =
                      'border-neutral-200/70 bg-white/60 text-neutral-400 opacity-55 dark:border-neutral-800/70 dark:bg-[#141416]/60 dark:text-neutral-500';
                  }
                }
                return (
                  <button
                    key={opt.wordKey}
                    type="button"
                    onClick={() => handleSelectChoice(opt)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left text-sm font-medium transition ${cls}`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        className={`hidden h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold sm:inline-flex ${
                          answered
                            ? opt.isCorrect
                              ? 'bg-emerald-600/15 text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200'
                              : isSelected
                                ? 'bg-rose-600/15 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200'
                                : 'bg-black/[0.04] text-neutral-400 dark:bg-white/[0.06] dark:text-neutral-500'
                            : 'bg-black/[0.04] text-[#86868B] dark:bg-white/[0.08] dark:text-[#98989D]'
                        }`}
                      >
                        {optIdx + 1}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-1.5">
                        {showDetail && opt.posLabel && (
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                              opt.isCorrect
                                ? 'bg-emerald-600/15 text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200'
                                : 'bg-rose-600/15 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200'
                            }`}
                          >
                            {opt.posLabel}
                          </span>
                        )}
                        <span className="min-w-0 break-words">{opt.label}</span>
                      </span>
                    </span>
                    {showDetail && opt.wordText && (
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                          opt.isCorrect
                            ? 'bg-emerald-600/15 text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200'
                            : 'bg-rose-600/15 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200'
                        }`}
                      >
                        {opt.wordText}
                      </span>
                    )}
                  </button>
                );
              })}

              {selectedChoice === null && (
                <button
                  type="button"
                  onClick={handleChoiceUnknown}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-black/[0.12] bg-black/[0.02] p-3 text-center text-xs font-medium text-[#86868B] transition hover:border-[#FF3B30]/40 hover:bg-[#FF3B30]/[0.05] hover:text-[#D70015] dark:border-white/[0.12] dark:bg-white/[0.03] dark:text-[#98989D] dark:hover:border-[#FF453A]/40 dark:hover:text-[#FF6961]"
                >
                  <span className="hidden h-5 w-5 shrink-0 items-center justify-center rounded-md bg-black/[0.05] font-mono text-[11px] font-semibold text-[#86868B] dark:bg-white/[0.08] dark:text-[#98989D] sm:inline-flex">
                    5
                  </span>
                  <span>不认识 · 查看正确释义</span>
                </button>
              )}
            </div>

            {choiceIsCorrect && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 rounded-xl bg-[#34C759]/10 px-4 py-2 text-center text-xs font-semibold text-[#1E7E34] dark:bg-[#30D158]/15 dark:text-[#30D158]">
                <span>{displayPassed >= required ? '本轮已过关' : '答对了'}</span>
                <span className="opacity-40">·</span>
                <span className="font-mono">{currentItem.word.word}</span>
                {correctOption?.fullMeaning && (
                  <span className="font-normal opacity-90">{correctOption.fullMeaning}</span>
                )}
              </div>
            )}

            {selectedChoice !== null && !choiceIsCorrect && (
              <div className="mt-4 space-y-3 rounded-xl bg-[#FF3B30]/[0.07] p-4 text-xs dark:bg-[#FF453A]/15">
                <div className="space-y-1.5 rounded-lg bg-white/85 p-3 text-[#1D1D1F] dark:bg-[#1C1C1E]/85 dark:text-[#F5F5F7]">
                  <div className="flex flex-wrap items-baseline gap-1.5">
                    <span className="rounded bg-[#34C759]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]">
                      正确释义
                    </span>
                    <strong className="font-mono text-[13px]">{currentItem.word.word}</strong>
                    <span className="text-[#6E6E73] dark:text-[#D1D1D6]">
                      {correctOption?.fullMeaning ??
                        currentItem.word.meanings
                          .slice(0, 2)
                          .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.zh}`)
                          .join('；')}
                    </span>
                  </div>

                  {selectedWrongOption?.wordText && (
                    <div className="flex flex-wrap items-baseline gap-1.5 border-t border-black/[0.06] pt-1.5 dark:border-white/[0.08]">
                      <span className="rounded bg-[#FF3B30]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#D70015] dark:bg-[#FF453A]/20 dark:text-[#FF6961]">
                        你误选了
                      </span>
                      <span className="font-mono text-[13px] font-semibold text-[#1D1D1F] dark:text-white">
                        <ClickableText text={selectedWrongOption.wordText} />
                      </span>
                      <span className="text-[#6E6E73] dark:text-[#D1D1D6]">
                        {selectedWrongOption.fullMeaning}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void playWordAudio({
                            word: selectedWrongOption.wordText!,
                            accent: settings.accent,
                            rate: settings.speechRate,
                            cloudTts: settings.cloudTts,
                          })
                        }
                        className="inline-flex items-center rounded-full p-0.5 text-[#86868B] hover:text-[#0071E3] dark:hover:text-[#409CFF]"
                        title={`朗读 ${selectedWrongOption.wordText}`}
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {currentItem.word.examples[0] && (
                    <div className="border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
                      <div className="font-serif text-[13px]">{currentItem.word.examples[0].en}</div>
                      {currentItem.word.examples[0].zh && (
                        <div className="mt-0.5 text-[11px] text-[#86868B]">
                          {currentItem.word.examples[0].zh}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[#D70015] dark:text-[#FF6961]">
                  <span>
                    {selectedChoice === '__unknown__'
                      ? '没关系，隔几词再考一次。'
                      : '顺手把易混词也记住了，隔几词再考一次。'}
                  </span>
                  <div className="flex items-center gap-2">
                    {canDefer && (
                      <button
                        type="button"
                        onClick={handleDeferToughWord}
                        className="rounded-full px-2.5 py-1 text-[11px] font-medium text-[#86868B] hover:text-[#1D1D1F] hover:underline dark:hover:text-white"
                      >
                        先标记薄弱，明天再战
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={advanceCleanly}
                      className="btn-primary px-4 py-1.5 text-xs"
                    >
                      记住了，继续 →
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-4 hidden justify-center sm:flex">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[#86868B]">
                <Keyboard className="h-3 w-3" />
                1–4 选释义 · 5 不认识 · 空格/回车下一词 · R 重听
              </span>
            </div>
          </div>
        );
      })()}

      {/* Mode 3: Spelling Reinforcement */}
      {currentItem.kind === 'quiz_spelling' && (() => {
        const required = currentItem.requiredPasses ?? 1;
        const basePassed = currentItem.passCount ?? 0;
        const displayPassed = Math.min(
          required,
          basePassed + (spellingFeedback === 'correct' ? 1 : 0)
        );
        const canDefer = (currentItem.missCount ?? 0) >= 2;
        return (
          <div key={currentItem.uid} className="surface-card animate-fade-up p-6 sm:p-8">
            <div className="text-center">
              <div className="inline-flex items-center gap-2 rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
                <span>拼写</span>
                <PassDots
                  total={required}
                  passed={displayPassed}
                  justLitIndex={spellingFeedback === 'correct' ? displayPassed - 1 : undefined}
                />
              </div>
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
                ref={spellingInputRef}
                type="text"
                autoFocus
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={spellingInput}
                onChange={(e) => setSpellingInput(e.target.value)}
                placeholder={
                  spellingFeedback === 'wrong'
                    ? '已自动清空，直接重输正确拼写…'
                    : '输入完整拼写后回车…'
                }
                className={`input-field py-3 text-center font-mono text-lg tracking-wide ${
                  inputShaking
                    ? 'animate-input-shake border-[#FF3B30] focus:border-[#FF3B30] focus:ring-[#FF3B30]/20 dark:border-[#FF453A]'
                    : ''
                }`}
              />
              <div className="flex gap-2">
                {spellingFeedback === 'idle' && (
                  <button
                    type="button"
                    onClick={handleSpellingUnknown}
                    className="btn-secondary shrink-0 px-4 py-2.5 text-xs"
                  >
                    不认识
                  </button>
                )}
                <button type="submit" className="btn-primary flex-1 py-2.5">
                  核对
                </button>
                {spellingFeedback === 'wrong' && (
                  <button
                    type="button"
                    onClick={advanceCleanly}
                    className="btn-secondary"
                  >
                    继续
                  </button>
                )}
              </div>
            </form>

            {spellingFeedback === 'correct' && (
              <div className="mt-3 rounded-xl bg-[#34C759]/10 px-4 py-2 text-center text-xs font-semibold text-[#1E7E34] dark:bg-[#30D158]/15 dark:text-[#30D158]">
                {displayPassed >= required ? '拼写正确 · 已过关' : '拼写正确'}
              </div>
            )}
            {spellingFeedback === 'wrong' && (
              <div className="mt-3 space-y-2 rounded-xl bg-[#FF3B30]/[0.07] p-3.5 text-center text-xs text-[#D70015] dark:bg-[#FF453A]/15 dark:text-[#FF6961]">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {lastWrongSpelling && (
                    <>
                      <span className="font-mono text-sm line-through opacity-75">
                        {lastWrongSpelling}
                      </span>
                      <span className="text-[#86868B]">→</span>
                    </>
                  )}
                  <span className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                    正确拼写：
                    <strong className="font-mono text-sm text-[#1E7E34] dark:text-[#30D158]">
                      {currentItem.word.word}
                    </strong>
                  </span>
                </div>
                <div className="text-[11px] opacity-85">
                  已自动清空，可直接重拼加深印象，或点「继续」隔几词再考。
                </div>
                {canDefer && (
                  <button
                    type="button"
                    onClick={handleDeferToughWord}
                    className="text-[11px] font-medium text-[#86868B] underline hover:text-[#1D1D1F] dark:hover:text-white"
                  >
                    太难了？先标记薄弱，明天再战
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
