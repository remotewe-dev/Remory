import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BookOpen,
  Check,
  CloudDownload,
  Feather,
  Headphones,
  Keyboard,
  Minus,
  Plus,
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
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Editorial Minimalist Daily Mission Card */}
      <section className="surface-card overflow-hidden">
        <div className="p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => navigate('wordbooks')}
                className="inline-flex items-center gap-2 rounded-lg border border-neutral-200/90 bg-paper-50 px-2.5 py-1 text-xs font-medium text-neutral-600 transition hover:border-neutral-300 hover:text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
              >
                <BookOpen className="h-3.5 w-3.5 text-neutral-400" strokeWidth={1.75} />
                <span>{activeBook?.name ?? '加载中…'}</span>
                {activeBook && (
                  <span className="font-mono text-[10px] text-neutral-400">
                    {activeBook.cefrLevel} · {activeBook.totalWords.toLocaleString()}词
                  </span>
                )}
              </button>

              <h1 className="text-2xl font-bold tracking-tight text-neutral-950 dark:text-white sm:text-3xl">
                今日学习计划
              </h1>
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                待复习{' '}
                <strong className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {stats.plan.dueReviews.length}
                </strong>{' '}
                词
                {!settings.reviewOnlyMode && (
                  <>
                    ，新词{' '}
                    <strong className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {stats.plan.newWords.length}
                    </strong>{' '}
                    词
                  </>
                )}
                。按 FSRS 记忆曲线自动排程，背完可进入语境短文巩固。
              </p>
            </div>

            {/* Minimal Target Stepper */}
            <div className="surface-subtle px-4 py-3">
              <div className="text-[11px] font-medium text-neutral-500">每日新词目标</div>
              <div className="mt-1.5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ dailyNewWords: Math.max(5, settings.dailyNewWords - 5) })
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition hover:border-neutral-300 hover:text-neutral-950 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                  title="减少 5 词"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[3rem] text-center font-mono text-lg font-bold tabular-nums">
                  {settings.dailyNewWords}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ dailyNewWords: Math.min(100, settings.dailyNewWords + 5) })
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition hover:border-neutral-300 hover:text-neutral-950 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                  title="增加 5 词"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-neutral-500">
                <input
                  type="checkbox"
                  checked={settings.reviewOnlyMode}
                  onChange={(e) => updateSettings({ reviewOnlyMode: e.target.checked })}
                  className="rounded border-neutral-300 accent-neutral-900 dark:accent-neutral-100"
                />
                仅复习不学新词
              </label>
            </div>
          </div>

          {/* Primary & Quiet Secondary Actions */}
          <div className="mt-7 flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={seeding}
              onClick={() => navigate('study')}
              className="btn-primary px-6 py-2.5"
            >
              开始今日背词
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => navigate('context')}
              className="btn-secondary"
            >
              <Feather className="h-4 w-4 text-neutral-500" strokeWidth={1.75} />
              语境短文
            </button>
            <button
              type="button"
              onClick={() => navigate('spelling')}
              className="btn-secondary"
            >
              <Keyboard className="h-4 w-4 text-neutral-500" strokeWidth={1.75} />
              拼写特训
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

        {/* 3-Step Daily Loop Strip */}
        <div className="grid grid-cols-1 divide-y divide-neutral-200/75 border-t border-neutral-200/75 dark:divide-neutral-800/80 dark:border-neutral-800/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="flex items-center justify-between px-6 py-4">
            <div>
              <div className="text-[11px] font-medium text-neutral-400">01 · 到期复习</div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums">
                {revDoneToday}
                <span className="ml-1 text-xs font-normal text-neutral-400">
                  / 待复习 {stats.plan.dueReviews.length}
                </span>
              </div>
              {stats.plan.cappedDueCount > 0 && (
                <div className="text-[11px] text-neutral-400">
                  已按上限暂缓 {stats.plan.cappedDueCount} 词
                </div>
              )}
            </div>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full border ${
                stats.plan.dueReviews.length === 0
                  ? 'border-emerald-600/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                  : 'border-neutral-200 text-transparent dark:border-neutral-800'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
          </div>

          <div className="flex items-center justify-between px-6 py-4">
            <div>
              <div className="text-[11px] font-medium text-neutral-400">02 · 今日新词</div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums">
                {newDoneToday}
                <span className="ml-1 text-xs font-normal text-neutral-400">
                  / 目标 {settings.reviewOnlyMode ? 0 : settings.dailyNewWords}
                </span>
              </div>
            </div>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full border ${
                newDoneToday >= settings.dailyNewWords || settings.reviewOnlyMode
                  ? 'border-emerald-600/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                  : 'border-neutral-200 text-transparent dark:border-neutral-800'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate('context')}
            className="flex items-center justify-between px-6 py-4 text-left transition hover:bg-paper-50 dark:hover:bg-neutral-900/50"
          >
            <div>
              <div className="text-[11px] font-medium text-neutral-400">03 · 语境短文与语法</div>
              <div className="mt-1 text-sm font-semibold">
                {contextDoneToday ? (
                  <span className="text-emerald-700 dark:text-emerald-400">已完成</span>
                ) : (
                  <span className="text-neutral-700 dark:text-neutral-300">前往巩固 →</span>
                )}
              </div>
            </div>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full border ${
                contextDoneToday
                  ? 'border-emerald-600/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                  : 'border-neutral-200 text-transparent dark:border-neutral-800'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
          </button>
        </div>
      </section>

      {/* Quiet Starter-Pack Upgrade Notice */}
      {activeBook && activeBook.totalWords <= 100 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200/80 bg-white px-4 py-3 text-xs dark:border-neutral-800 dark:bg-[#141416]">
          <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
            <CloudDownload className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={1.75} />
            <span>
              当前为 {activeBook.totalWords} 词体验词包，可在词库中心下载四级、六级、考研、雅思、托福等数千词完整考纲词库。
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('wordbooks')}
            className="shrink-0 font-semibold text-neutral-900 underline underline-offset-4 hover:opacity-75 dark:text-white"
          >
            前往下载
          </button>
        </div>
      )}

      {/* Calm Stat Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="surface-card p-4">
          <div className="text-xs text-neutral-400">连续打卡</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
            {stats.streak}
            <span className="ml-1 font-sans text-xs font-normal text-neutral-400">天</span>
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-neutral-400">累计接触</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
            {stats.totalKnown}
            <span className="ml-1 font-sans text-xs font-normal text-neutral-400">词</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('wordbooks')}
          className="surface-card p-4 text-left transition hover:border-neutral-300 dark:hover:border-neutral-700"
        >
          <div className="text-xs text-neutral-400">薄弱重点词</div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              stats.leechCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''
            }`}
          >
            {stats.leechCount}
            <span className="ml-1 font-sans text-xs font-normal text-neutral-400">词</span>
          </div>
        </button>
        <div className="surface-card p-4">
          <div className="text-xs text-neutral-400">累计专注</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
            {stats.totalMinutes}
            <span className="ml-1 font-sans text-xs font-normal text-neutral-400">分钟</span>
          </div>
        </div>
      </div>

      {/* Mastery Breakdown & Heatmap */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="surface-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">词书掌握分布</h2>
            <button
              type="button"
              onClick={() => navigate('wordbooks')}
              className="text-xs text-neutral-400 transition hover:text-neutral-900 dark:hover:text-white"
            >
              切换词书 →
            </button>
          </div>

          {/* Monochrome Ink Depth Bar */}
          <div className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
            <div
              style={{ width: `${(stats.buckets.mastered / totalBook) * 100}%` }}
              className="bg-neutral-900 transition-all dark:bg-neutral-100"
            />
            <div
              style={{ width: `${(stats.buckets.familiar / totalBook) * 100}%` }}
              className="bg-neutral-500 transition-all dark:bg-neutral-400"
            />
            <div
              style={{ width: `${(stats.buckets.learning / totalBook) * 100}%` }}
              className="bg-neutral-300 transition-all dark:bg-neutral-600"
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                <span className="h-2 w-2 rounded-full bg-neutral-900 dark:bg-neutral-100" />
                已掌握
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.mastered}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                <span className="h-2 w-2 rounded-full bg-neutral-500 dark:bg-neutral-400" />
                较熟悉
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.familiar}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                <span className="h-2 w-2 rounded-full bg-neutral-300 dark:bg-neutral-600" />
                记忆中
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.learning}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                <span className="h-2 w-2 rounded-full border border-neutral-300 bg-white dark:border-neutral-600 dark:bg-neutral-900" />
                未学习
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.unseen}</strong>
            </div>
          </div>

          <p className="mt-4 text-[11px] leading-relaxed text-neutral-400">
            跨词书共享记忆进度：切换词书时，已掌握的重叠词会自动延续复习间隔。
          </p>
        </div>

        <div className="surface-card p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold">坚持记录</h2>
            <span className="font-mono text-[11px] text-neutral-400">FSRS-5</span>
          </div>
          <Heatmap logs={allLogs} days={91} />
        </div>
      </div>
    </div>
  );
}
