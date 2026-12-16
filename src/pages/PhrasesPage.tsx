import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  FileUp,
  GraduationCap,
  Layers,
  Lightbulb,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { enrichImportedPhraseItems, generateAiPhraseUnit, isAiConfigured } from '../ai/client';
import { FoundationCourseView } from '../components/FoundationCourseView';
import { ClickableText } from '../components/WordLookup';
import {
  deleteCustomPhraseUnit,
  ensureBuiltinPhrasesLoaded,
  getDuePhrasesForReview,
  recordPhraseReview,
  saveCustomPhraseUnits,
  type DuePhraseReviewItem,
} from '../db/phraseActions';
import { db } from '../db/schema';
import { playSentenceAudio, stopAllAudio } from '../engine/audio';
import {
  buildMiniCheckpointQuestions,
  isPhraseAnswerMatch,
  parseImportedPhraseUnits,
  scoreShadowingTranscript,
  splitExampleWithPhraseHighlight,
  type MiniCheckpointQuestion,
} from '../engine/phraseUtils';
import {
  isSpeechRecognitionSupported,
  startEnglishSpeechRecognition,
  type SpeechRecognizerHandle,
} from '../engine/speechRecognition';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type {
  CefrLevel,
  FsrsRating,
  PhraseItem,
  PhraseTrack,
  PhraseUnit,
  UserPhraseProgress,
} from '../types';

type PhraseView = 'roadmap' | 'learn' | 'quiz' | 'review';
type CourseTab = 'foundation' | PhraseTrack;

interface PhraseQuizItem {
  item: PhraseItem;
  mode: 'choice' | 'typing';
  options: PhraseItem[];
  maskedEn?: string;
  exampleZh?: string;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function maskPhraseInExample(en: string, phrase: string): string | null {
  const cleanCore = phrase
    .replace(/\.\.\./g, ' ')
    .replace(/\b(sb|sth|one's)\b\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanCore) return null;
  const re = new RegExp(escapeRegExp(cleanCore), 'i');
  if (re.test(en)) {
    return en.replace(re, '________');
  }
  return null;
}

function buildUnitQuiz(unit: PhraseUnit): PhraseQuizItem[] {
  const allItems = unit.items;
  return allItems.map((item, idx) => {
    const distractors = allItems
      .filter((x) => x.id !== item.id)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3);
    const options = [item, ...distractors].sort(() => Math.random() - 0.5);
    const firstEx = item.examples[0];
    const maskedEn = firstEx ? maskPhraseInExample(firstEx.en, item.phrase) ?? undefined : undefined;
    const mode: 'choice' | 'typing' = idx % 2 === 0 ? 'choice' : 'typing';
    return {
      item,
      mode,
      options,
      maskedEn,
      exampleZh: firstEx?.zh,
    };
  });
}

export function PhrasesPage() {
  const { settings } = useSettingsStore();
  const { showToast, launchSpeakingWith } = useAppStore();

  const [courseTab, setCourseTab] = useState<CourseTab>('foundation');
  const [foundationInDetail, setFoundationInDetail] = useState(false);
  const track: PhraseTrack = courseTab === 'exam' ? 'exam' : 'daily';
  const [view, setView] = useState<PhraseView>('roadmap');
  const [loading, setLoading] = useState(true);
  const [units, setUnits] = useState<PhraseUnit[]>([]);
  const [progressMap, setProgressMap] = useState<Map<string, UserPhraseProgress>>(new Map());
  const [dueReviews, setDueReviews] = useState<DuePhraseReviewItem[]>([]);

  // Active unit learn/quiz state
  const MINI_BATCH_SIZE = 4;
  const [activeUnit, setActiveUnit] = useState<PhraseUnit | null>(null);
  const [learnIdx, setLearnIdx] = useState(0);
  const [learnFinished, setLearnFinished] = useState(false);
  const [hideEnglishRecall, setHideEnglishRecall] = useState(false);
  const [recallRevealed, setRecallRevealed] = useState(false);

  // Duolingo-style mini checkpoint every 4 learned phrases
  const [miniQueue, setMiniQueue] = useState<MiniCheckpointQuestion[]>([]);
  const [miniIdx, setMiniIdx] = useState(0);
  const [miniBatchNumber, setMiniBatchNumber] = useState(1);
  const [miniChosenId, setMiniChosenId] = useState<string | null>(null);
  const [miniPassedIds, setMiniPassedIds] = useState<Set<string>>(new Set());
  const [miniTotalUnique, setMiniTotalUnique] = useState(0);
  const miniTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  // Shadowing state inside Learn mode
  const [shadowingIdx, setShadowingIdx] = useState<number | null>(null);
  const [shadowTranscript, setShadowTranscript] = useState('');
  const [shadowResult, setShadowResult] = useState<{
    exampleIdx: number;
    tokens: Array<{ display: string; matched: boolean }>;
    accuracy: number;
  } | null>(null);
  const recognizerRef = useRef<SpeechRecognizerHandle | null>(null);

  // Quiz state
  const [quizItems, setQuizItems] = useState<PhraseQuizItem[]>([]);
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizInput, setQuizInput] = useState('');
  const [quizChosenId, setQuizChosenId] = useState<string | null>(null);
  const [quizStatus, setQuizStatus] = useState<'answering' | 'correct' | 'wrong'>('answering');
  const [quizShowHint, setQuizShowHint] = useState(false);
  const [quizResults, setQuizResults] = useState<Array<{ item: PhraseItem; passed: boolean }>>([]);

  // FSRS Review state
  const [reviewQueue, setReviewQueue] = useState<DuePhraseReviewItem[]>([]);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [reviewRevealed, setReviewRevealed] = useState(false);

  // Expansion panels (Custom AI Topic / Import)
  const [expandPanel, setExpandPanel] = useState<'none' | 'ai_topic' | 'import'>('none');
  const [aiTopicInput, setAiTopicInput] = useState('');
  const [aiCefr, setAiCefr] = useState<CefrLevel>('B1');
  const [generatingUnit, setGeneratingUnit] = useState(false);
  const [enrichingUnitId, setEnrichingUnitId] = useState<string | null>(null);
  const [importTitle, setImportTitle] = useState('');
  const [importText, setImportText] = useState('');

  const loadTrackData = useCallback(async (selectedTrack: PhraseTrack) => {
    setLoading(true);
    try {
      const loadedUnits = await ensureBuiltinPhrasesLoaded(selectedTrack);
      const allProgress = await db.phraseProgress.where('track').equals(selectedTrack).toArray();
      const due = await getDuePhrasesForReview(selectedTrack);
      setUnits(loadedUnits);
      setProgressMap(new Map(allProgress.map((p) => [p.phraseId, p])));
      setDueReviews(due);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载短语课程失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    setView('roadmap');
    setActiveUnit(null);
    if (courseTab !== 'foundation') {
      void loadTrackData(courseTab);
    }
    return () => {
      if (miniTimerRef.current !== null) {
        globalThis.clearTimeout(miniTimerRef.current);
        miniTimerRef.current = null;
      }
      stopAllAudio();
      recognizerRef.current?.abort();
    };
  }, [courseTab, loadTrackData]);

  const stopShadowing = () => {
    recognizerRef.current?.stop();
    recognizerRef.current = null;
    setShadowingIdx(null);
  };

  const trackStats = useMemo(() => {
    let total = 0;
    let learned = 0;
    for (const u of units) {
      for (const item of u.items) {
        total += 1;
        const p = progressMap.get(item.id);
        if (p && p.fsrsCard.reps > 0) learned += 1;
      }
    }
    return { total, learned };
  }, [units, progressMap]);

  const clearMiniTimer = () => {
    if (miniTimerRef.current !== null) {
      globalThis.clearTimeout(miniTimerRef.current);
      miniTimerRef.current = null;
    }
  };

  const resetMiniCheckpoint = () => {
    clearMiniTimer();
    setMiniQueue([]);
    setMiniIdx(0);
    setMiniChosenId(null);
    setMiniPassedIds(new Set());
    setMiniTotalUnique(0);
  };

  const startLearnUnit = (unit: PhraseUnit) => {
    stopAllAudio();
    stopShadowing();
    resetMiniCheckpoint();
    setActiveUnit(unit);
    setLearnIdx(0);
    setLearnFinished(false);
    setRecallRevealed(false);
    setShadowResult(null);
    setShadowTranscript('');
    setView('learn');
  };

  const startQuizUnit = (unit: PhraseUnit, onlyItems?: PhraseItem[]) => {
    stopAllAudio();
    stopShadowing();
    const targetUnit = onlyItems ? { ...unit, items: onlyItems } : unit;
    setActiveUnit(unit);
    setQuizItems(buildUnitQuiz(targetUnit));
    setQuizIdx(0);
    setQuizInput('');
    setQuizChosenId(null);
    setQuizStatus('answering');
    setQuizShowHint(false);
    setQuizResults([]);
    setView('quiz');
  };

  const startFsrsReview = () => {
    if (dueReviews.length === 0) {
      showToast('目前没有到期需要复习的短语，去学一个新单元吧', 'info');
      return;
    }
    stopAllAudio();
    setReviewQueue(dueReviews);
    setReviewIdx(0);
    setReviewRevealed(false);
    setView('review');
  };

  const handleLearnRateAndNext = async (rating: FsrsRating) => {
    if (!activeUnit) return;
    const item = activeUnit.items[learnIdx];
    if (!item) return;

    stopAllAudio();
    stopShadowing();

    const updated = await recordPhraseReview({
      phraseId: item.id,
      unitId: activeUnit.id,
      track: activeUnit.track,
      rating,
    });

    setProgressMap((prev) => {
      const next = new Map(prev);
      next.set(updated.phraseId, updated);
      return next;
    });

    setShadowResult(null);
    setShadowTranscript('');
    setRecallRevealed(false);

    const nextPosition = learnIdx + 1;
    const isEndOfUnit = nextPosition >= activeUnit.items.length;
    const hitChunkBoundary =
      activeUnit.items.length >= MINI_BATCH_SIZE &&
      (nextPosition % MINI_BATCH_SIZE === 0 || isEndOfUnit);

    if (hitChunkBoundary) {
      const batchStart = Math.floor(learnIdx / MINI_BATCH_SIZE) * MINI_BATCH_SIZE;
      const batchItems = activeUnit.items.slice(batchStart, nextPosition);
      const questions = buildMiniCheckpointQuestions(batchItems, activeUnit.items);
      if (questions.length > 0) {
        clearMiniTimer();
        setMiniBatchNumber(Math.floor(learnIdx / MINI_BATCH_SIZE) + 1);
        setMiniQueue(questions);
        setMiniIdx(0);
        setMiniChosenId(null);
        setMiniPassedIds(new Set());
        setMiniTotalUnique(questions.length);
        return;
      }
    }

    if (isEndOfUnit) {
      setLearnFinished(true);
    } else {
      setLearnIdx(nextPosition);
    }
  };

  const finishMiniCheckpoint = () => {
    clearMiniTimer();
    stopAllAudio();
    setMiniQueue([]);
    setMiniIdx(0);
    setMiniChosenId(null);
    if (!activeUnit) return;
    if (learnIdx + 1 >= activeUnit.items.length) {
      setLearnFinished(true);
    } else {
      setLearnIdx((i) => i + 1);
      setRecallRevealed(false);
    }
  };

  const advanceMiniQuestion = (nextQueueLen?: number) => {
    clearMiniTimer();
    setMiniChosenId(null);
    const totalLen = nextQueueLen ?? miniQueue.length;
    if (miniIdx + 1 >= totalLen) {
      finishMiniCheckpoint();
    } else {
      setMiniIdx((i) => i + 1);
    }
  };

  const handleSelectMiniOption = (opt: { id: string; label: string; isCorrect: boolean }) => {
    const q = miniQueue[miniIdx];
    if (!q || miniChosenId !== null) return;
    setMiniChosenId(opt.id);

    void playSentenceAudio({
      text: q.item.phrase,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });

    if (opt.isCorrect) {
      setMiniPassedIds((prev) => new Set(prev).add(q.item.id));
      const len = miniQueue.length;
      clearMiniTimer();
      miniTimerRef.current = globalThis.setTimeout(() => {
        advanceMiniQuestion(len);
      }, 650);
    } else {
      // Queue at most ONE retry at the tail of this 4-item checkpoint
      setMiniQueue((prev) => {
        const alreadyAhead = prev
          .slice(miniIdx + 1)
          .some((item) => item.item.id === q.item.id);
        if (alreadyAhead) return prev;
        return [...prev, { ...q, uid: `${q.uid}-retry-${Date.now()}` }];
      });
    }
  };

  const handleMiniUnknown = () => {
    const q = miniQueue[miniIdx];
    if (!q || miniChosenId !== null) return;
    setMiniChosenId('__unknown__');

    void playSentenceAudio({
      text: q.item.phrase,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });

    setMiniQueue((prev) => {
      const alreadyAhead = prev
        .slice(miniIdx + 1)
        .some((item) => item.item.id === q.item.id);
      if (alreadyAhead) return prev;
      return [...prev, { ...q, uid: `${q.uid}-retry-${Date.now()}` }];
    });
  };

  const handleToggleShadowing = (exampleIdx: number, referenceEn: string) => {
    if (shadowingIdx === exampleIdx) {
      stopShadowing();
      return;
    }
    stopAllAudio();
    stopShadowing();
    setShadowTranscript('');
    setShadowResult(null);
    setShadowingIdx(exampleIdx);

    const handle = startEnglishSpeechRecognition({
      lang: settings.accent === 'uk' ? 'en-GB' : 'en-US',
      continuous: false,
      onInterim: (text) => setShadowTranscript(text),
      onFinal: (finalText) => {
        setShadowTranscript(finalText);
        const scored = scoreShadowingTranscript(finalText, referenceEn);
        setShadowResult({ exampleIdx, ...scored });
      },
      onError: (msg) => {
        showToast(msg, 'error');
        setShadowingIdx(null);
      },
      onEnd: () => {
        setShadowingIdx(null);
        recognizerRef.current = null;
      },
    });
    recognizerRef.current = handle;
  };

  // Quiz answer handlers
  const handleQuizChoice = async (chosen: PhraseItem) => {
    if (!activeUnit || quizStatus !== 'answering') return;
    const q = quizItems[quizIdx];
    if (!q) return;

    const ok = chosen.id === q.item.id;
    setQuizChosenId(chosen.id);
    setQuizStatus(ok ? 'correct' : 'wrong');
    setQuizResults((prev) => [...prev, { item: q.item, passed: ok }]);

    const updated = await recordPhraseReview({
      phraseId: q.item.id,
      unitId: activeUnit.id,
      track: activeUnit.track,
      rating: ok ? 3 : 1,
    });
    setProgressMap((prev) => new Map(prev).set(updated.phraseId, updated));
    void playSentenceAudio({
      text: q.item.phrase,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });
  };

  const handleQuizTypingSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeUnit) return;
    const q = quizItems[quizIdx];
    if (!q) return;

    if (quizStatus !== 'answering') {
      handleQuizNext();
      return;
    }

    if (!quizInput.trim()) return;
    const ok = isPhraseAnswerMatch(quizInput, q.item.phrase);
    setQuizStatus(ok ? 'correct' : 'wrong');
    setQuizResults((prev) => [...prev, { item: q.item, passed: ok }]);

    const updated = await recordPhraseReview({
      phraseId: q.item.id,
      unitId: activeUnit.id,
      track: activeUnit.track,
      rating: ok ? 3 : 1,
    });
    setProgressMap((prev) => new Map(prev).set(updated.phraseId, updated));
    void playSentenceAudio({
      text: q.item.phrase,
      accent: settings.accent,
      rate: settings.speechRate,
      cloudTts: settings.cloudTts,
    });
  };

  const handleQuizNext = () => {
    stopAllAudio();
    setQuizIdx((i) => i + 1);
    setQuizInput('');
    setQuizChosenId(null);
    setQuizStatus('answering');
    setQuizShowHint(false);
  };

  // FSRS Review rating
  const handleReviewRate = async (rating: FsrsRating) => {
    const current = reviewQueue[reviewIdx];
    if (!current) return;
    stopAllAudio();
    const updated = await recordPhraseReview({
      phraseId: current.item.id,
      unitId: current.unit.id,
      track: current.unit.track,
      rating,
    });
    setProgressMap((prev) => new Map(prev).set(updated.phraseId, updated));
    setReviewRevealed(false);
    setReviewIdx((i) => i + 1);
    if (reviewIdx + 1 >= reviewQueue.length) {
      const remainingDue = await getDuePhrasesForReview(track);
      setDueReviews(remainingDue);
    }
  };

  // Expansion: AI continue next unit OR custom topic
  const handleGenerateAiUnit = async (customTopic?: string) => {
    if (!isAiConfigured(settings.ai)) {
      showToast('请先在「系统设置」中启用内置免费 AI 或填写 API Key 再使用 AI 扩课', 'error');
      return;
    }
    setGeneratingUnit(true);
    try {
      const maxNum = units.reduce((acc, u) => Math.max(acc, u.unitNumber), 0);
      const existingPhrases = units.flatMap((u) => u.items.map((i) => i.phrase));
      const newUnit = await generateAiPhraseUnit({
        config: settings.ai,
        track,
        unitNumber: maxNum + 1,
        topic: customTopic?.trim() || undefined,
        cefrLevel: customTopic ? aiCefr : track === 'exam' ? 'B2' : 'B1',
        existingPhrases,
      });
      await saveCustomPhraseUnits([newUnit]);
      setUnits((prev) => [...prev, newUnit].sort((a, b) => a.unitNumber - b.unitNumber));
      setAiTopicInput('');
      setExpandPanel('none');
      showToast(`已生成「Unit ${newUnit.unitNumber} · ${newUnit.title}」（${newUnit.items.length} 条短语）`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成新短语单元失败', 'error');
    } finally {
      setGeneratingUnit(false);
    }
  };

  const handleImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setImportText(text);
      if (!importTitle.trim()) {
        setImportTitle(file.name.replace(/\.[^.]+$/, ''));
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!importText.trim()) {
      showToast('请先粘贴短语内容或选择文件', 'error');
      return;
    }
    const maxNum = units.reduce((acc, u) => Math.max(acc, u.unitNumber), 0);
    const createdUnits = parseImportedPhraseUnits({
      rawText: importText,
      track,
      baseTitle: importTitle.trim() || '自定义短语表',
      startUnitNumber: maxNum + 1,
      cefrLevel: aiCefr,
    });
    if (createdUnits.length === 0) {
      showToast('未识别到有效英文短语，请检查格式（每行一条如 figure out - 弄明白）', 'error');
      return;
    }
    await saveCustomPhraseUnits(createdUnits);
    setUnits((prev) => [...prev, ...createdUnits].sort((a, b) => a.unitNumber - b.unitNumber));
    const totalAdded = createdUnits.reduce((sum, u) => sum + u.items.length, 0);
    setImportText('');
    setImportTitle('');
    setExpandPanel('none');
    showToast(`已导入 ${totalAdded} 条短语，自动分为 ${createdUnits.length} 个闯关单元`, 'success');
  };

  const handleEnrichCustomUnit = async (unit: PhraseUnit) => {
    if (!isAiConfigured(settings.ai)) {
      showToast('请先在「系统设置」中启用内置免费 AI 或配置 API Key', 'error');
      return;
    }
    setEnrichingUnitId(unit.id);
    try {
      const enrichedItems = await enrichImportedPhraseItems(settings.ai, unit.items);
      const updatedUnit: PhraseUnit = { ...unit, items: enrichedItems };
      await saveCustomPhraseUnits([updatedUnit]);
      setUnits((prev) => prev.map((u) => (u.id === updatedUnit.id ? updatedUnit : u)));
      showToast(`已为「${unit.title}」补全用法骨架与双语例句`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '补全例句失败', 'error');
    } finally {
      setEnrichingUnitId(null);
    }
  };

  const handleDeleteUnit = async (unit: PhraseUnit) => {
    await deleteCustomPhraseUnit(unit.id);
    setUnits((prev) => prev.filter((u) => u.id !== unit.id));
    showToast(`已删除「${unit.title}」`, 'info');
  };

  const handleSendUnitToSpeaking = (unit: PhraseUnit) => {
    launchSpeakingWith({
      sourceKind: 'phrase_unit',
      label: `Unit ${unit.unitNumber} · ${unit.title}`,
      expressions: unit.items.slice(0, 6).map((i) => i.phrase),
    });
  };

  // ==================== VIEW: LEARN ====================
  if (view === 'learn' && activeUnit) {
    const currentItem = activeUnit.items[learnIdx];
    const progressPct = Math.round(((learnIdx + (learnFinished ? 1 : 0)) / Math.max(1, activeUnit.items.length)) * 100);
    const nextUnit = units.find((u) => u.unitNumber === activeUnit.unitNumber + 1);

    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              stopAllAudio();
              stopShadowing();
              resetMiniCheckpoint();
              setView('roadmap');
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.09] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回路线图
          </button>
          <span className="truncate text-xs font-semibold text-[#6E6E73] dark:text-[#98989D]">
            Unit {activeUnit.unitNumber} · {activeUnit.title}
          </span>
          <span className="font-mono text-xs tabular-nums text-[#86868B]">
            {Math.min(learnIdx + 1, activeUnit.items.length)} / {activeUnit.items.length}
          </span>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-[#0071E3] transition-all duration-300 dark:bg-[#0A84FF]"
            style={{ width: `${Math.max(5, progressPct)}%` }}
          />
        </div>

        {learnFinished ? (
          <div className="surface-card animate-fade-up p-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#34C759]/15 text-[#248A3D] dark:text-[#30D158]">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-xl font-bold tracking-tight">
              Unit {activeUnit.unitNumber} 精学完成
            </h2>
            <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
              这 {activeUnit.items.length} 条短语已完成分组巩固并加入 FSRS 记忆曲线。趁热打铁去语音对练说出来，或继续下一单元！
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => handleSendUnitToSpeaking(activeUnit)}
                className="btn-primary"
              >
                <MessageSquare className="h-4 w-4" />
                用这组短语去语音对练
              </button>
              {nextUnit && (
                <button
                  type="button"
                  onClick={() => startLearnUnit(nextUnit)}
                  className="btn-secondary"
                >
                  学下一单元
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => startQuizUnit(activeUnit)}
                className="btn-secondary"
              >
                <Check className="h-4 w-4 text-[#6E6E73] dark:text-[#98989D]" />
                整单元抽测
              </button>
            </div>
          </div>
        ) : miniQueue.length > 0 && miniQueue[miniIdx] ? (() => {
          const q = miniQueue[miniIdx];
          const chosenOpt = q.options.find((o) => o.id === miniChosenId);
          const isRight = Boolean(chosenOpt?.isCorrect);
          const isWrongOrUnknown = miniChosenId !== null && !isRight;
          return (
            <div key={q.uid} className="surface-card animate-fade-up space-y-5 p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 rounded-full bg-[#0071E3]/[0.09] px-3 py-1 text-[11px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                  <span>阶段巩固 · 第 {miniBatchNumber} 组</span>
                  <span className="inline-flex items-center gap-1">
                    {Array.from({ length: miniTotalUnique }).map((_, dIdx) => (
                      <span
                        key={dIdx}
                        className={`h-2 w-2 rounded-full transition-colors ${
                          dIdx < miniPassedIds.size
                            ? 'bg-[#34C759] dark:bg-[#30D158]'
                            : 'bg-[#0071E3]/25 dark:bg-[#409CFF]/30'
                        }`}
                      />
                    ))}
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums">
                    {miniPassedIds.size}/{miniTotalUnique}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={finishMiniCheckpoint}
                  className="text-xs font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                >
                  跳过本组小测 →
                </button>
              </div>

              <div className="text-center">
                <div className="text-[11px] font-medium text-[#86868B]">
                  {q.kind === 'particle_cloze'
                    ? '补全例句中空缺的介词 / 搭配词'
                    : '选出与中文意思对应的英文短语'}
                </div>
                <h3
                  className={`mt-3 font-semibold tracking-tight text-[#1D1D1F] dark:text-white ${
                    q.kind === 'particle_cloze'
                      ? 'font-serif text-lg leading-relaxed sm:text-xl'
                      : 'text-xl sm:text-2xl'
                  }`}
                >
                  {q.promptMain}
                </h3>
                {q.promptSub && (
                  <p className="mt-2 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                    {q.promptSub}
                  </p>
                )}
              </div>

              <div
                className={
                  q.kind === 'particle_cloze' ? 'grid grid-cols-2 gap-2.5' : 'space-y-2'
                }
              >
                {q.options.map((opt) => {
                  const selected = miniChosenId === opt.id;
                  let cls =
                    'border-black/[0.08] bg-white hover:border-[#0071E3]/50 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:hover:border-[#0A84FF]/60';
                  if (miniChosenId !== null) {
                    if (opt.isCorrect) {
                      cls =
                        'border-[#34C759] bg-[#34C759]/10 text-[#1E7E34] dark:border-[#30D158] dark:bg-[#30D158]/20 dark:text-[#30D158]';
                    } else if (selected) {
                      cls =
                        'border-[#FF3B30] bg-[#FF3B30]/10 text-[#D70015] dark:border-[#FF453A] dark:bg-[#FF453A]/20 dark:text-[#FF6961]';
                    }
                  }
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectMiniOption(opt)}
                      className={`w-full rounded-xl border px-4 py-3 font-medium transition ${
                        q.kind === 'particle_cloze'
                          ? 'text-center font-mono text-base'
                          : 'text-left text-sm'
                      } ${cls}`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {miniChosenId === null && (
                <button
                  type="button"
                  onClick={handleMiniUnknown}
                  className="w-full rounded-xl border border-dashed border-black/[0.12] bg-black/[0.02] py-2.5 text-center text-xs font-medium text-[#86868B] transition hover:border-[#FF3B30]/40 hover:text-[#D70015] dark:border-white/[0.12] dark:bg-white/[0.03] dark:text-[#98989D] dark:hover:text-[#FF6961]"
                >
                  不认识 · 查看正确搭配
                </button>
              )}

              {isRight && (
                <div className="rounded-xl bg-[#34C759]/10 px-4 py-2.5 text-center text-xs font-semibold text-[#1E7E34] dark:bg-[#30D158]/15 dark:text-[#30D158]">
                  答对了 · {q.answerDisplay}
                </div>
              )}

              {isWrongOrUnknown && (
                <div className="space-y-3 rounded-xl bg-[#FF3B30]/[0.07] p-4 text-xs dark:bg-[#FF453A]/15">
                  <div className="font-semibold text-[#D70015] dark:text-[#FF6961]">
                    正确答案：{q.answerDisplay}
                  </div>
                  {q.item.examples[0] && (
                    <div className="rounded-lg bg-white/85 p-2.5 text-[#1D1D1F] dark:bg-[#1C1C1E]/85 dark:text-[#F5F5F7]">
                      <div className="font-serif text-[13px]">{q.item.examples[0].en}</div>
                      {q.item.examples[0].zh && (
                        <div className="mt-0.5 text-[11px] text-[#86868B]">
                          {q.item.examples[0].zh}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-[#D70015] dark:text-[#FF6961]">
                    <span>已排到本组最后再考一次，帮你彻底记住。</span>
                    <button
                      type="button"
                      onClick={() => advanceMiniQuestion()}
                      className="btn-primary px-4 py-1.5 text-xs"
                    >
                      记住了，继续 →
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })() : currentItem ? (
          <div className="surface-card animate-fade-up space-y-5 p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#98989D]">
                {currentItem.cefrLevel} · {track === 'daily' ? '日常口语' : '考试搭配'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = !hideEnglishRecall;
                    setHideEnglishRecall(next);
                    setRecallRevealed(false);
                  }}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    hideEnglishRecall
                      ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                      : 'border border-black/[0.08] bg-white text-[#6E6E73] hover:text-[#1D1D1F] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#98989D] dark:hover:text-white'
                  }`}
                  title="遮住英文短语，先看中文回想或开口说，再点击揭晓核对"
                >
                  {hideEnglishRecall ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  遮英文自测
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void playSentenceAudio({
                      text: currentItem.phrase,
                      accent: settings.accent,
                      rate: 0.78,
                      cloudTts: settings.cloudTts,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-[#6E6E73] transition hover:text-[#1D1D1F] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#98989D] dark:hover:text-white"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  慢速
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void playSentenceAudio({
                      text: currentItem.phrase,
                      accent: settings.accent,
                      rate: settings.speechRate,
                      cloudTts: settings.cloudTts,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-[#0071E3]/[0.1] px-3 py-1 text-xs font-semibold text-[#0071E3] transition hover:bg-[#0071E3]/[0.15] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  听发音
                </button>
              </div>
            </div>

            <div>
              {hideEnglishRecall && !recallRevealed ? (
                <button
                  type="button"
                  onClick={() => setRecallRevealed(true)}
                  className="group w-full rounded-2xl border border-dashed border-[#0071E3]/35 bg-[#0071E3]/[0.04] px-5 py-5 text-left transition hover:border-[#0071E3] hover:bg-[#0071E3]/[0.08] dark:border-[#0A84FF]/40 dark:bg-[#0A84FF]/10"
                >
                  <div className="text-[11px] font-medium text-[#0071E3] dark:text-[#409CFF]">
                    主动回忆模式 · 先看中文试着说出英文短语
                  </div>
                  <p className="mt-1.5 text-xl font-bold text-[#1D1D1F] dark:text-white">
                    {currentItem.zh}
                  </p>
                  <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#0071E3] shadow-sm dark:bg-[#1C1C1E] dark:text-[#409CFF]">
                    <Eye className="h-3.5 w-3.5" />
                    点击揭晓英文短语与用法骨架
                  </div>
                </button>
              ) : (
                <>
                  <h2 className="font-display text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-3xl">
                    {currentItem.phrase}
                  </h2>
                  <div className="mt-2.5 inline-flex items-center rounded-xl bg-[#0071E3]/[0.07] px-3 py-1.5 font-mono text-xs font-semibold text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]">
                    用法骨架：{currentItem.pattern}
                  </div>
                  <p className="mt-3 text-lg font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {currentItem.zh}
                  </p>
                </>
              )}
            </div>

            {currentItem.usageTip && (
              <div className="flex items-start gap-2 rounded-2xl bg-[#F5F5F7] px-4 py-3 text-xs leading-relaxed text-[#6E6E73] dark:bg-[#2C2C2E]/70 dark:text-[#D1D1D6]">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9500]" />
                <span>{currentItem.usageTip}</span>
              </div>
            )}

            {currentItem.examples.length > 0 && (
              <div className="space-y-3 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#86868B]">
                  真实场景例句（蓝色高亮短语变形 · 点击任意词可查词）
                </div>
                {currentItem.examples.map((ex, idx) => {
                  const isRecordingThis = shadowingIdx === idx;
                  const matchInfo =
                    shadowResult?.exampleIdx === idx ? shadowResult : null;
                  const segments = splitExampleWithPhraseHighlight(ex.en, currentItem.phrase);
                  const isMaskedNow = hideEnglishRecall && !recallRevealed;
                  return (
                    <div
                      key={idx}
                      className="rounded-2xl border border-black/[0.06] bg-[#F5F5F7]/60 p-4 dark:border-white/[0.08] dark:bg-[#2C2C2E]/50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="font-serif text-[15.5px] leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {segments.map((seg, sIdx) =>
                            seg.highlight ? (
                              isMaskedNow ? (
                                <button
                                  key={sIdx}
                                  type="button"
                                  onClick={() => setRecallRevealed(true)}
                                  className="mx-0.5 inline-block rounded-md bg-[#0071E3]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#0071E3] transition hover:bg-[#0071E3]/25 dark:bg-[#0A84FF]/25 dark:text-[#64D2FF]"
                                  title="点击揭晓短语"
                                >
                                  ______
                                </button>
                              ) : (
                                <span
                                  key={sIdx}
                                  className="rounded-md bg-[#0071E3]/[0.11] px-1 py-0.5 font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]"
                                >
                                  <ClickableText text={seg.text} contextSentence={ex.en} />
                                </span>
                              )
                            ) : (
                              <ClickableText key={sIdx} text={seg.text} contextSentence={ex.en} />
                            )
                          )}
                        </p>
                        <div className="flex shrink-0 items-center gap-1.5">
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
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#6E6E73] shadow-sm transition hover:text-[#0071E3] dark:bg-[#3A3A3C] dark:text-[#D1D1D6]"
                            title="朗读例句"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                          {isSpeechRecognitionSupported() && (
                            <button
                              type="button"
                              onClick={() => handleToggleShadowing(idx, ex.en)}
                              className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
                                isRecordingThis
                                  ? 'bg-[#FF3B30] text-white'
                                  : 'bg-white text-[#6E6E73] shadow-sm hover:text-[#0071E3] dark:bg-[#3A3A3C] dark:text-[#D1D1D6]'
                              }`}
                              title="跟读例句自测"
                            >
                              {isRecordingThis ? (
                                <>
                                  <MicOff className="h-3 w-3" />
                                  停止
                                </>
                              ) : (
                                <>
                                  <Mic className="h-3 w-3" />
                                  跟读
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                      {ex.zh && (
                        <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
                          {ex.zh}
                        </p>
                      )}
                      {isRecordingThis && (
                        <div className="mt-2 rounded-xl bg-white/90 px-3 py-2 text-xs text-[#0071E3] dark:bg-[#1C1C1E] dark:text-[#0A84FF]">
                          正在聆听：{shadowTranscript || '请直接朗读上面的英文例句…'}
                        </div>
                      )}
                      {matchInfo && !isRecordingThis && (
                        <div className="mt-2.5 rounded-xl bg-white px-3 py-2 text-xs dark:bg-[#1C1C1E]">
                          <div className="mb-1 flex items-center justify-between text-[11px]">
                            <span className="font-medium text-[#6E6E73]">跟读匹配度</span>
                            <span className="font-mono font-bold text-[#34C759]">
                              {matchInfo.accuracy}%
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1 font-serif text-xs">
                            {matchInfo.tokens.map((tok, tIdx) => (
                              <span
                                key={tIdx}
                                className={
                                  tok.matched
                                    ? 'font-semibold text-[#248A3D] dark:text-[#30D158]'
                                    : 'text-[#86868B] underline decoration-dotted'
                                }
                              >
                                {tok.display}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Learn Step Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                disabled={learnIdx === 0}
                onClick={() => {
                  stopAllAudio();
                  stopShadowing();
                  setShadowResult(null);
                  setRecallRevealed(false);
                  setLearnIdx((i) => Math.max(0, i - 1));
                }}
                className="btn-secondary px-4 py-2 text-xs disabled:opacity-40"
              >
                上一条
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleLearnRateAndNext(2)}
                  className="btn-secondary px-4 py-2 text-xs text-[#B25E00] dark:text-[#FFB340]"
                >
                  有点生疏 · 重点复现
                </button>
                <button
                  type="button"
                  onClick={() => void handleLearnRateAndNext(3)}
                  className="btn-primary px-5 py-2 text-xs"
                >
                  {activeUnit.items.length >= MINI_BATCH_SIZE &&
                  ((learnIdx + 1) % MINI_BATCH_SIZE === 0 ||
                    learnIdx + 1 === activeUnit.items.length)
                    ? '进入本组小测'
                    : learnIdx + 1 >= activeUnit.items.length
                      ? '学完本单元'
                      : '记住了 · 下一条'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== VIEW: QUIZ ====================
  if (view === 'quiz' && activeUnit) {
    const finished = quizItems.length > 0 && quizIdx >= quizItems.length;
    const currentQ = quizItems[quizIdx];
    const wrongItems = quizResults.filter((r) => !r.passed).map((r) => r.item);
    const quizAcc =
      quizResults.length > 0
        ? Math.round((quizResults.filter((r) => r.passed).length / quizResults.length) * 100)
        : 100;
    const nextUnit = units.find((u) => u.unitNumber === activeUnit.unitNumber + 1);

    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              stopAllAudio();
              setView('roadmap');
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.09] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回路线图
          </button>
          <span className="text-xs font-semibold text-[#6E6E73]">
            过关微测 · Unit {activeUnit.unitNumber}
          </span>
          <span className="font-mono text-xs tabular-nums text-[#86868B]">
            {Math.min(quizIdx + 1, quizItems.length)} / {quizItems.length}
          </span>
        </div>

        {finished ? (
          <div className="surface-card animate-fade-up p-8 text-center">
            <div
              className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
                quizAcc >= 75
                  ? 'bg-[#34C759]/15 text-[#248A3D] dark:text-[#30D158]'
                  : 'bg-[#FF9500]/15 text-[#B25E00] dark:text-[#FFB340]'
              }`}
            >
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-xl font-bold tracking-tight">
              {quizAcc >= 75 ? '本单元顺利过关！' : '还差一点，再巩固一轮'}
            </h2>
            <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
              正确率 <strong className="text-[#1D1D1F] dark:text-white">{quizAcc}%</strong>（答错的短语已自动提高 FSRS 复习优先级）
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              {wrongItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => startQuizUnit(activeUnit, wrongItems)}
                  className="btn-primary"
                >
                  <RotateCcw className="h-4 w-4" />
                  重测错题（{wrongItems.length}）
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSendUnitToSpeaking(activeUnit)}
                className="btn-primary"
              >
                <MessageSquare className="h-4 w-4" />
                用本单元短语去语音对练
              </button>
              {nextUnit && (
                <button
                  type="button"
                  onClick={() => startLearnUnit(nextUnit)}
                  className="btn-secondary"
                >
                  进入 Unit {nextUnit.unitNumber}
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ) : currentQ ? (
          <div className="surface-card animate-fade-up space-y-5 p-6 sm:p-8">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-semibold text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#98989D]">
                {currentQ.mode === 'choice' ? '语境选短语' : '短语拼写输出'}
              </span>
              <div className="flex items-center gap-2">
                {currentQ.mode === 'typing' && currentQ.maskedEn && (
                  <button
                    type="button"
                    onClick={() => setQuizShowHint((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      quizShowHint
                        ? 'border-[#0071E3] bg-[#0071E3]/[0.08] text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                        : 'border-black/[0.08] bg-white text-[#6E6E73] hover:text-[#1D1D1F] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#98989D]'
                    }`}
                  >
                    <Lightbulb className="h-3.5 w-3.5" />
                    {quizShowHint ? '隐藏提示' : '中文提示'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void playSentenceAudio({
                      text: currentQ.item.phrase,
                      accent: settings.accent,
                      rate: settings.speechRate,
                      cloudTts: settings.cloudTts,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-3 py-1 text-xs font-medium text-[#1D1D1F] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#F5F5F7]"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  听发音
                </button>
              </div>
            </div>

            {currentQ.mode === 'choice' ? (
              <div className="space-y-4">
                {currentQ.maskedEn ? (
                  <div>
                    <p className="font-serif text-lg leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                      <ClickableText text={currentQ.maskedEn} />
                    </p>
                    {currentQ.exampleZh && (
                      <p className="mt-2 text-xs text-[#6E6E73] dark:text-[#98989D]">
                        {currentQ.exampleZh}
                      </p>
                    )}
                  </div>
                ) : (
                  <h3 className="text-xl font-bold text-[#1D1D1F] dark:text-white">
                    请选择表示「{currentQ.item.zh}」的短语：
                  </h3>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {currentQ.options.map((opt) => {
                    const isRight = opt.id === currentQ.item.id;
                    const isPicked = opt.id === quizChosenId;
                    let cls =
                      'border-black/[0.08] bg-white text-[#1D1D1F] hover:border-[#0071E3] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#F5F5F7]';
                    if (quizStatus !== 'answering') {
                      if (isRight) {
                        cls =
                          'border-[#34C759] bg-[#34C759]/10 text-[#1E7E34] dark:border-[#30D158] dark:bg-[#30D158]/20 dark:text-[#30D158]';
                      } else if (isPicked) {
                        cls =
                          'border-[#FF3B30] bg-[#FF3B30]/10 text-[#D70015] dark:border-[#FF453A] dark:bg-[#FF453A]/20 dark:text-[#FF6961]';
                      } else {
                        cls = 'border-transparent bg-black/[0.03] text-[#86868B] dark:bg-white/[0.04]';
                      }
                    }
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={quizStatus !== 'answering'}
                        onClick={() => void handleQuizChoice(opt)}
                        className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition ${cls}`}
                      >
                        <span>{opt.phrase}</span>
                        {quizStatus !== 'answering' && isRight && (
                          <CheckCircle2 className="h-4 w-4 text-[#34C759]" />
                        )}
                        {quizStatus !== 'answering' && isPicked && !isRight && (
                          <XCircle className="h-4 w-4 text-[#FF3B30]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {currentQ.maskedEn ? (
                  <div className="space-y-3">
                    <p className="font-serif text-lg leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                      <ClickableText text={currentQ.maskedEn} />
                    </p>
                    {quizShowHint && (
                      <div className="animate-fade-up rounded-2xl bg-[#F5F5F7] px-4 py-3 text-xs text-[#6E6E73] dark:bg-[#2C2C2E]/70 dark:text-[#D1D1D6]">
                        {currentQ.exampleZh && <div className="text-sm text-[#1D1D1F] dark:text-white">{currentQ.exampleZh}</div>}
                        <div className="mt-1">
                          短语释义：<strong className="text-[#1D1D1F] dark:text-white">{currentQ.item.zh}</strong>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <h3 className="text-xl font-bold text-[#1D1D1F] dark:text-white">
                    {currentQ.item.zh}
                  </h3>
                )}

                <form onSubmit={(e) => void handleQuizTypingSubmit(e)} className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    disabled={quizStatus !== 'answering'}
                    value={quizInput}
                    onChange={(e) => setQuizInput(e.target.value)}
                    placeholder="输入对应的英文短语…"
                    className="input-field flex-1 font-mono text-sm"
                  />
                  {quizStatus === 'answering' ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const firstWord = currentQ.item.phrase.split(/\s+/)[0] ?? '';
                          setQuizInput(`${firstWord} `);
                        }}
                        className="btn-secondary shrink-0 px-3.5 text-xs"
                      >
                        提示首词
                      </button>
                      <button type="submit" className="btn-primary shrink-0 px-5 text-xs">
                        核对
                      </button>
                    </div>
                  ) : null}
                </form>
              </div>
            )}

            {quizStatus !== 'answering' && (
              <div className="animate-fade-up space-y-3 rounded-2xl bg-[#F5F5F7] p-4 dark:bg-[#2C2C2E]/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`text-xs font-bold ${
                      quizStatus === 'correct'
                        ? 'text-[#248A3D] dark:text-[#30D158]'
                        : 'text-[#D70015] dark:text-[#FF6961]'
                    }`}
                  >
                    {quizStatus === 'correct' ? '回答正确！' : `参考短语：${currentQ.item.phrase}`}
                  </span>
                  <span className="font-mono text-xs text-[#0071E3] dark:text-[#0A84FF]">
                    {currentQ.item.pattern}
                  </span>
                </div>
                <p className="text-xs text-[#6E6E73] dark:text-[#D1D1D6]">
                  {currentQ.item.zh}
                  {currentQ.item.usageTip ? ` · ${currentQ.item.usageTip}` : ''}
                </p>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleQuizNext}
                    className="btn-primary px-5 py-2 text-xs"
                  >
                    {quizIdx + 1 >= quizItems.length ? '查看成绩' : '下一题'}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== VIEW: FSRS REVIEW ====================
  if (view === 'review') {
    const finished = reviewIdx >= reviewQueue.length;
    const current = reviewQueue[reviewIdx];

    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              stopAllAudio();
              setView('roadmap');
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回路线图
          </button>
          <span className="text-xs font-semibold text-[#6E6E73]">FSRS 短语复习</span>
          <span className="font-mono text-xs tabular-nums text-[#86868B]">
            {Math.min(reviewIdx + 1, reviewQueue.length)} / {reviewQueue.length}
          </span>
        </div>

        {finished ? (
          <div className="surface-card animate-fade-up p-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#34C759]/15 text-[#248A3D] dark:text-[#30D158]">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-xl font-bold">到期短语复习完成</h2>
            <p className="mt-1.5 text-xs text-[#6E6E73]">
              已全部根据你的回忆表现更新下次 FSRS 复习时间。
            </p>
            <button
              type="button"
              onClick={() => setView('roadmap')}
              className="btn-primary mt-6"
            >
              回到短语路线图
            </button>
          </div>
        ) : current ? (
          <div className="surface-card animate-fade-up space-y-5 p-6 text-center sm:p-8">
            <span className="inline-block rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-medium text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#98989D]">
              Unit {current.unit.unitNumber} · {current.unit.title}
            </span>
            <div>
              <h2 className="font-display text-3xl font-bold tracking-tight text-[#1D1D1F] dark:text-white">
                {current.item.phrase}
              </h2>
              <button
                type="button"
                onClick={() =>
                  void playSentenceAudio({
                    text: current.item.phrase,
                    accent: settings.accent,
                    rate: settings.speechRate,
                    cloudTts: settings.cloudTts,
                  })
                }
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                听发音
              </button>
            </div>

            {!reviewRevealed ? (
              <div className="pt-4">
                <button
                  type="button"
                  onClick={() => setReviewRevealed(true)}
                  className="btn-primary px-8"
                >
                  显示用法骨架与例句
                </button>
              </div>
            ) : (
              <div className="animate-fade-up space-y-4 border-t border-black/[0.06] pt-5 text-left dark:border-white/[0.08]">
                <div className="text-center">
                  <div className="inline-flex rounded-xl bg-[#0071E3]/[0.08] px-3 py-1 font-mono text-xs font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                    {current.item.pattern}
                  </div>
                  <p className="mt-2.5 text-lg font-semibold text-[#1D1D1F] dark:text-white">
                    {current.item.zh}
                  </p>
                </div>
                {current.item.usageTip && (
                  <p className="rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 text-xs text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#D1D1D6]">
                    {current.item.usageTip}
                  </p>
                )}
                {current.item.examples[0] && (
                  <div className="rounded-xl bg-[#F5F5F7]/70 px-3.5 py-2.5 text-sm dark:bg-[#2C2C2E]/60">
                    <p className="font-serif text-[#1D1D1F] dark:text-[#F5F5F7]">
                      <ClickableText text={current.item.examples[0].en} />
                    </p>
                    <p className="mt-1 text-xs text-[#6E6E73]">{current.item.examples[0].zh}</p>
                  </div>
                )}
                <div className="grid grid-cols-4 gap-2 pt-2">
                  {(
                    [
                      { r: 1 as FsrsRating, label: '忘记', cls: 'bg-[#FF3B30]/10 text-[#D70015] dark:bg-[#FF453A]/20 dark:text-[#FF6961]' },
                      { r: 2 as FsrsRating, label: '模糊', cls: 'bg-[#FF9500]/10 text-[#B25E00] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]' },
                      { r: 3 as FsrsRating, label: '认识', cls: 'bg-[#34C759]/10 text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]' },
                      { r: 4 as FsrsRating, label: '熟悉', cls: 'bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]' },
                    ]
                  ).map((btn) => (
                    <button
                      key={btn.r}
                      type="button"
                      onClick={() => void handleReviewRate(btn.r)}
                      className={`rounded-2xl py-2.5 text-xs font-semibold transition active:scale-95 ${btn.cls}`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== VIEW: ROADMAP ====================
  const overallPct = Math.round((trackStats.learned / Math.max(1, trackStats.total)) * 100);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Header + 3-Track System Course Switcher */}
      {!(courseTab === 'foundation' && foundationInDetail) && (
        <div className="flex flex-wrap items-end justify-between gap-3 px-1">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[28px]">
              系统课程
            </h1>
            <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
              20 节零术语系统基础课 + 240 条口语与考试搭配，支持 AI 专属补课与语音对练
            </p>
          </div>

          <div className="apple-segment">
            <button
              type="button"
              onClick={() => {
                setFoundationInDetail(false);
                setCourseTab('foundation');
              }}
              className={`inline-flex items-center gap-1.5 ${
                courseTab === 'foundation' ? 'apple-segment-item-active' : 'apple-segment-item'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              基础句型
            </button>
            <button
              type="button"
              onClick={() => {
                setFoundationInDetail(false);
                setCourseTab('daily');
              }}
              className={`inline-flex items-center gap-1.5 ${
                courseTab === 'daily' ? 'apple-segment-item-active' : 'apple-segment-item'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              口语短语
            </button>
            <button
              type="button"
              onClick={() => {
                setFoundationInDetail(false);
                setCourseTab('exam');
              }}
              className={`inline-flex items-center gap-1.5 ${
                courseTab === 'exam' ? 'apple-segment-item-active' : 'apple-segment-item'
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              考试搭配
            </button>
          </div>
        </div>
      )}

      {courseTab === 'foundation' ? (
        <FoundationCourseView onSubViewChange={setFoundationInDetail} />
      ) : (
        <>
          {/* Progress & Expansion Toolbar Card */}
          <div className="surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[#1D1D1F] dark:text-white">
              {track === 'daily'
                ? '日常口语从零路线（A2 → B2）'
                : '考试高分搭配路线（四六级 · 考研 · 雅思 · 托福）'}
            </div>
            <div className="mt-0.5 text-xs text-[#86868B]">
              已精学 {trackStats.learned} / {trackStats.total} 条短语 · 共 {units.length} 个阶梯单元
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dueReviews.length > 0 && (
              <button
                type="button"
                onClick={startFsrsReview}
                className="btn-primary px-4 py-2 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                复习到期短语 ({dueReviews.length})
              </button>
            )}
            <button
              type="button"
              disabled={generatingUnit}
              onClick={() => void handleGenerateAiUnit()}
              className="btn-secondary px-3.5 py-2 text-xs"
              title="避开已学短语，顺着当前路线难度继续生成下一单元"
            >
              {generatingUnit ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              AI 续写下一单元
            </button>
            <button
              type="button"
              onClick={() =>
                setExpandPanel((p) => (p === 'ai_topic' ? 'none' : 'ai_topic'))
              }
              className="btn-secondary px-3.5 py-2 text-xs"
            >
              自定义专题
            </button>
            <button
              type="button"
              onClick={() =>
                setExpandPanel((p) => (p === 'import' ? 'none' : 'import'))
              }
              className="btn-secondary px-3.5 py-2 text-xs"
            >
              <FileUp className="h-3.5 w-3.5" />
              导入短语表
            </button>
          </div>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-[#0071E3] transition-all duration-300 dark:bg-[#0A84FF]"
            style={{ width: `${Math.max(overallPct, trackStats.learned > 0 ? 4 : 0)}%` }}
          />
        </div>

        {/* Inline Expand Panel: Custom AI Topic */}
        {expandPanel === 'ai_topic' && (
          <div className="animate-fade-up space-y-3 rounded-2xl bg-[#F5F5F7] p-4 dark:bg-[#2C2C2E]/70">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                AI 定制专属短语单元（自动避重，生成 10 条精编表达）
              </span>
              <button
                type="button"
                onClick={() => setExpandPanel('none')}
                className="text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={aiTopicInput}
                onChange={(e) => setAiTopicInput(e.target.value)}
                placeholder="例如：外企产品经理面试、日本自由行酒店与餐厅、雅思科技环保作文…"
                className="input-field flex-1 text-xs"
              />
              <select
                value={aiCefr}
                onChange={(e) => setAiCefr(e.target.value as CefrLevel)}
                className="input-field w-full text-xs sm:w-28"
              >
                <option value="A2">A2 基础</option>
                <option value="B1">B1 进阶</option>
                <option value="B2">B2 高频</option>
                <option value="C1">C1 高阶</option>
              </select>
              <button
                type="button"
                disabled={generatingUnit || !aiTopicInput.trim()}
                onClick={() => void handleGenerateAiUnit(aiTopicInput)}
                className="btn-primary shrink-0 px-5 py-2 text-xs"
              >
                {generatingUnit ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    生成中…
                  </>
                ) : (
                  '立即生成'
                )}
              </button>
            </div>
          </div>
        )}

        {/* Inline Expand Panel: Import Phrase List */}
        {expandPanel === 'import' && (
          <div className="animate-fade-up space-y-3 rounded-2xl bg-[#F5F5F7] p-4 dark:bg-[#2C2C2E]/70">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                导入外部短语表（支持 TXT / CSV / JSON，自动按每 12 条分组闯关）
              </span>
              <button
                type="button"
                onClick={() => setExpandPanel('none')}
                className="text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={importTitle}
                onChange={(e) => setImportTitle(e.target.value)}
                placeholder="给这组短语起个名字（如：考研核心 200 短语）"
                className="input-field flex-1 text-xs"
              />
              <label className="btn-secondary cursor-pointer px-4 py-2 text-xs">
                <FileUp className="h-3.5 w-3.5" />
                选择本地文件
                <input
                  type="file"
                  accept=".txt,.csv,.json"
                  onChange={handleImportFile}
                  className="hidden"
                />
              </label>
            </div>
            <textarea
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={`每行一条，支持多种格式：\nmake ends meet - 量入为出\nin the long run, 从长远来看\nbring about, 引起；导致`}
              className="input-field font-mono text-xs"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleConfirmImport()}
                className="btn-primary px-5 py-2 text-xs"
              >
                导入并生成闯关单元
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Units Roadmap Grid */}
      {loading ? (
        <div className="surface-card flex min-h-[240px] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#86868B]" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {units.map((unit) => {
            const learnedInUnit = unit.items.filter((i) => {
              const p = progressMap.get(i.id);
              return p && p.fsrsCard.reps > 0;
            }).length;
            const unitDone = learnedInUnit >= unit.items.length && unit.items.length > 0;
            const missingExamples = unit.items.some((i) => i.examples.length === 0);

            return (
              <div
                key={unit.id}
                className="surface-card flex flex-col justify-between gap-4 p-5 transition hover:border-black/[0.12] dark:hover:border-white/[0.16]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
                          unitDone
                            ? 'bg-[#34C759]/15 text-[#248A3D] dark:text-[#30D158]'
                            : 'bg-[#0071E3]/[0.09] text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                        }`}
                      >
                        Unit {unit.unitNumber}
                      </span>
                      <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
                        {unit.cefrLevel}
                      </span>
                      {!unit.isBuiltin && (
                        <span className="rounded-md bg-[#FF9500]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#B25E00] dark:text-[#FFB340]">
                          扩展
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {unitDone && (
                        <CheckCircle2 className="h-4 w-4 text-[#34C759]" />
                      )}
                      {!unit.isBuiltin && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteUnit(unit)}
                          title="删除自定义单元"
                          className="rounded-full p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#FF3B30] dark:hover:bg-white/[0.08]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-2.5 text-[15.5px] font-bold tracking-tight text-[#1D1D1F] dark:text-white">
                    {unit.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                    {unit.subtitle}
                  </p>

                  {/* Preview chips */}
                  <div className="mt-3 flex flex-wrap gap-1">
                    {unit.items.slice(0, 4).map((it) => (
                      <span
                        key={it.id}
                        className="rounded-md bg-[#F2F2F7] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#D1D1D6]"
                      >
                        {it.phrase}
                      </span>
                    ))}
                    {unit.items.length > 4 && (
                      <span className="px-1 py-0.5 text-[11px] text-[#86868B]">
                        +{unit.items.length - 4}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5 border-t border-black/[0.05] pt-3 dark:border-white/[0.07]">
                  <div className="flex items-center justify-between text-[11px] text-[#86868B]">
                    <span>
                      已学 {learnedInUnit} / {unit.items.length} 条
                    </span>
                    {missingExamples && (
                      <button
                        type="button"
                        disabled={enrichingUnitId === unit.id}
                        onClick={() => void handleEnrichCustomUnit(unit)}
                        className="inline-flex items-center gap-1 font-medium text-[#0071E3] hover:underline disabled:opacity-50 dark:text-[#0A84FF]"
                      >
                        {enrichingUnitId === unit.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Lightbulb className="h-3 w-3" />
                        )}
                        AI 补全例句
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startLearnUnit(unit)}
                      className="btn-primary flex-1 px-3 py-2 text-xs"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      从头精学
                    </button>
                    <button
                      type="button"
                      onClick={() => startQuizUnit(unit)}
                      className="btn-secondary px-3 py-2 text-xs"
                    >
                      微测
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendUnitToSpeaking(unit)}
                      className="btn-secondary px-3 py-2 text-xs"
                      title="把本单元短语带入 AI 语音对练"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
                      对练
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}
