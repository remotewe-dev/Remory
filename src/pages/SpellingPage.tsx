import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlignLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Feather,
  HelpCircle,
  Layers,
  Lightbulb,
  Loader2,
  RotateCcw,
  Type,
  Volume2,
  XCircle,
} from 'lucide-react';
import { enrichWordBatch, isAiConfigured } from '../ai/client';
import { ClickableText } from '../components/WordLookup';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import { getTodayWordsForContext, recordWeaknessFromDrills } from '../db/studyActions';
import { playSentenceAudio, playWordAudio, stopAllAudio } from '../engine/audio';
import { isWeakWordProgress } from '../engine/fsrs';
import {
  buildSpellingQuestions,
  computeLetterDiff,
  getNextHintPrefix,
  isSpellingMatch,
  type SpellingMode,
  type SpellingQuestion,
} from '../engine/spelling';
import {
  useAppStore,
  useSettingsStore,
  type SpellingWordSource,
} from '../store/useSettingsStore';
import type { WordItem } from '../types';

type WordSource = SpellingWordSource;

const SOURCE_OPTIONS: Array<{ id: WordSource; label: string }> = [
  { id: 'today', label: '今日已背单词' },
  { id: 'weak', label: '薄弱词专攻' },
  { id: 'book', label: '词书随机 12 词' },
];

const MODE_OPTIONS: Array<{
  id: SpellingMode;
  label: string;
  desc: string;
  icon: typeof Layers;
}> = [
  { id: 'mixed', label: '智能混合', desc: '句子 + 问答 + 听写交替', icon: Layers },
  { id: 'sentence_cloze', label: '句子挖空', desc: '语境填空，按需点提示', icon: AlignLeft },
  { id: 'qa_prompt', label: '中文问答', desc: '释义搭配情景提问', icon: HelpCircle },
  { id: 'zh_recall', label: '看中文拼词', desc: '极简释义 + 听音默写', icon: Type },
];

const KIND_BADGE: Record<SpellingQuestion['kind'], string> = {
  sentence_cloze: '句子语境拼写',
  qa_prompt: '中文情景问答',
  zh_recall: '看中文听音默写',
};

export function SpellingPage() {
  const { settings } = useSettingsStore();
  const {
    navigate,
    showToast,
    pendingSpellingSource,
    clearPendingSpellingSource,
  } = useAppStore();

  const [source, setSource] = useState<WordSource>(() => pendingSpellingSource ?? 'today');

  useEffect(() => {
    if (!pendingSpellingSource) return;
    setSource(pendingSpellingSource);
    clearPendingSpellingSource();
  }, [pendingSpellingSource, clearPendingSpellingSource]);
  const [mode, setMode] = useState<SpellingMode>('mixed');
  const [showLetterSlots, setShowLetterSlots] = useState(true);
  const [autoSpeakOnNew, setAutoSpeakOnNew] = useState(true);

  const [loading, setLoading] = useState(true);
  const [sourceFallbackNote, setSourceFallbackNote] = useState<string | null>(null);
  const [poolWords, setPoolWords] = useState<WordItem[]>([]);
  const [questions, setQuestions] = useState<SpellingQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);

  // Per-question interaction state
  const [inputVal, setInputVal] = useState('');
  const [lastWrongInput, setLastWrongInput] = useState('');
  const [recordedWrongThisWord, setRecordedWrongThisWord] = useState(false);
  const [inputShaking, setInputShaking] = useState(false);
  const [status, setStatus] = useState<'answering' | 'correct' | 'wrong'>('answering');
  const [usedHintThisWord, setUsedHintThisWord] = useState(false);
  const [showExtraCue, setShowExtraCue] = useState(false);

  // Round results
  const [results, setResults] = useState<
    Array<{ word: WordItem; passed: boolean; cleanPass: boolean }>
  >([]);
  const [enrichingExamples, setEnrichingExamples] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const shakeTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const triggerInputShake = useCallback(() => {
    if (shakeTimerRef.current !== null) {
      globalThis.clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = null;
    }
    setInputShaking(false);
    globalThis.requestAnimationFrame(() => {
      setInputShaking(true);
      shakeTimerRef.current = globalThis.setTimeout(() => {
        setInputShaking(false);
        shakeTimerRef.current = null;
      }, 360);
    });
  }, []);

  const loadWords = useCallback(
    async (selectedSource: WordSource) => {
      setLoading(true);
      stopAllAudio();
      setSourceFallbackNote(null);

      try {
        await ensureWordbookLoaded(settings.activeWordbookId);
        const bookWords = await db.words
          .where('wordbookId')
          .equals(settings.activeWordbookId)
          .sortBy('frequencyRank');
        const byKey = new Map(bookWords.map((w) => [w.wordKey, w]));

        let chosen: WordItem[] = [];
        if (selectedSource === 'today') {
          const { todayWords } = await getTodayWordsForContext(settings.activeWordbookId);
          chosen = todayWords;
          if (chosen.length === 0) {
            chosen = bookWords.slice(0, Math.min(12, settings.dailyNewWords));
            setSourceFallbackNote('今天尚未背词，已自动为你预载当前词书前 12 词试练');
          }
        } else if (selectedSource === 'weak') {
          const weakProgress = await db.userWordProgress
            .filter((p) => isWeakWordProgress(p))
            .toArray();
          for (const p of weakProgress) {
            const found =
              byKey.get(p.wordKey) ?? (await db.words.where('wordKey').equals(p.wordKey).first());
            if (found) chosen.push(found);
          }
        } else {
          chosen = [...bookWords].sort(() => Math.random() - 0.5).slice(0, 12);
        }

        setPoolWords(chosen);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载拼写词单失败', 'error');
      } finally {
        setLoading(false);
      }
    },
    [settings.activeWordbookId, settings.dailyNewWords, showToast]
  );

  useEffect(() => {
    void loadWords(source);
    return () => {
      if (shakeTimerRef.current !== null) {
        globalThis.clearTimeout(shakeTimerRef.current);
        shakeTimerRef.current = null;
      }
      stopAllAudio();
    };
  }, [source, loadWords]);

  // Rebuild questions when poolWords or mode changes
  useEffect(() => {
    const built = buildSpellingQuestions(poolWords, mode);
    setQuestions(built);
    setCurrentIdx(0);
    setInputVal('');
    setLastWrongInput('');
    setRecordedWrongThisWord(false);
    setInputShaking(false);
    setStatus('answering');
    setUsedHintThisWord(false);
    setShowExtraCue(false);
    setResults([]);
  }, [poolWords, mode]);

  const currentQuestion = questions[currentIdx];
  const isFinished = !loading && questions.length > 0 && currentIdx >= questions.length;
  const isEmpty = !loading && questions.length === 0;

  const missingExampleWords = useMemo(
    () => poolWords.filter((w) => w.examples.length === 0),
    [poolWords]
  );

  // Focus input & optional audio pronunciation on question transition
  useEffect(() => {
    if (!currentQuestion) return;
    setInputVal('');
    setLastWrongInput('');
    setRecordedWrongThisWord(false);
    setInputShaking(false);
    setStatus('answering');
    setUsedHintThisWord(false);
    setShowExtraCue(false);

    const timer = globalThis.setTimeout(() => {
      inputRef.current?.focus();
    }, 40);

    if (autoSpeakOnNew && currentQuestion.kind === 'zh_recall') {
      void playWordAudio({
        word: currentQuestion.answer,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });
    }

    return () => globalThis.clearTimeout(timer);
  }, [
    currentQuestion,
    autoSpeakOnNew,
    settings.accent,
    settings.speechRate,
    settings.cloudTts,
  ]);

  const handleSpeakCurrent = useCallback(() => {
    if (!currentQuestion) return;
    void playWordAudio({
      word: currentQuestion.answer,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });
  }, [currentQuestion, settings.accent, settings.speechRate, settings.cloudTts]);

  const handleHintNextLetter = () => {
    if (!currentQuestion || status === 'correct') return;
    const nextPrefix = getNextHintPrefix(inputVal, currentQuestion.answer);
    setInputVal(nextPrefix);
    setUsedHintThisWord(true);
    inputRef.current?.focus();
  };

  const handleNextQuestion = useCallback(() => {
    setCurrentIdx((i) => i + 1);
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentQuestion) return;

    if (status === 'correct') {
      handleNextQuestion();
      return;
    }

    const rawTyped = inputVal.trim();
    if (!rawTyped) {
      inputRef.current?.focus();
      return;
    }

    const exact = isSpellingMatch(rawTyped, currentQuestion.answer);
    const baseAccepted =
      !exact &&
      currentQuestion.answer.toLowerCase() !== currentQuestion.baseWord.toLowerCase() &&
      isSpellingMatch(rawTyped, currentQuestion.baseWord);

    if (exact || baseAccepted) {
      setStatus('correct');
      setInputShaking(false);
      if (!recordedWrongThisWord) {
        setResults((prev) => [
          ...prev,
          { word: currentQuestion.word, passed: true, cleanPass: !usedHintThisWord },
        ]);
      }
      void playWordAudio({
        word: currentQuestion.answer,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });
    } else {
      setLastWrongInput(rawTyped);
      setInputVal('');
      setStatus('wrong');
      triggerInputShake();
      if (!recordedWrongThisWord) {
        setRecordedWrongThisWord(true);
        setResults((prev) => [
          ...prev,
          { word: currentQuestion.word, passed: false, cleanPass: false },
        ]);
        void recordWeaknessFromDrills([currentQuestion.word.wordKey]);
      }
      void playWordAudio({
        word: currentQuestion.answer,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });
      inputRef.current?.focus();
    }
  };

  // Global keyboard shortcut: Enter to proceed after correct, Tab for letter hint
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentQuestion) return;
      if (e.key === 'Tab' && status !== 'correct') {
        e.preventDefault();
        handleHintNextLetter();
      } else if (e.key === 'Enter' && status === 'correct') {
        e.preventDefault();
        handleNextQuestion();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleEnrichMissingSentences = async () => {
    if (!isAiConfigured(settings.ai)) {
      showToast('请先在「系统设置」中启用内置免费 AI 或配置 API Key', 'error');
      return;
    }
    if (missingExampleWords.length === 0) return;

    setEnrichingExamples(true);
    try {
      const targetSlice = missingExampleWords.slice(0, 15);
      const enriched = await enrichWordBatch(
        settings.ai,
        targetSlice.map((w) => w.word)
      );
      const enrichMap = new Map(enriched.map((item) => [item.word.toLowerCase(), item]));

      const updatedWords: WordItem[] = [];
      for (const orig of poolWords) {
        const match = enrichMap.get(orig.wordKey);
        if (match && match.examples.length > 0) {
          const merged: WordItem = {
            ...orig,
            examples: match.examples,
            collocations:
              orig.collocations && orig.collocations.length > 0
                ? orig.collocations
                : match.collocations ?? [],
            mnemonic: orig.mnemonic || match.mnemonic,
          };
          updatedWords.push(merged);
          await db.words.put(merged);
        } else {
          updatedWords.push(orig);
        }
      }

      setPoolWords(updatedWords);
      showToast(`已为 ${targetSlice.length} 个考纲词永久补全双语例句并切换语境挖空！`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 补全例句失败', 'error');
    } finally {
      setEnrichingExamples(false);
    }
  };

  const handleRetryWrongWords = () => {
    const missed = results.filter((r) => !r.passed).map((r) => r.word);
    if (missed.length === 0) return;
    setPoolWords(missed);
  };

  const letterDiff = useMemo(() => {
    if (!currentQuestion || status !== 'wrong' || !lastWrongInput) return [];
    return computeLetterDiff(lastWrongInput, currentQuestion.answer);
  }, [currentQuestion, lastWrongInput, status]);

  const progressPct = Math.round((currentIdx / Math.max(1, questions.length)) * 100);
  const wrongResults = results.filter((r) => !r.passed);
  const accuracy =
    results.length > 0
      ? Math.round((results.filter((r) => r.passed).length / results.length) * 100)
      : 100;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[28px]">
            拼写特训
          </h1>
          <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
            可选主动输出练习：结合中文释义、句子语境与情景问答巩固拼写
          </p>
        </div>

        {/* Apple Segmented Source Picker */}
        <div className="apple-segment">
          {SOURCE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSource(opt.id)}
              className={
                source === opt.id ? 'apple-segment-item-active' : 'apple-segment-item'
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Apple-Style 4-Mode Selector Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {MODE_OPTIONS.map((m) => {
          const Icon = m.icon;
          const selected = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 active:scale-[0.98] ${
                selected
                  ? 'border-[#0071E3] bg-[#0071E3]/[0.06] text-[#1D1D1F] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15 dark:text-white'
                  : 'border-black/[0.06] bg-white text-[#1D1D1F] hover:border-black/[0.12] dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:border-white/[0.15]'
              }`}
            >
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] transition ${
                  selected
                    ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                    : 'bg-[#F2F2F7] text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#98989D]'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold">{m.label}</div>
                <div className="mt-0.5 truncate text-[10px] text-[#86868B]">{m.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Contextual Notice / Optional AI Sentence Enrichment */}
      {(sourceFallbackNote ||
        (missingExampleWords.length > 0 && (mode === 'mixed' || mode === 'sentence_cloze'))) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <span>
            {sourceFallbackNote ??
              `本轮有 ${missingExampleWords.length} 个词暂无自带例句（已自动切换为中文问答提示）`}
          </span>
          {missingExampleWords.length > 0 && (mode === 'mixed' || mode === 'sentence_cloze') && (
            <button
              type="button"
              disabled={enrichingExamples}
              onClick={() => void handleEnrichMissingSentences()}
              className="inline-flex items-center gap-1.5 font-semibold text-slate-900 hover:underline disabled:opacity-50 dark:text-white"
            >
              {enrichingExamples ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  AI 正在补全例句…
                </>
              ) : (
                <>
                  <Lightbulb className="h-3.5 w-3.5" />
                  补全语境例句
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Loading / Empty / Finished States */}
      {loading ? (
        <div className="surface-card flex min-h-[280px] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
        </div>
      ) : isEmpty ? (
        <div className="surface-card p-10 text-center">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {source === 'weak'
              ? '太棒了，目前薄弱词本为空！'
              : '当前词单暂无可练习的单词'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            可以切换到「今日已背单词」或「词书随机 12 词」开始拼写练习。
          </p>
        </div>
      ) : isFinished ? (
        <div className="surface-card animate-fade-up p-7 text-center sm:p-9">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h2 className="mt-4 text-2xl font-bold tracking-tight">本轮拼写特训完成</h2>
          <p className="mt-1 text-xs text-slate-500">
            主动拼写提取能把短期认识的词真正钉进长期拼写记忆。
          </p>

          <div className="mx-auto mt-6 grid max-w-md grid-cols-3 gap-3">
            <div className="surface-subtle p-3">
              <div className="text-xl font-extrabold">{accuracy}%</div>
              <div className="text-[11px] text-slate-500">拼写正确率</div>
            </div>
            <div className="surface-subtle p-3">
              <div className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
                {results.filter((r) => r.cleanPass).length}
              </div>
              <div className="text-[11px] text-slate-500">零提示一次过</div>
            </div>
            <div className="surface-subtle p-3">
              <div className="text-xl font-extrabold text-rose-600 dark:text-rose-400">
                {wrongResults.length}
              </div>
              <div className="text-[11px] text-slate-500">待巩固错词</div>
            </div>
          </div>

          {wrongResults.length > 0 && (
            <div className="mx-auto mt-5 max-w-md rounded-xl border border-rose-200/80 bg-rose-50/50 p-3 text-left dark:border-rose-900/50 dark:bg-rose-950/30">
              <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                本轮拼错的词（已自动加入薄弱词本）：
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {wrongResults.map((r) => (
                  <span
                    key={r.word.wordKey}
                    className="rounded-lg bg-white px-2 py-0.5 font-mono text-xs font-semibold text-rose-700 shadow-sm dark:bg-slate-900 dark:text-rose-300"
                  >
                    {r.word.word}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="mt-7 flex flex-wrap justify-center gap-2.5">
            {wrongResults.length > 0 && (
              <button
                type="button"
                onClick={handleRetryWrongWords}
                className="btn-primary bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
              >
                <RotateCcw className="h-4 w-4" />
                错词立即重拼一遍（{wrongResults.length} 词）
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('context')}
              className="btn-primary"
            >
              <Feather className="h-4 w-4" strokeWidth={1.75} />
              进入语境短文
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void loadWords(source)}
              className="btn-secondary"
            >
              再来一轮
            </button>
          </div>
        </div>
      ) : (
        /* ACTIVE SPELLING WORKSPACE CARD */
        <div className="space-y-3">
          {/* Progress Bar */}
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
              {currentIdx + 1} / {questions.length}
            </span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-[#0071E3] transition-all duration-300 dark:bg-[#0A84FF]"
                style={{ width: `${Math.max(5, progressPct)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => setShowLetterSlots((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              title="开关字母数量格子提示"
            >
              {showLetterSlots ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              字母格
            </button>
            <button
              type="button"
              onClick={() => setAutoSpeakOnNew((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                autoSpeakOnNew
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
                  : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900'
              }`}
              title="默写模式自动朗读发音"
            >
              <Volume2 className="h-3 w-3" />
              自动听音
            </button>
          </div>

          <div className="surface-card animate-fade-up p-6 sm:p-8">
            {/* Card Header Badge & On-Demand Hint / Audio */}
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#98989D]">
                {KIND_BADGE[currentQuestion.kind]}
              </span>
              <div className="flex items-center gap-2">
                {(currentQuestion.kind === 'sentence_cloze' || currentQuestion.extraCue) && (
                  <button
                    type="button"
                    onClick={() => setShowExtraCue((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      showExtraCue
                        ? 'border-[#0071E3] bg-[#0071E3]/[0.08] text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                        : 'border-black/[0.08] bg-white text-[#6E6E73] hover:border-black/[0.15] hover:text-[#1D1D1F] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#98989D] dark:hover:text-white'
                    }`}
                  >
                    <Lightbulb className="h-3.5 w-3.5" />
                    {showExtraCue
                      ? '隐藏提示'
                      : currentQuestion.kind === 'sentence_cloze'
                        ? '中文提示'
                        : '提示线索'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSpeakCurrent}
                  className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-3 py-1 text-xs font-medium text-[#1D1D1F] transition hover:bg-[#F5F5F7] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#F5F5F7] dark:hover:bg-[#3A3A3C]"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  听发音
                </button>
              </div>
            </div>

            {/* PROMPT BODY BY QUESTION KIND */}
            <div className="mt-6">
              {currentQuestion.kind === 'sentence_cloze' && (
                <div className="space-y-4">
                  <p className="font-serif text-lg leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7] sm:text-xl">
                    <ClickableText
                      text={currentQuestion.sentenceBefore ?? ''}
                      contextSentence={`${currentQuestion.sentenceBefore ?? ''}${currentQuestion.answer}${currentQuestion.sentenceAfter ?? ''}`}
                    />
                    <span
                      className={`mx-1.5 inline-block min-w-[96px] border-b-2 px-2 pb-0.5 text-center font-mono text-base font-bold align-baseline ${
                        status === 'correct'
                          ? 'border-[#34C759] text-[#248A3D] dark:border-[#30D158] dark:text-[#30D158]'
                          : status === 'wrong'
                            ? 'border-[#FF3B30] text-[#D70015] dark:border-[#FF453A] dark:text-[#FF453A]'
                            : 'border-[#1D1D1F] text-[#0071E3] dark:border-[#F5F5F7] dark:text-[#0A84FF]'
                      }`}
                    >
                      {status === 'correct'
                        ? currentQuestion.answer
                        : inputVal || '\u00A0'}
                    </span>
                    <ClickableText
                      text={currentQuestion.sentenceAfter ?? ''}
                      contextSentence={`${currentQuestion.sentenceBefore ?? ''}${currentQuestion.answer}${currentQuestion.sentenceAfter ?? ''}`}
                    />
                  </p>

                  {showExtraCue && (
                    <div className="animate-fade-up rounded-2xl bg-[#F5F5F7] px-4 py-3 text-sm text-[#1D1D1F] dark:bg-[#2C2C2E]/70 dark:text-[#F5F5F7]">
                      {currentQuestion.sentenceZh && <div>{currentQuestion.sentenceZh}</div>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#6E6E73] dark:text-[#98989D]">
                        <span>
                          目标词：
                          <strong className="font-semibold text-[#1D1D1F] dark:text-white">
                            {currentQuestion.posHint ? `${currentQuestion.posHint} ` : ''}
                            {currentQuestion.zhHint}
                          </strong>
                        </span>
                        {currentQuestion.extraCue && (
                          <span className="rounded-md bg-[#FF9500]/15 px-2 py-0.5 text-[11px] font-medium text-[#B25000] dark:bg-[#FF9F0A]/20 dark:text-[#FFD60A]">
                            {currentQuestion.extraCue}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {currentQuestion.kind === 'qa_prompt' && (
                <div className="space-y-3 text-center sm:text-left">
                  <p className="text-lg font-semibold leading-relaxed text-slate-900 dark:text-white">
                    {currentQuestion.qaQuestionZh}
                  </p>
                  {showExtraCue && currentQuestion.extraCue && (
                    <p className="rounded-xl bg-paper-100/80 px-3.5 py-2.5 text-xs text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                      {currentQuestion.extraCue}
                    </p>
                  )}
                </div>
              )}

              {currentQuestion.kind === 'zh_recall' && (
                <div className="py-2 text-center">
                  <div className="inline-flex items-center gap-2">
                    {currentQuestion.posHint && (
                      <span className="rounded-md bg-paper-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {currentQuestion.posHint}
                      </span>
                    )}
                    <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                      {currentQuestion.zhHint}
                    </h2>
                  </div>
                  {showExtraCue && currentQuestion.extraCue && (
                    <p className="mx-auto mt-3 max-w-md rounded-xl bg-paper-100/80 px-3.5 py-2 text-xs text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                      {currentQuestion.extraCue}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Tactile Letter Slots Preview */}
            {showLetterSlots && status !== 'correct' && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5">
                {currentQuestion.answer.split('').map((ch, idx) => {
                  if (ch === ' ') {
                    return <span key={idx} className="w-4" />;
                  }
                  const typedChar = inputVal[idx] ?? '';
                  const isActiveCursor = idx === inputVal.length;
                  return (
                    <span
                      key={idx}
                      className={`flex h-10 w-8 items-center justify-center rounded-[11px] border font-mono text-base font-semibold transition sm:h-11 sm:w-9 ${
                        typedChar
                          ? 'border-[#0071E3] bg-[#0071E3] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]'
                          : isActiveCursor
                            ? 'border-[#0071E3] bg-white ring-[3px] ring-[#0071E3]/20 dark:border-[#0A84FF] dark:bg-[#2C2C2E] dark:ring-[#0A84FF]/25'
                            : 'border-black/[0.08] bg-[#F2F2F7] text-[#86868B] dark:border-white/[0.09] dark:bg-[#2C2C2E]/70'
                      }`}
                    >
                      {typedChar || (idx === 0 && usedHintThisWord ? ch : '')}
                    </span>
                  );
                })}
              </div>
            )}

            {/* Input Form */}
            <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  ref={inputRef}
                  type="text"
                  disabled={status === 'correct'}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={inputVal}
                  onChange={(e) => setInputVal(e.target.value)}
                  placeholder={
                    status === 'wrong'
                      ? '已自动清空，直接重输正确拼写（或点下一题）…'
                      : '输入英文单词拼写，回车核对（Tab 提示下一字母）…'
                  }
                  className={`input-field flex-1 py-3 text-center font-mono text-base tracking-wider sm:text-left ${
                    inputShaking
                      ? 'animate-input-shake border-[#FF3B30] focus:border-[#FF3B30] focus:ring-[#FF3B30]/20 dark:border-[#FF453A]'
                      : ''
                  }`}
                />
                {status !== 'correct' ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleHintNextLetter}
                      className="btn-secondary shrink-0 px-3.5"
                      title="提示下一个字母 (Tab)"
                    >
                      <Lightbulb className="h-4 w-4" />
                      提示一字
                    </button>
                    <button
                      type="submit"
                      className="btn-primary shrink-0 px-6"
                    >
                      核对
                    </button>
                    {status === 'wrong' && (
                      <button
                        type="button"
                        onClick={handleNextQuestion}
                        className="btn-secondary shrink-0 px-4"
                      >
                        下一题
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleNextQuestion}
                    className="btn-primary shrink-0 px-6"
                  >
                    下一题
                    <ArrowRight className="h-4 w-4" />
                  </button>
                )}
              </div>
            </form>

            {/* Instant Feedback & Letter-by-Letter Diff */}
            {status !== 'answering' && (
              <div
                className={`mt-5 animate-fade-up rounded-2xl border p-4 ${
                  status === 'correct'
                    ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-950/30'
                    : 'border-rose-200 bg-rose-50/60 dark:border-rose-900/60 dark:bg-rose-950/30'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {status === 'correct' ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <XCircle className="h-5 w-5 text-rose-600 dark:text-rose-400" />
                    )}
                    <span
                      className={`text-sm font-bold ${
                        status === 'correct'
                          ? 'text-emerald-800 dark:text-emerald-200'
                          : 'text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {status === 'correct'
                        ? recordedWrongThisWord
                          ? '重拼正确！已加深肌肉记忆'
                          : usedHintThisWord
                            ? '拼写正确（借助了字母提示）'
                            : '零提示拼写完全正确'
                        : '拼写有偏差，已自动清空可直接重拼'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-extrabold text-slate-900 dark:text-white">
                      {currentQuestion.answer}
                    </span>
                    {currentQuestion.word.phoneticUs && (
                      <span className="font-mono text-xs text-slate-500">
                        {currentQuestion.word.phoneticUs}
                      </span>
                    )}
                  </div>
                </div>

                {/* Letter-by-letter diff on mistakes */}
                {status === 'wrong' && letterDiff.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">逐字母核对：</span>
                    <div className="flex flex-wrap gap-1">
                      {letterDiff.map((cell, idx) => (
                        <span
                          key={idx}
                          className={`inline-flex h-7 w-6 items-center justify-center rounded-md font-mono text-xs font-bold ${
                            cell.status === 'correct'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                              : cell.status === 'wrong'
                                ? 'bg-rose-200 text-rose-800 line-through dark:bg-rose-900/70 dark:text-rose-200'
                                : 'border border-dashed border-amber-400 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {cell.char}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Full word reinforcement */}
                <div className="mt-3 border-t border-slate-200/70 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                  <div>
                    {currentQuestion.word.meanings
                      .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.zh}`)
                      .join('；')}
                  </div>
                  {currentQuestion.word.examples[0] && (
                    <div className="mt-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          void playSentenceAudio({
                            text: currentQuestion.word.examples[0].en,
                            accent: settings.accent,
                            rate: settings.speechRate,
                            cloudTts: settings.cloudTts,
                          })
                        }
                        className="inline-flex items-center gap-1.5 text-left font-serif text-slate-700 hover:text-slate-950 dark:text-slate-200"
                      >
                        <Volume2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span>{currentQuestion.word.examples[0].en}</span>
                      </button>
                      {currentQuestion.word.examples[0].zh && (
                        <div className="pl-5 text-[11px] text-[#86868B]">
                          {currentQuestion.word.examples[0].zh}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
