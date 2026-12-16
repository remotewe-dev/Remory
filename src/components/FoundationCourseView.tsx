import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { generateAiFoundationLesson, isAiConfigured } from '../ai/client';
import { ClickableText } from './WordLookup';
import { playSentenceAudio, stopAllAudio, unlockAudioPlayback } from '../engine/audio';
import {
  createShuffledWordTiles,
  deleteCustomFoundationLesson,
  getCustomFoundationLessons,
  getFoundationProgressMap,
  loadFoundationLessons,
  saveCustomFoundationLesson,
  saveFoundationLessonResult,
  splitExampleWithHighlights,
  type WordOrderTile,
} from '../engine/foundationCourse';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type {
  CefrLevel,
  FoundationExercise,
  FoundationLesson,
  FoundationLessonProgress,
  FoundationStage,
} from '../types';

type SubView = 'roadmap' | 'lesson' | 'practice';

const BUILTIN_STAGES: Array<{
  stage: Exclude<FoundationStage, 'AI 专属补课'>;
  rangeLabel: string;
  desc: string;
}> = [
  {
    stage: '起步小词',
    rangeLabel: '第 1–4 课',
    desc: '打牢底层语序、冠词 a/the、介词画面感与 There be，消除最常见起步错误',
  },
  {
    stage: '时间与动作',
    rangeLabel: '第 5–8 课',
    desc: '分清日常习惯、此刻正在、过去完成与讲故事时间线，时态不再混淆',
  },
  {
    stage: '日常交流',
    rangeLabel: '第 9–12 课',
    desc: '自然提问否定、高情商礼貌点单、比较表达与 to do / doing 直觉',
  },
  {
    stage: '进阶长句',
    rangeLabel: '第 13–16 课',
    desc: '四大逻辑连词、后置修饰、被动结构与一眼读懂外刊精简长难句',
  },
  {
    stage: '听懂与地道输出',
    rangeLabel: '第 17–20 课',
    desc: '虚拟委婉假设、连读弱读听力密码、职场功能句与高级过渡骨架',
  },
];

const AI_TOPIC_PRESETS = [
  'for 和 since 总是分不清',
  '职场邮件如何礼貌催促进度',
  '形容词 -ed 和 -ing 的区别（boring vs bored）',
  '雅思口语如何自然拉长回答',
  '日常点餐与旅游酒店万能句型',
];

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

function getExerciseAudioText(ex: FoundationExercise): string {
  let result = '';
  if (ex.kind === 'word_order' && ex.correctOrder && ex.correctOrder.length > 0) {
    result = ex.correctOrder.join(' ');
  } else if (ex.options && typeof ex.answerIndex === 'number') {
    const answerText = ex.options[ex.answerIndex] ?? '';
    if (ex.questionEn && ex.questionEn.includes('____')) {
      const parts = answerText.split(/\s*\/\s*/);
      let partIdx = 0;
      result = ex.questionEn.replace(/_{2,}/g, () => {
        const piece = parts[partIdx] ?? parts[parts.length - 1] ?? answerText;
        partIdx += 1;
        return piece;
      });
    } else {
      result = answerText;
    }
  }

  // Skip English TTS when the option is a conceptual Chinese explanation
  if (!/[a-zA-Z]{2,}/.test(result) || /[\u4e00-\u9fa5]{3,}/.test(result)) {
    return '';
  }
  return result.trim();
}

interface FoundationCourseViewProps {
  onSubViewChange?: (inDetail: boolean) => void;
}

export function FoundationCourseView({ onSubViewChange }: FoundationCourseViewProps) {
  const { settings } = useSettingsStore();
  const { showToast, launchSpeakingWith } = useAppStore();

  const [loading, setLoading] = useState(true);
  const [lessons, setLessons] = useState<FoundationLesson[]>([]);
  const [customLessons, setCustomLessons] = useState<FoundationLesson[]>(() =>
    getCustomFoundationLessons()
  );
  const [progressMap, setProgressMap] = useState<Record<string, FoundationLessonProgress>>(() =>
    getFoundationProgressMap()
  );

  const [stageFilter, setStageFilter] = useState<'all' | Exclude<FoundationStage, 'AI 专属补课'>>(
    'all'
  );
  const [subView, setSubView] = useState<SubView>('roadmap');
  const [activeLesson, setActiveLesson] = useState<FoundationLesson | null>(null);

  // AI Custom Lesson drawer state
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [aiTopicInput, setAiTopicInput] = useState('');
  const [aiCefr, setAiCefr] = useState<CefrLevel>('B1');
  const [generatingLesson, setGeneratingLesson] = useState(false);

  // Interactive practice state
  const [exIdx, setExIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [practiceFinished, setPracticeFinished] = useState(false);

  // Word-order exercise state
  const [wordTiles, setWordTiles] = useState<WordOrderTile[]>([]);
  const [placedTileIds, setPlacedTileIds] = useState<number[]>([]);

  // Choice / spot_fix state
  const [chosenOptionIdx, setChosenOptionIdx] = useState<number | null>(null);

  // Shared check state for current exercise
  const [checkedStatus, setCheckedStatus] = useState<'idle' | 'correct' | 'wrong'>('idle');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadFoundationLessons()
      .then((data) => {
        if (!active) return;
        setLessons(data);
        setCustomLessons(getCustomFoundationLessons());
        setProgressMap(getFoundationProgressMap());
      })
      .catch((err) => {
        if (!active) return;
        showToast(err instanceof Error ? err.message : '加载基础句型课程失败', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      stopAllAudio();
    };
  }, [showToast]);

  useEffect(() => {
    onSubViewChange?.(subView !== 'roadmap');
    return () => {
      onSubViewChange?.(false);
    };
  }, [subView, onSubViewChange]);

  const completedCount = useMemo(() => {
    return lessons.filter((l) => Boolean(progressMap[l.id]?.completedAt)).length;
  }, [lessons, progressMap]);

  const nextLessonToStudy = useMemo(() => {
    if (lessons.length === 0) return null;
    return lessons.find((l) => !progressMap[l.id]?.completedAt) ?? lessons[0];
  }, [lessons, progressMap]);

  const playAudio = (text: string, slow = false) => {
    if (!text.trim()) return;
    unlockAudioPlayback();
    void playSentenceAudio({
      text,
      accent: settings.accent,
      rate: slow ? Math.max(0.68, settings.speechRate * 0.78) : settings.speechRate,
      cloudTts: settings.cloudTts,
    });
  };

  const prepareExercise = (ex: FoundationExercise | undefined) => {
    setChosenOptionIdx(null);
    setCheckedStatus('idle');
    setPlacedTileIds([]);
    if (ex && ex.kind === 'word_order' && ex.wordBank && ex.correctOrder) {
      setWordTiles(createShuffledWordTiles(ex.wordBank, ex.correctOrder));
    } else {
      setWordTiles([]);
    }
  };

  const openLesson = (lesson: FoundationLesson) => {
    stopAllAudio();
    setActiveLesson(lesson);
    setSubView('lesson');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const startPractice = (lesson: FoundationLesson) => {
    stopAllAudio();
    setActiveLesson(lesson);
    setExIdx(0);
    setScore(0);
    setPracticeFinished(false);
    prepareExercise(lesson.exercises[0]);
    setSubView('practice');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const backToRoadmap = () => {
    stopAllAudio();
    setSubView('roadmap');
    setActiveLesson(null);
    setCustomLessons(getCustomFoundationLessons());
    setProgressMap(getFoundationProgressMap());
  };

  const handleGenerateCustomLesson = async () => {
    const clean = aiTopicInput.trim();
    if (!clean) {
      showToast('请输入想补强的语法点或表达困惑', 'error');
      return;
    }
    if (!isAiConfigured(settings.ai)) {
      showToast('请先在「系统设置」中启用内置免费 AI 或填写 API Key', 'error');
      return;
    }
    setGeneratingLesson(true);
    try {
      const nextNum = lessons.length + customLessons.length + 1;
      const created = await generateAiFoundationLesson({
        config: settings.ai,
        topic: clean,
        cefrLevel: aiCefr,
        unitNumber: nextNum,
      });
      const updatedList = saveCustomFoundationLesson(created);
      setCustomLessons(updatedList);
      setAiTopicInput('');
      setShowAiPanel(false);
      showToast(`已生成专属补强课「${created.title}」`, 'success');
      openLesson(created);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成专属补课失败，请重试', 'error');
    } finally {
      setGeneratingLesson(false);
    }
  };

  const handleDeleteCustomLesson = (lesson: FoundationLesson) => {
    const updated = deleteCustomFoundationLesson(lesson.id);
    setCustomLessons(updated);
    showToast(`已删除「${lesson.title}」`, 'info');
  };

  const handleTapBankTile = (tileId: number) => {
    if (checkedStatus !== 'idle') return;
    if (placedTileIds.includes(tileId)) return;
    unlockAudioPlayback();
    setPlacedTileIds((prev) => [...prev, tileId]);
  };

  const handleTapPlacedTile = (tileId: number) => {
    if (checkedStatus !== 'idle') return;
    setPlacedTileIds((prev) => prev.filter((id) => id !== tileId));
  };

  const handleCheckWordOrder = () => {
    if (!activeLesson || checkedStatus !== 'idle') return;
    const ex = activeLesson.exercises[exIdx];
    if (!ex || !ex.correctOrder) return;

    const tileMap = new Map(wordTiles.map((t) => [t.tileId, t.text]));
    const userTokens = placedTileIds.map((id) => tileMap.get(id) ?? '');
    const isCorrect =
      userTokens.length === ex.correctOrder.length &&
      userTokens.every(
        (tok, idx) => tok.trim().toLowerCase() === ex.correctOrder![idx].trim().toLowerCase()
      );

    setCheckedStatus(isCorrect ? 'correct' : 'wrong');
    if (isCorrect) {
      setScore((s) => s + 1);
    }

    const audioText = getExerciseAudioText(ex);
    if (audioText) playAudio(audioText);
  };

  const handleSelectChoice = (optIdx: number) => {
    if (!activeLesson || checkedStatus !== 'idle') return;
    const ex = activeLesson.exercises[exIdx];
    if (!ex || typeof ex.answerIndex !== 'number') return;

    const isCorrect = optIdx === ex.answerIndex;
    setChosenOptionIdx(optIdx);
    setCheckedStatus(isCorrect ? 'correct' : 'wrong');
    if (isCorrect) {
      setScore((s) => s + 1);
    }

    const audioText = getExerciseAudioText(ex);
    if (audioText) playAudio(audioText);
  };

  const handleNextExercise = () => {
    if (!activeLesson) return;
    stopAllAudio();
    const nextIndex = exIdx + 1;
    if (nextIndex >= activeLesson.exercises.length) {
      const updated = saveFoundationLessonResult(
        activeLesson.id,
        score,
        activeLesson.exercises.length
      );
      setProgressMap(updated);
      setPracticeFinished(true);
    } else {
      setExIdx(nextIndex);
      prepareExercise(activeLesson.exercises[nextIndex]);
    }
  };

  const handleSendLessonToSpeaking = (lesson: FoundationLesson) => {
    stopAllAudio();
    launchSpeakingWith({
      sourceKind: 'phrase_unit',
      label: lesson.isCustom
        ? `专属补课 · ${lesson.title}`
        : `基础句型 第 ${lesson.unitNumber} 课 · ${lesson.title}`,
      expressions: lesson.speakingPromptHints,
    });
  };

  // ==================== VIEW: LESSON DETAIL ====================
  if (subView === 'lesson' && activeLesson) {
    const rec = progressMap[activeLesson.id];

    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={backToRoadmap}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.09] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回课程列表
          </button>

          <span className="truncate text-xs font-semibold text-[#6E6E73] dark:text-[#98989D]">
            {activeLesson.isCustom
              ? 'AI 专属补课'
              : `第 ${activeLesson.unitNumber} 课 · ${activeLesson.stage}`}
          </span>

          <span className="rounded-md bg-black/[0.05] px-2 py-0.5 font-mono text-[11px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
            {activeLesson.cefrLevel}
          </span>
        </div>

        {/* Lesson Intro Card */}
        <div className="surface-card p-6 sm:p-7">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-lg px-2.5 py-0.5 font-mono text-xs font-bold ${
                activeLesson.isCustom
                  ? 'bg-[#FF9500]/15 text-[#B25E00] dark:text-[#FFB340]'
                  : 'bg-[#0071E3]/[0.09] text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
              }`}
            >
              {activeLesson.isCustom ? 'AI 补课' : `第 ${activeLesson.unitNumber} 课`}
            </span>
            <span className="rounded-lg bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
              {activeLesson.stage}
            </span>
            {rec && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-[#34C759]/15 px-2 py-0.5 text-[11px] font-medium text-[#248A3D] dark:text-[#30D158]">
                <Check className="h-3 w-3" strokeWidth={2.5} />
                已完成 · 最佳 {rec.bestScore}/{rec.totalExercises}
              </span>
            )}
          </div>

          <h2 className="mt-3 text-xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-2xl">
            {activeLesson.title}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
            {activeLesson.summaryGoal}
          </p>
        </div>

        {/* Formula Explanation Blocks */}
        {activeLesson.formulas.map((block, bIdx) => (
          <section key={bIdx} className="surface-card space-y-4 p-6 sm:p-7">
            <h3 className="text-[16px] font-bold tracking-tight text-[#1D1D1F] dark:text-white">
              {block.title}
            </h3>

            {/* Formula Box */}
            <div className="rounded-2xl bg-[#0071E3]/[0.07] px-4 py-3 text-[13.5px] font-semibold leading-relaxed text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]">
              {block.formula}
            </div>

            {/* Plain-Chinese Explanation */}
            <p className="text-[13.5px] leading-relaxed text-[#1D1D1F]/90 dark:text-[#F5F5F7]/90">
              {block.plainExplain}
            </p>

            {/* Wrong vs Right Comparison */}
            {block.compareWrong && block.compareRight && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#FF3B30]/20 bg-[#FF3B30]/[0.05] p-3.5 dark:border-[#FF453A]/25 dark:bg-[#FF453A]/10">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#D70015] dark:text-[#FF6961]">
                    <XCircle className="h-3.5 w-3.5" />
                    常见中式误区
                  </div>
                  <p className="mt-1.5 font-serif text-sm text-[#1D1D1F]/75 line-through decoration-[#FF3B30]/60 dark:text-[#F5F5F7]/75">
                    {block.compareWrong}
                  </p>
                </div>

                <div className="rounded-2xl border border-[#34C759]/25 bg-[#34C759]/[0.06] p-3.5 dark:border-[#30D158]/30 dark:bg-[#30D158]/10">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1E7E34] dark:text-[#30D158]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      地道英文
                    </span>
                    <button
                      type="button"
                      onClick={() => playAudio(block.compareRight!)}
                      className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium text-[#1E7E34] transition hover:bg-white dark:bg-black/30 dark:text-[#30D158]"
                    >
                      <Volume2 className="h-3 w-3" />
                      听读
                    </button>
                  </div>
                  <p className="mt-1.5 font-serif text-sm font-medium text-[#1D1D1F] dark:text-white">
                    <ClickableText text={block.compareRight} />
                  </p>
                </div>
              </div>
            )}

            {/* Audio Examples */}
            <div className="space-y-2.5 pt-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#86868B]">
                真实场景例句（点击喇叭听标准/慢速 · 点击单词查词）
              </div>
              {block.examples.map((ex, eIdx) => {
                const segments = splitExampleWithHighlights(ex.en, ex.highlight);
                return (
                  <div
                    key={eIdx}
                    className="flex items-start justify-between gap-3 rounded-2xl bg-[#F5F5F7]/80 px-4 py-3 dark:bg-[#2C2C2E]/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-serif text-[15px] leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {segments.map((seg, sIdx) =>
                          seg.highlighted ? (
                            <span
                              key={sIdx}
                              className="rounded-md bg-[#0071E3]/[0.10] px-1 py-0.5 font-medium text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]"
                            >
                              <ClickableText text={seg.text} contextSentence={ex.en} />
                            </span>
                          ) : (
                            <ClickableText key={sIdx} text={seg.text} contextSentence={ex.en} />
                          )
                        )}
                      </p>
                      <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#98989D]">{ex.zh}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => playAudio(ex.en, false)}
                        title="标准朗读"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#0071E3] shadow-sm transition hover:bg-[#0071E3] hover:text-white dark:bg-[#3A3A3C] dark:text-[#409CFF] dark:hover:bg-[#0A84FF] dark:hover:text-white"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => playAudio(ex.en, true)}
                        title="慢速跟读"
                        className="rounded-full bg-white px-2 py-1 text-[10.5px] font-medium text-[#6E6E73] shadow-sm transition hover:text-[#1D1D1F] dark:bg-[#3A3A3C] dark:text-[#D1D1D6]"
                      >
                        慢速
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        {/* Bottom Practice CTA Card */}
        <div className="surface-card flex flex-col items-center justify-between gap-4 p-5 sm:flex-row sm:p-6">
          <div>
            <div className="text-sm font-bold text-[#1D1D1F] dark:text-white">
              看懂规则了？趁热打铁实战一下
            </div>
            <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
              完成 {activeLesson.exercises.length} 道积木拼句与纠偏题（约 1 分钟），立刻内化成语感
            </p>
          </div>
          <button
            type="button"
            onClick={() => startPractice(activeLesson)}
            className="btn-primary w-full shrink-0 px-6 py-2.5 sm:w-auto"
          >
            开始 {activeLesson.exercises.length} 题互动实战
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  // ==================== VIEW: INTERACTIVE PRACTICE ====================
  if (subView === 'practice' && activeLesson) {
    const totalEx = activeLesson.exercises.length;
    const currentEx = activeLesson.exercises[exIdx];
    const progressPct = Math.round(((exIdx + (practiceFinished ? 1 : 0)) / Math.max(1, totalEx)) * 100);
    const nextLesson = activeLesson.isCustom
      ? undefined
      : lessons.find((l) => l.unitNumber === activeLesson.unitNumber + 1);

    const tileMap = new Map(wordTiles.map((t) => [t.tileId, t]));
    const placedTiles = placedTileIds
      .map((id) => tileMap.get(id))
      .filter((t): t is WordOrderTile => Boolean(t));

    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => openLesson(activeLesson)}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-black/[0.09] dark:bg-white/[0.09] dark:text-[#F5F5F7]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            回看本课精讲
          </button>
          <span className="truncate text-xs font-semibold text-[#6E6E73] dark:text-[#98989D]">
            {activeLesson.isCustom
              ? 'AI 专属补课 · 互动实战'
              : `第 ${activeLesson.unitNumber} 课 · 互动实战`}
          </span>
          <span className="font-mono text-xs tabular-nums text-[#86868B]">
            {Math.min(exIdx + 1, totalEx)} / {totalEx}
          </span>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-[#0071E3] transition-all duration-300 dark:bg-[#0A84FF]"
            style={{ width: `${Math.max(8, progressPct)}%` }}
          />
        </div>

        {practiceFinished ? (
          <div className="surface-card animate-fade-up space-y-5 p-7 text-center sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#34C759]/15 text-[#248A3D] dark:text-[#30D158]">
              <CheckCircle2 className="h-7 w-7" />
            </div>

            <div>
              <h2 className="text-xl font-bold tracking-tight text-[#1D1D1F] dark:text-white">
                {activeLesson.isCustom ? '专属补课' : `第 ${activeLesson.unitNumber} 课`}通关 · 答对{' '}
                {score} / {totalEx} 题
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                {score === totalEx
                  ? '全对！这套句型规则你已经真正吃透，现在去语音对练开口说一遍，记忆直接翻倍。'
                  : '干得漂亮！核心骨架已经跑通，建议立刻带去语音对练里实战用出来，或者再刷一遍巩固。'}
              </p>
            </div>

            {activeLesson.speakingPromptHints.length > 0 && (
              <div className="rounded-2xl bg-[#F5F5F7] p-4 text-left dark:bg-[#2C2C2E]/70">
                <div className="text-[11px] font-semibold text-[#86868B]">
                  本课解锁的核心开口句型
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {activeLesson.speakingPromptHints.map((hint, idx) => (
                    <span
                      key={idx}
                      className="rounded-lg bg-white px-2.5 py-1 font-mono text-xs font-medium text-[#1D1D1F] shadow-sm dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                    >
                      {hint}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => handleSendLessonToSpeaking(activeLesson)}
                className="btn-primary"
              >
                <MessageSquare className="h-4 w-4" />
                带着本课句型去语音对练
              </button>

              {nextLesson && (
                <button
                  type="button"
                  onClick={() => openLesson(nextLesson)}
                  className="btn-secondary"
                >
                  学第 {nextLesson.unitNumber} 课
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => startPractice(activeLesson)}
                className="btn-secondary"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                再练一遍
              </button>

              <button type="button" onClick={backToRoadmap} className="btn-secondary">
                返回课程列表
              </button>
            </div>
          </div>
        ) : currentEx ? (
          <div key={currentEx.id} className="surface-card animate-fade-up space-y-5 p-6 sm:p-8">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#0071E3]/[0.09] px-3 py-1 text-[11px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                {currentEx.kind === 'word_order'
                  ? '积木拼句'
                  : currentEx.kind === 'spot_fix'
                    ? '火眼金睛 · 辨别中式误区'
                    : '场景实战选择'}
              </span>
              <span className="text-[11px] font-medium text-[#86868B]">
                已答对 {score} 题
              </span>
            </div>

            <div>
              <h3 className="text-base font-bold leading-snug text-[#1D1D1F] dark:text-white sm:text-lg">
                {currentEx.promptZh}
              </h3>
              {currentEx.questionEn && (
                <p className="mt-2.5 rounded-2xl bg-[#F5F5F7] px-4 py-3 font-serif text-[15px] leading-relaxed text-[#1D1D1F] dark:bg-[#2C2C2E]/80 dark:text-[#F5F5F7]">
                  {currentEx.questionEn}
                </p>
              )}
            </div>

            {/* Word-Order Interactive Builder */}
            {currentEx.kind === 'word_order' && currentEx.correctOrder ? (
              <div className="space-y-4">
                <div
                  className={`min-h-[72px] rounded-2xl border-2 border-dashed p-3.5 transition-colors ${
                    checkedStatus === 'correct'
                      ? 'border-[#34C759] bg-[#34C759]/[0.06] dark:border-[#30D158] dark:bg-[#30D158]/10'
                      : checkedStatus === 'wrong'
                        ? 'border-[#FF3B30] bg-[#FF3B30]/[0.06] dark:border-[#FF453A] dark:bg-[#FF453A]/10'
                        : 'border-black/[0.12] bg-[#F5F5F7]/60 dark:border-white/[0.14] dark:bg-[#2C2C2E]/40'
                  }`}
                >
                  {placedTiles.length === 0 ? (
                    <div className="flex h-10 items-center justify-center text-xs text-[#86868B]">
                      按顺序点击下方积木，拼出地道英文句子
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {placedTiles.map((tile) => (
                        <button
                          key={tile.tileId}
                          type="button"
                          disabled={checkedStatus !== 'idle'}
                          onClick={() => handleTapPlacedTile(tile.tileId)}
                          className="rounded-xl border border-[#0071E3]/30 bg-white px-3.5 py-2 text-sm font-semibold text-[#1D1D1F] shadow-sm transition hover:border-[#FF3B30]/50 active:scale-95 disabled:cursor-default dark:border-[#0A84FF]/40 dark:bg-[#1C1C1E] dark:text-white"
                        >
                          {tile.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {wordTiles.map((tile) => {
                    const isUsed = placedTileIds.includes(tile.tileId);
                    return (
                      <button
                        key={tile.tileId}
                        type="button"
                        disabled={isUsed || checkedStatus !== 'idle'}
                        onClick={() => handleTapBankTile(tile.tileId)}
                        className={`rounded-xl border px-3.5 py-2 text-sm font-medium transition ${
                          isUsed
                            ? 'pointer-events-none border-dashed border-black/[0.1] bg-black/[0.03] text-transparent dark:border-white/[0.1] dark:bg-white/[0.04]'
                            : 'border-black/[0.1] bg-white text-[#1D1D1F] shadow-sm hover:border-[#0071E3]/60 hover:text-[#0071E3] active:scale-95 dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:border-[#0A84FF]'
                        }`}
                      >
                        {tile.text}
                      </button>
                    );
                  })}
                </div>

                {checkedStatus === 'idle' && (
                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      disabled={placedTileIds.length === 0}
                      onClick={() => setPlacedTileIds([])}
                      className="btn-secondary px-4 py-2 text-xs disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      清空重排
                    </button>
                    <button
                      type="button"
                      disabled={placedTileIds.length < wordTiles.length}
                      onClick={handleCheckWordOrder}
                      className="btn-primary px-6 py-2.5 text-xs disabled:opacity-45"
                    >
                      {placedTileIds.length < wordTiles.length
                        ? `还差 ${wordTiles.length - placedTileIds.length} 块积木`
                        : '核对语序'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {(currentEx.options ?? []).map((opt, idx) => {
                  const isCorrectOpt = idx === currentEx.answerIndex;
                  const isChosen = idx === chosenOptionIdx;
                  let cls =
                    'border-black/[0.08] bg-white text-[#1D1D1F] hover:border-[#0071E3]/50 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:border-[#0A84FF]/60';
                  if (checkedStatus !== 'idle') {
                    if (isCorrectOpt) {
                      cls =
                        'border-[#34C759] bg-[#34C759]/10 text-[#1E7E34] dark:border-[#30D158] dark:bg-[#30D158]/20 dark:text-[#30D158]';
                    } else if (isChosen) {
                      cls =
                        'border-[#FF3B30] bg-[#FF3B30]/10 text-[#D70015] dark:border-[#FF453A] dark:bg-[#FF453A]/20 dark:text-[#FF6961]';
                    } else {
                      cls =
                        'border-black/[0.05] bg-black/[0.02] text-[#86868B] opacity-70 dark:border-white/[0.06] dark:bg-white/[0.02]';
                    }
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={checkedStatus !== 'idle'}
                      onClick={() => handleSelectChoice(idx)}
                      className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-medium transition ${cls}`}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/[0.05] font-mono text-xs font-semibold dark:bg-white/[0.1]">
                        {OPTION_LETTERS[idx] ?? idx + 1}
                      </span>
                      <span className="flex-1">{opt}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Instant Feedback & Explanation Banner */}
            {checkedStatus !== 'idle' && (
              <div
                className={`animate-fade-up space-y-2.5 rounded-2xl p-4 ${
                  checkedStatus === 'correct'
                    ? 'bg-[#34C759]/[0.09] dark:bg-[#30D158]/15'
                    : 'bg-[#FF3B30]/[0.08] dark:bg-[#FF453A]/15'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`flex items-center gap-1.5 text-sm font-bold ${
                      checkedStatus === 'correct'
                        ? 'text-[#1E7E34] dark:text-[#30D158]'
                        : 'text-[#D70015] dark:text-[#FF6961]'
                    }`}
                  >
                    {checkedStatus === 'correct' ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        回答正确！
                      </>
                    ) : (
                      <>
                        <XCircle className="h-4 w-4" />
                        再看一眼地道表达
                      </>
                    )}
                  </div>

                  {getExerciseAudioText(currentEx) && (
                    <button
                      type="button"
                      onClick={() => playAudio(getExerciseAudioText(currentEx))}
                      className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-medium text-[#1D1D1F] shadow-sm transition hover:bg-white dark:bg-black/30 dark:text-[#F5F5F7]"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#409CFF]" />
                      再听一遍
                    </button>
                  )}
                </div>

                {checkedStatus === 'wrong' && currentEx.kind === 'word_order' && currentEx.correctOrder && (
                  <div className="rounded-xl bg-white/80 px-3 py-2 font-serif text-sm font-semibold text-[#1D1D1F] dark:bg-black/30 dark:text-white">
                    正确语序：{currentEx.correctOrder.join(' ')}
                  </div>
                )}

                <p className="text-xs leading-relaxed text-[#1D1D1F]/85 dark:text-[#F5F5F7]/85">
                  {currentEx.explanationZh}
                </p>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleNextExercise}
                    className="btn-primary px-5 py-2 text-xs"
                  >
                    {exIdx + 1 >= totalEx ? '完成本课 · 查看成果' : '下一题'}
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

  // ==================== VIEW: ROADMAP ====================
  if (loading) {
    return (
      <div className="surface-card flex min-h-[240px] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#86868B]" />
      </div>
    );
  }

  const pct = Math.round((completedCount / Math.max(1, lessons.length)) * 100);
  const visibleStages =
    stageFilter === 'all'
      ? BUILTIN_STAGES
      : BUILTIN_STAGES.filter((s) => s.stage === stageFilter);

  const renderLessonCard = (lesson: FoundationLesson) => {
    const rec = progressMap[lesson.id];
    const isDone = Boolean(rec?.completedAt);
    const isNextUp = !lesson.isCustom && nextLessonToStudy?.id === lesson.id && !isDone;

    return (
      <div
        key={lesson.id}
        className={`surface-card flex flex-col justify-between gap-4 p-5 transition ${
          isNextUp
            ? 'ring-1 ring-[#0071E3]/30 dark:ring-[#0A84FF]/40'
            : 'hover:border-black/[0.12] dark:hover:border-white/[0.16]'
        }`}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
                  lesson.isCustom
                    ? 'bg-[#FF9500]/15 text-[#B25E00] dark:text-[#FFB340]'
                    : isDone
                      ? 'bg-[#34C759]/15 text-[#248A3D] dark:text-[#30D158]'
                      : 'bg-[#0071E3]/[0.09] text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                }`}
              >
                {lesson.isCustom ? 'AI 补课' : `第 ${lesson.unitNumber} 课`}
              </span>
              <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
                {lesson.cefrLevel}
              </span>
              {isNextUp && (
                <span className="rounded-md bg-[#0071E3]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                  推荐下一课
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {isDone && rec && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#248A3D] dark:text-[#30D158]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {rec.bestScore}/{rec.totalExercises}
                </span>
              )}
              {lesson.isCustom && (
                <button
                  type="button"
                  onClick={() => handleDeleteCustomLesson(lesson)}
                  title="删除这节专属补课"
                  className="rounded-full p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#FF3B30] dark:hover:bg-white/[0.08]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <h3 className="mt-2.5 text-[15.5px] font-bold tracking-tight text-[#1D1D1F] dark:text-white">
            {lesson.title}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
            {lesson.subtitle}
          </p>

          <div className="mt-3 flex flex-wrap gap-1">
            {lesson.speakingPromptHints.slice(0, 3).map((hint, idx) => (
              <span
                key={idx}
                className="rounded-md bg-[#F2F2F7] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#6E6E73] dark:bg-[#2C2C2E] dark:text-[#D1D1D6]"
              >
                {hint}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => openLesson(lesson)}
            className="btn-primary flex-1 px-3 py-2 text-xs"
          >
            <BookOpen className="h-3.5 w-3.5" />
            {isDone ? '复习精讲' : '开始精讲'}
          </button>
          <button
            type="button"
            onClick={() => startPractice(lesson)}
            className="btn-secondary px-3 py-2 text-xs"
          >
            练题
          </button>
          <button
            type="button"
            onClick={() => handleSendLessonToSpeaking(lesson)}
            className="btn-secondary px-3 py-2 text-xs"
            title="带着本课句型去 AI 语音对练"
          >
            <MessageSquare className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
            对练
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Overview Progress & AI Custom Lesson Toolbar Card */}
      <div className="surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[#1D1D1F] dark:text-white">
              零术语系统英语主课（5 大阶段 · 20 节 A2 → B2）
            </div>
            <div className="mt-0.5 text-xs text-[#86868B]">
              已掌握 {completedCount} / {lessons.length} 节主课
              {customLessons.length > 0 ? ` · 含 ${customLessons.length} 节 AI 专属补课` : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAiPanel((v) => !v)}
              className="btn-secondary px-3.5 py-2 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              AI 专属补课
            </button>
            {nextLessonToStudy && (
              <button
                type="button"
                onClick={() => openLesson(nextLessonToStudy)}
                className="btn-primary px-4 py-2 text-xs"
              >
                {completedCount === 0
                  ? '从第 1 课开始'
                  : completedCount < lessons.length
                    ? `继续第 ${nextLessonToStudy.unitNumber} 课`
                    : '全部通关 · 复习第 1 课'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              completedCount >= lessons.length && lessons.length > 0
                ? 'bg-[#34C759] dark:bg-[#30D158]'
                : 'bg-[#0071E3] dark:bg-[#0A84FF]'
            }`}
            style={{ width: `${Math.max(pct, completedCount > 0 ? 5 : 0)}%` }}
          />
        </div>

        {/* Collapsible AI Custom Lesson Builder */}
        {showAiPanel && (
          <div className="animate-fade-up space-y-3 rounded-2xl bg-[#F5F5F7] p-4 dark:bg-[#2C2C2E]/70">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                AI 专属补课 · 哪里卡壳就现做一节大白话精讲 + 积木拼句课
              </span>
              <button
                type="button"
                onClick={() => setShowAiPanel(false)}
                className="text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {AI_TOPIC_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAiTopicInput(preset)}
                  className="rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-[#6E6E73] shadow-sm transition hover:text-[#0071E3] dark:bg-[#1C1C1E] dark:text-[#D1D1D6] dark:hover:text-[#409CFF]"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={aiTopicInput}
                onChange={(e) => setAiTopicInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !generatingLesson && aiTopicInput.trim()) {
                    void handleGenerateCustomLesson();
                  }
                }}
                placeholder="输入你一直搞不懂的语法点或表达场景（如：would 和 could 怎么区分）"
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
                disabled={generatingLesson || !aiTopicInput.trim()}
                onClick={() => void handleGenerateCustomLesson()}
                className="btn-primary shrink-0 px-5 py-2 text-xs"
              >
                {generatingLesson ? (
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
      </div>

      {/* Calm Stage Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5 px-0.5">
        <button
          type="button"
          onClick={() => setStageFilter('all')}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
            stageFilter === 'all'
              ? 'bg-[#1D1D1F] text-white dark:bg-[#F5F5F7] dark:text-[#1D1D1F]'
              : 'bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.09] hover:text-[#1D1D1F] dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white'
          }`}
        >
          全部 {lessons.length} 课
        </button>
        {BUILTIN_STAGES.map((section) => {
          const stageLessons = lessons.filter((l) => l.stage === section.stage);
          const stageDone = stageLessons.filter((l) => Boolean(progressMap[l.id]?.completedAt)).length;
          const active = stageFilter === section.stage;
          return (
            <button
              key={section.stage}
              type="button"
              onClick={() => setStageFilter(section.stage)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                  : 'bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.09] hover:text-[#1D1D1F] dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white'
              }`}
            >
              <span>{section.stage}</span>
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  active ? 'text-white/80' : 'text-[#86868B]'
                }`}
              >
                {stageDone}/{stageLessons.length}
              </span>
            </button>
          );
        })}
      </div>

      {/* Custom AI Lessons Section (shown right on top when present) */}
      {customLessons.length > 0 && stageFilter === 'all' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
            <div className="flex items-baseline gap-2">
              <h2 className="text-[15px] font-bold tracking-tight text-[#1D1D1F] dark:text-white">
                我的 AI 专属补课
              </h2>
              <span className="font-mono text-[11px] font-medium text-[#86868B]">
                {customLessons.length} 节
              </span>
            </div>
            <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
              按你的薄弱点与场景定制，支持多端自动同步
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {customLessons.map((lesson) => renderLessonCard(lesson))}
          </div>
        </div>
      )}

      {/* Grouped 5-Stage Built-in Curriculum */}
      {visibleStages.map((section) => {
        const stageLessons = lessons.filter((l) => l.stage === section.stage);
        if (stageLessons.length === 0) return null;

        return (
          <div key={section.stage} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[15px] font-bold tracking-tight text-[#1D1D1F] dark:text-white">
                  {section.stage}
                </h2>
                <span className="font-mono text-[11px] font-medium text-[#86868B]">
                  {section.rangeLabel}
                </span>
              </div>
              <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">{section.desc}</p>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {stageLessons.map((lesson) => renderLessonCard(lesson))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
