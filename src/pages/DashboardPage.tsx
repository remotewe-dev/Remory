import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Feather,
  MessageSquare,
  Minus,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { Heatmap } from '../components/Heatmap';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import { getFoundationProgressSummary } from '../engine/foundationCourse';
import { buildDailyStudyPlan, classifyMastery, isWeakWordProgress } from '../engine/fsrs';
import { getSavedStudySessionSummary } from '../engine/studySessionStorage';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { StudyMixMode } from '../types';
import { calculateStreak, getLocalDateKey } from '../utils/date';

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const MIX_MODE_LABELS: Record<StudyMixMode, string> = {
  mixed: '混合穿插',
  new_first: '先新词后复习',
  review_first: '先复习后新词',
};

export function DashboardPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { navigate, openWordbooksTab } = useAppStore();
  const [seeding, setSeeding] = useState(false);
  const [showPlanDrawer, setShowPlanDrawer] = useState(false);
  const [newWordsInput, setNewWordsInput] = useState(String(settings.dailyNewWords));

  useEffect(() => {
    setNewWordsInput(String(settings.dailyNewWords));
  }, [settings.dailyNewWords]);

  const now = new Date();
  const todayKey = getLocalDateKey(now);
  const dateHeader = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS_ZH[now.getDay()]}`;

  useEffect(() => {
    let active = true;
    setSeeding(true);
    void ensureWordbookLoaded(settings.activeWordbookId).finally(() => {
      if (active) setSeeding(false);
    });
    return () => {
      active = false;
    };
  }, [settings.activeWordbookId]);

  const activeBook = useLiveQuery(
    () => db.wordbooks.get(settings.activeWordbookId),
    [settings.activeWordbookId]
  );

  const bookWords = useLiveQuery(
    () => db.words.where('wordbookId').equals(settings.activeWordbookId).toArray(),
    [settings.activeWordbookId],
    []
  );

  const allProgress = useLiveQuery(() => db.userWordProgress.toArray(), [], []);
  const allLogs = useLiveQuery(() => db.dailyLogs.toArray(), [], []);

  const stats = useMemo(() => {
    const progressMap = new Map(allProgress.map((p) => [p.wordKey, p]));
    const todayLog = allLogs.find((l) => l.date === todayKey);

    const plan = buildDailyStudyPlan({
      bookWords,
      progressMap,
      todayLog,
      dailyNewWords: settings.dailyNewWords,
      dailyReviewCap: settings.dailyReviewCap,
      reviewOnlyMode: settings.reviewOnlyMode,
      newWordOrder: settings.newWordOrder ?? 'random',
    });

    const buckets = { unseen: 0, learning: 0, familiar: 0, mastered: 0 };
    for (const w of bookWords) {
      buckets[classifyMastery(progressMap.get(w.wordKey))] += 1;
    }

    const leechCount = allProgress.filter((p) => isWeakWordProgress(p)).length;
    const activeDates = new Set(
      allLogs
        .filter(
          (l) =>
            l.newLearnedWords.length > 0 ||
            l.reviewedWords.length > 0 ||
            l.completedContextStudio
        )
        .map((l) => l.date)
    );
    const streak = calculateStreak(activeDates);
    const totalMinutes = Math.round(
      allLogs.reduce((acc, l) => acc + (l.studySeconds ?? 0), 0) / 60
    );

    return {
      plan,
      todayLog,
      buckets,
      leechCount,
      streak,
      totalMinutes,
      totalKnown: allProgress.filter((p) => p.fsrsCard.reps > 0).length,
    };
  }, [
    allProgress,
    allLogs,
    bookWords,
    todayKey,
    settings.dailyNewWords,
    settings.dailyReviewCap,
    settings.reviewOnlyMode,
    settings.newWordOrder,
  ]);

  const newDoneToday = stats.todayLog?.newLearnedWords.length ?? 0;
  const revDoneToday = stats.todayLog?.reviewedWords.length ?? 0;
  const contextDoneToday = Boolean(stats.todayLog?.completedContextStudio);
  const totalBook = Math.max(1, bookWords.length);
  const studyMixMode: StudyMixMode = settings.studyMixMode ?? 'mixed';

  const remainingReview = stats.plan.dueReviews.length;
  const remainingNew = settings.reviewOnlyMode ? 0 : stats.plan.newWords.length;
  const totalTodayDone = revDoneToday + newDoneToday;
  const totalTodayPlanned = totalTodayDone + remainingReview + remainingNew;
  const todayProgressPct =
    totalTodayPlanned > 0 ? Math.min(100, Math.round((totalTodayDone / totalTodayPlanned) * 100)) : 100;
  const isTodayCompleted = remainingReview === 0 && remainingNew === 0 && totalTodayDone > 0;

  const bookStudiedCount = stats.buckets.mastered + stats.buckets.familiar + stats.buckets.learning;
  const bookStudiedPct = Math.round((bookStudiedCount / totalBook) * 100);

  const savedSession = useMemo(
    () =>
      getSavedStudySessionSummary({
        date: todayKey,
        wordbookId: settings.activeWordbookId,
        mixMode: studyMixMode,
        newWordOrder: settings.newWordOrder ?? 'random',
        reviewOnlyMode: settings.reviewOnlyMode,
      }),
    [
      todayKey,
      settings.activeWordbookId,
      studyMixMode,
      settings.newWordOrder,
      settings.reviewOnlyMode,
      settings.cloudSync?.lastSyncedAt,
      allLogs,
    ]
  );

  const foundationSummary = useMemo(() => getFoundationProgressSummary(), [todayKey, allLogs]);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Minimal Apple Today Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#86868B]">
            {dateHeader}
          </div>
          <h1 className="mt-0.5 text-[28px] font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[32px]">
            今日总览
          </h1>
        </div>

        <button
          type="button"
          onClick={() => navigate('wordbooks')}
          className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] shadow-card transition hover:bg-black/[0.03] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:bg-[#2C2C2E]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.8} />
          <span className="max-w-[180px] truncate">{activeBook?.name ?? '加载中…'}</span>
          {activeBook && activeBook.totalWords <= 100 && (
            <span className="rounded-full bg-[#0071E3]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
              体验包
            </span>
          )}
          <ChevronRight className="h-3.5 w-3.5 text-[#86868B]" />
        </button>
      </div>

      {/* Block 1: Focused Hero Mission Card */}
      <section className="surface-card overflow-hidden">
        <div className="p-6 sm:p-7">
          {/* Top Subtle Status & Collapsible Plan Settings Toggle */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#86868B]">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 py-1 font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
                {settings.reviewOnlyMode ? '仅复习模式' : MIX_MODE_LABELS[studyMixMode]}
              </span>
              {activeBook && activeBook.totalWords <= 100 && (
                <button
                  type="button"
                  onClick={() => openWordbooksTab('store')}
                  className="text-[11px] font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                >
                  下载完整四六级 / 雅思词书 →
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowPlanDrawer((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                showPlanDrawer
                  ? 'bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                  : 'bg-black/[0.04] text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F] dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
              计划设置
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${
                  showPlanDrawer ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          {/* Collapsible Plan Settings Drawer (Cleanly hidden by default) */}
          {showPlanDrawer && (
            <div className="animate-fade-up mt-4 space-y-3.5 rounded-2xl bg-[#F5F5F7]/90 p-4 dark:bg-[#2C2C2E]/70">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                    每日新词目标
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#86868B]">
                    {(settings.reviewCapMode ?? 'ratio') === 'ratio'
                      ? `复习上限自动配比 ${settings.dailyReviewCap} 词（1:${settings.reviewToNewRatio ?? 5}）`
                      : `自定义复习上限 ${settings.dailyReviewCap} 词`}
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({ dailyNewWords: Math.max(1, settings.dailyNewWords - 5) })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#1D1D1F] shadow-sm transition hover:bg-black/[0.04] dark:bg-[#3A3A3C] dark:text-white"
                    title="减少 5 词"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={newWordsInput}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                      setNewWordsInput(digits);
                      const n = Number.parseInt(digits, 10);
                      if (Number.isFinite(n) && n >= 1 && n <= 300) {
                        updateSettings({ dailyNewWords: n });
                      }
                    }}
                    onBlur={() => {
                      const n = Number.parseInt(newWordsInput, 10);
                      if (!Number.isFinite(n) || n < 1) {
                        setNewWordsInput(String(settings.dailyNewWords));
                      } else {
                        const clamped = Math.max(1, Math.min(300, n));
                        setNewWordsInput(String(clamped));
                        updateSettings({ dailyNewWords: clamped });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                    }}
                    aria-label="自定义每日新词数"
                    className="w-14 rounded-lg bg-white py-1 text-center font-display text-base font-semibold tabular-nums text-[#1D1D1F] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/30 dark:bg-[#1C1C1E] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({ dailyNewWords: Math.min(300, settings.dailyNewWords + 5) })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#1D1D1F] shadow-sm transition hover:bg-black/[0.04] dark:bg-[#3A3A3C] dark:text-white"
                    title="增加 5 词"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {!settings.reviewOnlyMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                  <span className="text-xs font-medium text-[#6E6E73] dark:text-[#98989D]">
                    每日学习顺序
                  </span>
                  <div className="apple-segment inline-grid grid-cols-3">
                    {(
                      [
                        { id: 'mixed', label: '混合穿插' },
                        { id: 'new_first', label: '先新词后复习' },
                        { id: 'review_first', label: '先复习后新词' },
                      ] as Array<{ id: StudyMixMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateSettings({ studyMixMode: opt.id })}
                        className={
                          studyMixMode === opt.id
                            ? 'apple-segment-item-active px-2.5 py-1'
                            : 'apple-segment-item px-2.5 py-1'
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 text-xs dark:border-white/[0.08]">
                <label className="flex cursor-pointer items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
                  <input
                    type="checkbox"
                    checked={settings.reviewOnlyMode}
                    onChange={(e) => updateSettings({ reviewOnlyMode: e.target.checked })}
                    className="rounded border-black/20 accent-[#0071E3] dark:accent-[#0A84FF]"
                  />
                  轻松模式：仅复习不学新词
                </label>
                <button
                  type="button"
                  onClick={() => navigate('settings')}
                  className="text-[11px] font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                >
                  自定义复习配比 →
                </button>
              </div>
            </div>
          )}

          {/* Hero Two-Column Numbers */}
          <div className="mt-6 grid grid-cols-2 items-center divide-x divide-black/[0.06] dark:divide-white/[0.08]">
            <div className="pr-4 text-center sm:pr-6">
              <div className="text-xs font-medium text-[#86868B]">待复习</div>
              <div className="mt-1.5 font-display text-4xl font-bold tracking-tight tabular-nums text-[#1D1D1F] dark:text-white sm:text-[44px]">
                {remainingReview}
              </div>
              <div className="mt-1 text-[11px] text-[#86868B]">
                已复习 {revDoneToday}
                {stats.plan.cappedDueCount > 0 ? ` · 暂缓 ${stats.plan.cappedDueCount}` : ''}
              </div>
            </div>

            <div className="pl-4 text-center sm:pl-6">
              <div className="text-xs font-medium text-[#86868B]">今日新词</div>
              <div className="mt-1.5 font-display text-4xl font-bold tracking-tight tabular-nums text-[#1D1D1F] dark:text-white sm:text-[44px]">
                {remainingNew}
              </div>
              <div className="mt-1 text-[11px] text-[#86868B]">
                {!settings.reviewOnlyMode && remainingNew === 0 && newDoneToday > 0 ? (
                  <span className="font-medium text-[#248A3D] dark:text-[#30D158]">
                    新词已达标 · 已学 {newDoneToday} / {settings.dailyNewWords}
                  </span>
                ) : (
                  <>
                    已学 {newDoneToday} / {settings.reviewOnlyMode ? 0 : settings.dailyNewWords}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Slim Today Completion Progress Bar */}
          <div className="mx-auto mt-6 max-w-md space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isTodayCompleted
                    ? 'bg-[#34C759] dark:bg-[#30D158]'
                    : 'bg-[#0071E3] dark:bg-[#0A84FF]'
                }`}
                style={{ width: `${Math.max(totalTodayDone > 0 ? 4 : 0, todayProgressPct)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#86868B]">
              <span>
                {isTodayCompleted
                  ? '今日背词目标已完成'
                  : remainingNew === 0 && remainingReview > 0 && newDoneToday > 0
                    ? `今日新词已达标 · 剩 ${remainingReview} 个到期旧词待复习`
                    : `今日进度 ${totalTodayDone} / ${totalTodayPlanned} 词`}
              </span>
              <span className="font-mono tabular-nums">{todayProgressPct}%</span>
            </div>
          </div>

          {/* Single Focused Primary CTA */}
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              disabled={seeding}
              onClick={() => navigate('study')}
              className="btn-primary w-full max-w-sm py-3 text-[15px]"
            >
              {savedSession
                ? `继续今日背词（${savedSession.currentIndex}/${savedSession.total}）`
                : isTodayCompleted
                  ? '今日已完成 · 再加练一轮'
                  : remainingNew === 0 && remainingReview > 0
                    ? newDoneToday > 0
                      ? `新词已学完 · 复习剩余 ${remainingReview} 词`
                      : `复习今日到期 ${remainingReview} 词`
                    : totalTodayDone > 0
                      ? '继续今日背词'
                      : '开始今日背词'}
              <ArrowRight className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Quiet 3-Item Systematic Daily Loop Footer */}
        <div className="grid grid-cols-3 divide-x divide-black/[0.06] border-t border-black/[0.06] dark:divide-white/[0.08] dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => navigate('phrases')}
            className="flex flex-col items-center justify-center gap-0.5 px-2 py-3.5 text-center transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03] sm:flex-row sm:gap-2"
          >
            <Compass
              className={`h-4 w-4 shrink-0 ${
                foundationSummary.completedToday || foundationSummary.allCompleted
                  ? 'text-[#34C759] dark:text-[#30D158]'
                  : 'text-[#0071E3] dark:text-[#0A84FF]'
              }`}
              strokeWidth={1.75}
            />
            <span className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
              系统一课
            </span>
            {foundationSummary.completedToday ? (
              <Check
                className="hidden h-3.5 w-3.5 text-[#34C759] dark:text-[#30D158] sm:inline"
                strokeWidth={2.5}
              />
            ) : !foundationSummary.allCompleted ? (
              <span className="hidden rounded-full bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D] sm:inline">
                第{foundationSummary.nextUnitNumber}课
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => navigate('context')}
            className="flex flex-col items-center justify-center gap-0.5 px-2 py-3.5 text-center transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03] sm:flex-row sm:gap-2"
          >
            <Feather
              className={`h-4 w-4 shrink-0 ${
                contextDoneToday
                  ? 'text-[#34C759] dark:text-[#30D158]'
                  : 'text-[#0071E3] dark:text-[#0A84FF]'
              }`}
              strokeWidth={1.75}
            />
            <span className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
              语境精读
            </span>
            {contextDoneToday && (
              <Check
                className="hidden h-3.5 w-3.5 text-[#34C759] dark:text-[#30D158] sm:inline"
                strokeWidth={2.5}
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate('speaking')}
            className="flex flex-col items-center justify-center gap-0.5 px-2 py-3.5 text-center transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03] sm:flex-row sm:gap-2"
          >
            <MessageSquare
              className="h-4 w-4 shrink-0 text-[#0071E3] dark:text-[#0A84FF]"
              strokeWidth={1.75}
            />
            <span className="text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
              语音对练
            </span>
          </button>
        </div>
      </section>

      {/* Block 2: Unified Compact 4-Metric Bar */}
      <section className="surface-card grid grid-cols-2 overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-black/[0.06] dark:sm:divide-white/[0.08]">
        <div className="px-5 py-4">
          <div className="text-[11px] font-medium text-[#86868B]">连续打卡</div>
          <div className="mt-1 font-display text-[22px] font-semibold leading-none tabular-nums">
            {stats.streak}
            <span className="ml-1 text-[11px] font-normal text-[#86868B]">天</span>
          </div>
        </div>
        <div className="border-l border-black/[0.06] px-5 py-4 dark:border-white/[0.08] sm:border-l-0">
          <div className="text-[11px] font-medium text-[#86868B]">累计接触</div>
          <div className="mt-1 font-display text-[22px] font-semibold leading-none tabular-nums">
            {stats.totalKnown}
            <span className="ml-1 text-[11px] font-normal text-[#86868B]">词</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => openWordbooksTab('weak')}
          className="border-t border-black/[0.06] px-5 py-4 text-left transition hover:bg-black/[0.02] dark:border-white/[0.08] dark:hover:bg-white/[0.03] sm:border-t-0"
        >
          <div className="text-[11px] font-medium text-[#86868B]">薄弱词汇</div>
          <div
            className={`mt-1 font-display text-[22px] font-semibold leading-none tabular-nums ${
              stats.leechCount > 0 ? 'text-[#FF3B30] dark:text-[#FF453A]' : ''
            }`}
          >
            {stats.leechCount}
            <span className="ml-1 text-[11px] font-normal text-[#86868B]">词</span>
          </div>
        </button>
        <div className="border-l border-t border-black/[0.06] px-5 py-4 dark:border-white/[0.08] sm:border-l-0 sm:border-t-0">
          <div className="text-[11px] font-medium text-[#86868B]">专注时长</div>
          <div className="mt-1 font-display text-[22px] font-semibold leading-none tabular-nums">
            {stats.totalMinutes}
            <span className="ml-1 text-[11px] font-normal text-[#86868B]">分钟</span>
          </div>
        </div>
      </section>

      {/* Block 3: Calendar Hero + Slim Mastery Breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="surface-card p-5 sm:p-6 lg:col-span-7">
          <Heatmap logs={allLogs} />
        </div>

        <div className="surface-card flex flex-col justify-between p-5 sm:p-6 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">词书进度</h2>
              <button
                type="button"
                onClick={() => navigate('wordbooks')}
                className="text-xs font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
              >
                切换词书
              </button>
            </div>

            <div className="mt-4 flex items-baseline justify-between">
              <div className="font-display text-3xl font-bold tracking-tight tabular-nums">
                {bookStudiedPct}%
              </div>
              <div className="font-mono text-xs tabular-nums text-[#86868B]">
                {bookStudiedCount} / {bookWords.length} 词
              </div>
            </div>

            <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
              <div
                style={{ width: `${(stats.buckets.mastered / totalBook) * 100}%` }}
                className="bg-[#0071E3] transition-all dark:bg-[#0A84FF]"
              />
              <div
                style={{ width: `${(stats.buckets.familiar / totalBook) * 100}%` }}
                className="bg-[#34C759] transition-all dark:bg-[#30D158]"
              />
              <div
                style={{ width: `${(stats.buckets.learning / totalBook) * 100}%` }}
                className="bg-[#FF9500] transition-all dark:bg-[#FF9F0A]"
              />
            </div>

            <div className="mt-5 divide-y divide-black/[0.06] text-xs dark:divide-white/[0.08]">
              {[
                { label: '已掌握', count: stats.buckets.mastered, dot: 'bg-[#0071E3] dark:bg-[#0A84FF]' },
                { label: '较熟悉', count: stats.buckets.familiar, dot: 'bg-[#34C759] dark:bg-[#30D158]' },
                { label: '记忆中', count: stats.buckets.learning, dot: 'bg-[#FF9500] dark:bg-[#FF9F0A]' },
                { label: '未学习', count: stats.buckets.unseen, dot: 'bg-black/15 dark:bg-white/20' },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between py-2.5">
                  <span className="flex items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
                    <span className={`h-2 w-2 rounded-full ${row.dot}`} />
                    {row.label}
                  </span>
                  <strong className="font-mono font-semibold tabular-nums text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {row.count}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
