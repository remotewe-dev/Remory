import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  CloudDownload,
  Feather,
  Headphones,
  Keyboard,
  Layers,
  MessageSquare,
  Minus,
  Plus,
} from 'lucide-react';
import { Heatmap } from '../components/Heatmap';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import { buildDailyStudyPlan, classifyMastery } from '../engine/fsrs';
import { getSavedStudySessionSummary } from '../engine/studySessionStorage';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { StudyMixMode } from '../types';
import { calculateStreak, getLocalDateKey } from '../utils/date';

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

export function DashboardPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { navigate } = useAppStore();
  const [seeding, setSeeding] = useState(false);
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
    settings.newWordOrder,
  ]);

  const newDoneToday = stats.todayLog?.newLearnedWords.length ?? 0;
  const revDoneToday = stats.todayLog?.reviewedWords.length ?? 0;
  const contextDoneToday = Boolean(stats.todayLog?.completedContextStudio);
  const totalBook = Math.max(1, bookWords.length);
  const studyMixMode: StudyMixMode = settings.studyMixMode ?? 'mixed';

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
      allLogs,
    ]
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Apple Today Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-[#86868B]">
            {dateHeader}
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[34px]">
            今日总览
          </h1>
        </div>

        <button
          type="button"
          onClick={() => navigate('wordbooks')}
          className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] shadow-card transition hover:bg-black/[0.03] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:bg-[#2C2C2E]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.8} />
          <span>{activeBook?.name ?? '加载中…'}</span>
          <ChevronRight className="h-3.5 w-3.5 text-[#86868B]" />
        </button>
      </div>

      {/* Main Mission Card */}
      <section className="surface-card overflow-hidden">
        <div className="p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-xl space-y-2">
              <div className="text-xs font-semibold text-[#0071E3] dark:text-[#0A84FF]">
                FSRS 记忆调度
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-[#1D1D1F] dark:text-white">
                待复习 {stats.plan.dueReviews.length} 词
                {!settings.reviewOnlyMode && `，新词 ${stats.plan.newWords.length} 词`}
              </h2>
              <p className="text-[14px] leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                按遗忘曲线自动安排今日计划，背完可进入语境短文或拼写特训进一步巩固长期记忆。
              </p>
            </div>

            {/* Apple Inset Target Stepper */}
            <div className="surface-subtle px-4 py-3.5">
              <div className="text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                每日新词数
              </div>
              <div className="mt-2 flex items-center gap-3">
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
                  className="w-14 rounded-lg bg-white/80 py-0.5 text-center font-display text-xl font-semibold tabular-nums text-[#1D1D1F] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0071E3]/30 dark:bg-[#1C1C1E]/80 dark:text-white"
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
              <div className="mt-1.5 text-[10.5px] text-[#86868B]">
                {(settings.reviewCapMode ?? 'ratio') === 'ratio'
                  ? `配比复习上限 ${settings.dailyReviewCap} 词（1:${settings.reviewToNewRatio ?? 5}）`
                  : `自定义复习上限 ${settings.dailyReviewCap} 词`}
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                <input
                  type="checkbox"
                  checked={settings.reviewOnlyMode}
                  onChange={(e) => updateSettings({ reviewOnlyMode: e.target.checked })}
                  className="rounded border-black/20 accent-[#0071E3] dark:accent-[#0A84FF]"
                />
                仅复习不学新词
              </label>
            </div>
          </div>

          {/* Study Order Selector before starting */}
          {!settings.reviewOnlyMode && (
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-medium text-[#6E6E73] dark:text-[#98989D]">
                每日顺序
              </span>
              <div className="apple-segment inline-grid grid-cols-3">
                {(
                  [
                    { id: 'mixed', label: '新词复习混合' },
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
                        ? 'apple-segment-item-active px-3 py-1'
                        : 'apple-segment-item px-3 py-1'
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Apple Pill Action Row */}
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={seeding}
              onClick={() => navigate('study')}
              className="btn-primary px-6"
            >
              {savedSession
                ? `继续今日背词（${savedSession.currentIndex}/${savedSession.total}）`
                : '开始今日背词'}
              <ArrowRight className="h-4 w-4" strokeWidth={1.8} />
            </button>
            <button type="button" onClick={() => navigate('phrases')} className="btn-secondary">
              <Layers className="h-4 w-4 text-[#6E6E73] dark:text-[#98989D]" strokeWidth={1.75} />
              短语课程
            </button>
            <button type="button" onClick={() => navigate('speaking')} className="btn-secondary">
              <MessageSquare className="h-4 w-4 text-[#6E6E73] dark:text-[#98989D]" strokeWidth={1.75} />
              语音对练
            </button>
            <button type="button" onClick={() => navigate('context')} className="btn-secondary">
              <Feather className="h-4 w-4 text-[#6E6E73] dark:text-[#98989D]" strokeWidth={1.75} />
              语境短文
            </button>
            <button type="button" onClick={() => navigate('spelling')} className="btn-secondary">
              <Keyboard className="h-4 w-4 text-[#6E6E73] dark:text-[#98989D]" strokeWidth={1.75} />
              拼写特训
            </button>
            <button type="button" onClick={() => navigate('autoplay')} className="btn-secondary">
              <Headphones className="h-4 w-4 text-[#6E6E73] dark:text-[#98989D]" strokeWidth={1.75} />
              磨耳朵
            </button>
          </div>
        </div>

        {/* Hairline 3-Step Summary Footer */}
        <div className="grid grid-cols-1 divide-y divide-black/[0.06] border-t border-black/[0.06] dark:divide-white/[0.08] dark:border-white/[0.08] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="flex items-center justify-between px-6 py-4">
            <div>
              <div className="text-[11px] font-medium text-[#86868B]">到期复习</div>
              <div className="mt-0.5 font-display text-base font-semibold tabular-nums">
                {revDoneToday}
                <span className="ml-1 text-xs font-normal text-[#86868B]">
                  / 待复习 {stats.plan.dueReviews.length}
                </span>
              </div>
              {stats.plan.cappedDueCount > 0 && (
                <div className="text-[11px] text-[#86868B]">
                  暂缓 {stats.plan.cappedDueCount} 词
                </div>
              )}
            </div>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full ${
                stats.plan.dueReviews.length === 0
                  ? 'bg-[#34C759]/15 text-[#28A745] dark:bg-[#30D158]/20 dark:text-[#30D158]'
                  : 'bg-black/[0.04] text-transparent dark:bg-white/[0.06]'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
            </span>
          </div>

          <div className="flex items-center justify-between px-6 py-4">
            <div>
              <div className="text-[11px] font-medium text-[#86868B]">今日新词</div>
              <div className="mt-0.5 font-display text-base font-semibold tabular-nums">
                {newDoneToday}
                <span className="ml-1 text-xs font-normal text-[#86868B]">
                  / 目标 {settings.reviewOnlyMode ? 0 : settings.dailyNewWords}
                </span>
              </div>
            </div>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full ${
                newDoneToday >= settings.dailyNewWords || settings.reviewOnlyMode
                  ? 'bg-[#34C759]/15 text-[#28A745] dark:bg-[#30D158]/20 dark:text-[#30D158]'
                  : 'bg-black/[0.04] text-transparent dark:bg-white/[0.06]'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate('context')}
            className="flex items-center justify-between px-6 py-4 text-left transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
          >
            <div>
              <div className="text-[11px] font-medium text-[#86868B]">语境巩固</div>
              <div className="mt-0.5 text-sm font-semibold">
                {contextDoneToday ? (
                  <span className="text-[#28A745] dark:text-[#30D158]">已完成</span>
                ) : (
                  <span className="text-[#0071E3] dark:text-[#0A84FF]">前往练习</span>
                )}
              </div>
            </div>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full ${
                contextDoneToday
                  ? 'bg-[#34C759]/15 text-[#28A745] dark:bg-[#30D158]/20 dark:text-[#30D158]'
                  : 'bg-black/[0.04] text-transparent dark:bg-white/[0.06]'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
            </span>
          </button>
        </div>
      </section>

      {/* Subtle Full-Wordbook Download Hint */}
      {activeBook && activeBook.totalWords <= 100 && (
        <div className="surface-card flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs">
          <div className="flex items-center gap-2.5 text-[#6E6E73] dark:text-[#98989D]">
            <CloudDownload className="h-4 w-4 shrink-0 text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.8} />
            <span>
              当前为 {activeBook.totalWords} 词精编体验包，可在词库书架免费下载四级、六级、考研、雅思、托福等完整考纲词库。
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('wordbooks')}
            className="shrink-0 font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
          >
            浏览词书
          </button>
        </div>
      )}

      {/* Apple Health Style Metric Grid */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <div className="surface-card p-5">
          <div className="text-xs font-medium text-[#86868B]">连续打卡</div>
          <div className="mt-2 font-display text-[28px] font-semibold leading-none tabular-nums">
            {stats.streak}
            <span className="ml-1 text-xs font-normal text-[#86868B]">天</span>
          </div>
        </div>
        <div className="surface-card p-5">
          <div className="text-xs font-medium text-[#86868B]">累计接触</div>
          <div className="mt-2 font-display text-[28px] font-semibold leading-none tabular-nums">
            {stats.totalKnown}
            <span className="ml-1 text-xs font-normal text-[#86868B]">词</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('wordbooks')}
          className="surface-card p-5 text-left transition hover:scale-[1.01]"
        >
          <div className="text-xs font-medium text-[#86868B]">薄弱词汇</div>
          <div
            className={`mt-2 font-display text-[28px] font-semibold leading-none tabular-nums ${
              stats.leechCount > 0 ? 'text-[#FF3B30] dark:text-[#FF453A]' : ''
            }`}
          >
            {stats.leechCount}
            <span className="ml-1 text-xs font-normal text-[#86868B]">词</span>
          </div>
        </button>
        <div className="surface-card p-5">
          <div className="text-xs font-medium text-[#86868B]">专注时长</div>
          <div className="mt-2 font-display text-[28px] font-semibold leading-none tabular-nums">
            {stats.totalMinutes}
            <span className="ml-1 text-xs font-normal text-[#86868B]">分钟</span>
          </div>
        </div>
      </div>

      {/* macOS Storage-Style Mastery Bar + Activity Heatmap */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="surface-card p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">掌握分布</h2>
            <button
              type="button"
              onClick={() => navigate('wordbooks')}
              className="text-xs font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
            >
              管理词书
            </button>
          </div>

          <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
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

          <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
                <span className="h-2 w-2 rounded-full bg-[#0071E3] dark:bg-[#0A84FF]" />
                已掌握
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.mastered}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
                <span className="h-2 w-2 rounded-full bg-[#34C759] dark:bg-[#30D158]" />
                较熟悉
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.familiar}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
                <span className="h-2 w-2 rounded-full bg-[#FF9500] dark:bg-[#FF9F0A]" />
                记忆中
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.learning}</strong>
            </div>
            <div className="surface-subtle flex items-center justify-between px-3 py-2">
              <span className="flex items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
                <span className="h-2 w-2 rounded-full bg-black/15 dark:bg-white/20" />
                未学习
              </span>
              <strong className="font-mono tabular-nums">{stats.buckets.unseen}</strong>
            </div>
          </div>

          <p className="mt-4 text-[11px] leading-relaxed text-[#86868B]">
            不同词书之间自动共享记忆状态，切换词书无需重复背诵已掌握词汇。
          </p>
        </div>

        <div className="surface-card p-6 lg:col-span-7">
          <Heatmap logs={allLogs} />
        </div>
      </div>
    </div>
  );
}
