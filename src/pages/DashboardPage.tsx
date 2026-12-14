import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  CloudDownload,
  Flame,
  Headphones,
  Keyboard,
  Minus,
  Plus,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { Heatmap } from '../components/Heatmap';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import { buildDailyStudyPlan, classifyMastery } from '../engine/fsrs';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import { calculateStreak, getLocalDateKey } from '../utils/date';

export function DashboardPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { navigate } = useAppStore();
  const [seeding, setSeeding] = useState(false);

  const todayKey = getLocalDateKey();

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
    });

    const buckets = { unseen: 0, learning: 0, familiar: 0, mastered: 0 };
    for (const w of bookWords) {
      buckets[classifyMastery(progressMap.get(w.wordKey))] += 1;
    }

    const leechCount = allProgress.filter((p) => p.isLeech).length;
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
  ]);

  const newDoneToday = stats.todayLog?.newLearnedWords.length ?? 0;
  const revDoneToday = stats.todayLog?.reviewedWords.length ?? 0;
  const contextDoneToday = Boolean(stats.todayLog?.completedContextStudio);
  const totalBook = Math.max(1, bookWords.length);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Hero Daily Mission Card */}
      <div className="surface-card overflow-hidden">
        <div className="bg-gradient-to-br from-brand-600 via-indigo-600 to-sky-600 p-6 text-white sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium backdrop-blur-sm">
                <BookOpen className="h-3.5 w-3.5" />
                当前词书：{activeBook?.name ?? '加载中…'}
                {activeBook && (
                  <span className="ml-1 rounded bg-white/20 px-1.5 py-0.5 text-[10px]">
                    {activeBook.cefrLevel}
                  </span>
                )}
              </div>
              <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
                今天的科学记忆闭环已排好
              </h1>
              <p className="mt-1 text-sm text-indigo-100">
                FSRS 算法为你安排了{' '}
                <strong>{stats.plan.dueReviews.length} 个到期复习词</strong>
                {!settings.reviewOnlyMode && (
                  <>
                    {' '}
                    与 <strong>{stats.plan.newWords.length} 个今日新词</strong>
                  </>
                )}
                ，背完直接进 AI 语境工坊生成短文和语法实战。
              </p>
            </div>

            {/* Quick Daily Target Control */}
            <div className="rounded-2xl bg-white/15 p-3.5 backdrop-blur-sm">
              <div className="text-[11px] font-medium text-indigo-100">每日新词目标</div>
              <div className="mt-1.5 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ dailyNewWords: Math.max(5, settings.dailyNewWords - 5) })
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/20 transition hover:bg-white/30"
                  title="减少 5 词"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[3.5rem] text-center text-xl font-extrabold">
                  {settings.dailyNewWords} 词
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ dailyNewWords: Math.min(100, settings.dailyNewWords + 5) })
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/20 transition hover:bg-white/30"
                  title="增加 5 词"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-indigo-50">
                <input
                  type="checkbox"
                  checked={settings.reviewOnlyMode}
                  onChange={(e) => updateSettings({ reviewOnlyMode: e.target.checked })}
                  className="rounded border-white/40 bg-white/20 text-brand-600"
                />
                今天累了：只复习不学新词
              </label>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={seeding}
              onClick={() => navigate('study')}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-brand-700 shadow-md transition hover:bg-indigo-50 active:scale-[0.98]"
            >
              开始今日背词
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => navigate('context')}
              className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-3 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/25"
            >
              <Sparkles className="h-4 w-4" />
              AI 语境短文 & 语法巩固
            </button>
            <button
              type="button"
              onClick={() => navigate('spelling')}
              className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-3 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/25"
            >
              <Keyboard className="h-4 w-4" />
              拼写特训（可选）
            </button>
            <button
              type="button"
              onClick={() => navigate('autoplay')}
              className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-3 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/25"
            >
              <Headphones className="h-4 w-4" />
              磨耳朵自动听背
            </button>
          </div>
        </div>

        {/* 3-Step Daily Closed Loop Status */}
        <div className="grid grid-cols-1 divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="flex items-center justify-between p-4">
            <div>
              <div className="text-xs font-medium text-slate-500">① FSRS 到期复习</div>
              <div className="mt-1 text-lg font-bold">
                {revDoneToday}{' '}
                <span className="text-xs font-normal text-slate-400">
                  / 待复习 {stats.plan.dueReviews.length}
                </span>
              </div>
              {stats.plan.cappedDueCount > 0 && (
                <div className="text-[11px] text-amber-600 dark:text-amber-400">
                  已按上限保护暂缓 {stats.plan.cappedDueCount} 词
                </div>
              )}
            </div>
            <CheckCircle2
              className={`h-6 w-6 ${
                stats.plan.dueReviews.length === 0
                  ? 'text-emerald-500'
                  : 'text-slate-200 dark:text-slate-700'
              }`}
            />
          </div>

          <div className="flex items-center justify-between p-4">
            <div>
              <div className="text-xs font-medium text-slate-500">② 今日新词输入</div>
              <div className="mt-1 text-lg font-bold">
                {newDoneToday}{' '}
                <span className="text-xs font-normal text-slate-400">
                  / 目标 {settings.reviewOnlyMode ? 0 : settings.dailyNewWords}
                </span>
              </div>
            </div>
            <CheckCircle2
              className={`h-6 w-6 ${
                newDoneToday >= settings.dailyNewWords || settings.reviewOnlyMode
                  ? 'text-emerald-500'
                  : 'text-slate-200 dark:text-slate-700'
              }`}
            />
          </div>

          <button
            type="button"
            onClick={() => navigate('context')}
            className="flex items-center justify-between p-4 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/40"
          >
            <div>
              <div className="text-xs font-medium text-slate-500">③ AI 语境短文 & 语法</div>
              <div className="mt-1 text-lg font-bold">
                {contextDoneToday ? (
                  <span className="text-emerald-600 dark:text-emerald-400">今日已闭环</span>
                ) : (
                  <span className="text-brand-600 dark:text-brand-400">待巩固 →</span>
                )}
              </div>
            </div>
            <CheckCircle2
              className={`h-6 w-6 ${
                contextDoneToday ? 'text-emerald-500' : 'text-slate-200 dark:text-slate-700'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Starter-Pack Upgrade Hint */}
      {activeBook && activeBook.totalWords <= 100 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-200/80 bg-brand-50/70 px-4 py-3 text-xs dark:border-brand-900/60 dark:bg-brand-950/40">
          <div className="flex items-center gap-2 text-brand-900 dark:text-brand-200">
            <CloudDownload className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
            <span>
              当前为 <strong>{activeBook.totalWords} 词精编体验包</strong>，可在词库中心一键免费下载四级（2,600+）、六级、考研、雅思、托福等 13 套完整词书！
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('wordbooks')}
            className="shrink-0 font-bold text-brand-700 hover:underline dark:text-brand-300"
          >
            去下载完整词书 →
          </button>
        </div>
      )}

      {/* Stat Metric Tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="surface-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>连续打卡</span>
            <Flame className="h-4 w-4 text-orange-500" />
          </div>
          <div className="mt-2 text-2xl font-extrabold">
            {stats.streak} <span className="text-xs font-normal text-slate-400">天</span>
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>累计接触词汇</span>
            <TrendingUp className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-extrabold">
            {stats.totalKnown} <span className="text-xs font-normal text-slate-400">词</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('wordbooks')}
          className="surface-card p-4 text-left transition hover:border-rose-300 dark:hover:border-rose-800"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>薄弱重点词</span>
            <AlertTriangle className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-rose-600 dark:text-rose-400">
            {stats.leechCount} <span className="text-xs font-normal text-slate-400">词</span>
          </div>
        </button>
        <div className="surface-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>累计专注时长</span>
            <Sparkles className="h-4 w-4 text-brand-500" />
          </div>
          <div className="mt-2 text-2xl font-extrabold">
            {stats.totalMinutes} <span className="text-xs font-normal text-slate-400">分钟</span>
          </div>
        </div>
      </div>

      {/* Mastery Distribution + Heatmap */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="surface-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold">当前词书记忆熟练度</h2>
            <button
              type="button"
              onClick={() => navigate('wordbooks')}
              className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
            >
              切换词书 →
            </button>
          </div>

          {/* Stacked Bar */}
          <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              style={{ width: `${(stats.buckets.mastered / totalBook) * 100}%` }}
              className="bg-emerald-500 transition-all"
              title={`已掌握 ${stats.buckets.mastered}`}
            />
            <div
              style={{ width: `${(stats.buckets.familiar / totalBook) * 100}%` }}
              className="bg-sky-500 transition-all"
              title={`熟悉 ${stats.buckets.familiar}`}
            />
            <div
              style={{ width: `${(stats.buckets.learning / totalBook) * 100}%` }}
              className="bg-amber-400 transition-all"
              title={`学习中 ${stats.buckets.learning}`}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                已掌握
              </span>
              <strong>{stats.buckets.mastered}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
                较熟悉
              </span>
              <strong>{stats.buckets.familiar}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                记忆中
              </span>
              <strong>{stats.buckets.learning}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-300 dark:bg-slate-600" />
                未学习
              </span>
              <strong>{stats.buckets.unseen}</strong>
            </div>
          </div>

          <p className="mt-4 text-[11px] leading-relaxed text-slate-400">
            跨词书共享记忆进度：背完四级切换到六级或雅思时，重叠高频词会自动延续 FSRS 记忆稳定度，不重复浪费时间。
          </p>
        </div>

        <div className="surface-card p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-bold">坚持打卡热力图</h2>
            <span className="text-xs text-slate-400">FSRS-5 自适应遗忘曲线驱动</span>
          </div>
          <Heatmap logs={allLogs} days={91} />
        </div>
      </div>
    </div>
  );
}
