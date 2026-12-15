import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { DailyLog } from '../types';
import { getLocalDateKey } from '../utils/date';

interface HeatmapProps {
  logs: DailyLog[];
}

type CalendarViewMode = 'month' | 'heatmap';

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'];

function formatDateKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function getMondayIndex(date: Date): number {
  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6
  return (date.getDay() + 6) % 7;
}

export function Heatmap({ logs }: HeatmapProps) {
  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => getLocalDateKey(today), [today]);

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedKey, setSelectedKey] = useState<string>(todayKey);

  const logMap = useMemo(() => new Map(logs.map((l) => [l.date, l])), [logs]);

  const isCurrentMonth =
    viewYear === today.getFullYear() && viewMonth === today.getMonth();

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  // Build Monday-first monthly grid cells
  const monthGrid = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const leadingBlanks = getMondayIndex(firstDay);
    const cells: Array<{ day: number; dateKey: string } | null> = [];

    for (let i = 0; i < leadingBlanks; i += 1) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({ day: d, dateKey: formatDateKey(viewYear, viewMonth, d) });
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }

    let activeDaysInMonth = 0;
    for (let d = 1; d <= daysInMonth; d += 1) {
      const k = formatDateKey(viewYear, viewMonth, d);
      const log = logMap.get(k);
      if (
        log &&
        (log.newLearnedWords.length > 0 ||
          log.reviewedWords.length > 0 ||
          log.completedContextStudio)
      ) {
        activeDaysInMonth += 1;
      }
    }

    return { cells, activeDaysInMonth };
  }, [viewYear, viewMonth, logMap]);

  // Build 16-week (112 days) Monday-aligned heatmap grid filling full width
  const heatmapWeeks = useMemo(() => {
    const weeksCount = 16;
    const endDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const endDow = getMondayIndex(endDay);
    const sundayOfEndWeek = new Date(endDay);
    sundayOfEndWeek.setDate(endDay.getDate() + (6 - endDow));

    const startMonday = new Date(sundayOfEndWeek);
    startMonday.setDate(sundayOfEndWeek.getDate() - (weeksCount * 7 - 1));

    const weeks: Array<{ monthLabel?: string; days: Array<{ dateKey: string; isFuture: boolean }> }> =
      [];
    let prevMonth = -1;

    for (let w = 0; w < weeksCount; w += 1) {
      const days: Array<{ dateKey: string; isFuture: boolean }> = [];
      let monthLabel: string | undefined;

      for (let d = 0; d < 7; d += 1) {
        const cur = new Date(startMonday);
        cur.setDate(startMonday.getDate() + w * 7 + d);
        const key = getLocalDateKey(cur);
        const isFuture = cur.getTime() > endDay.getTime();
        if (d === 0 && cur.getMonth() !== prevMonth) {
          monthLabel = `${cur.getMonth() + 1}月`;
          prevMonth = cur.getMonth();
        }
        days.push({ dateKey: key, isFuture });
      }
      weeks.push({ monthLabel, days });
    }
    return weeks;
  }, [today]);

  const getIntensityClass = (count: number, completedContext: boolean) => {
    if (count === 0 && !completedContext) {
      return 'bg-black/[0.04] text-[#1D1D1F] dark:bg-white/[0.06] dark:text-[#F5F5F7]';
    }
    if (count < 10) {
      return 'bg-[#34C759]/20 text-[#1E7E34] dark:bg-[#30D158]/25 dark:text-[#30D158]';
    }
    if (count < 25) {
      return 'bg-[#34C759]/45 text-[#145A26] dark:bg-[#30D158]/45 dark:text-white';
    }
    if (count < 45) {
      return 'bg-[#34C759]/75 text-white dark:bg-[#30D158]/75 dark:text-white';
    }
    return 'bg-[#28A745] text-white dark:bg-[#30D158] dark:text-[#0A2612]';
  };

  const selectedLog = logMap.get(selectedKey);
  const selectedNew = selectedLog?.newLearnedWords.length ?? 0;
  const selectedRev = selectedLog?.reviewedWords.length ?? 0;
  const selectedMin = Math.round((selectedLog?.studySeconds ?? 0) / 60);
  const selectedCtx = Boolean(selectedLog?.completedContextStudio);
  const selectedHasActivity = selectedNew > 0 || selectedRev > 0 || selectedCtx;

  return (
    <div className="space-y-4">
      {/* Header + View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[#1D1D1F] dark:text-white">学习日历</h2>
          <span className="rounded-full bg-[#34C759]/15 px-2 py-0.5 text-[11px] font-medium text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]">
            本月打卡 {monthGrid.activeDaysInMonth} 天
          </span>
        </div>

        <div className="apple-segment">
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={
              viewMode === 'month' ? 'apple-segment-item-active py-1' : 'apple-segment-item py-1'
            }
          >
            月历
          </button>
          <button
            type="button"
            onClick={() => setViewMode('heatmap')}
            className={
              viewMode === 'heatmap' ? 'apple-segment-item-active py-1' : 'apple-segment-item py-1'
            }
          >
            热力图
          </button>
        </div>
      </div>

      {viewMode === 'month' ? (
        <div className="space-y-3">
          {/* Month Switcher Row */}
          <div className="flex items-center justify-between">
            <span className="font-display text-sm font-semibold tracking-tight text-[#1D1D1F] dark:text-white">
              {viewYear} 年 {viewMonth + 1} 月
            </span>
            <div className="flex items-center gap-1.5">
              {!isCurrentMonth && (
                <button
                  type="button"
                  onClick={() => {
                    setViewYear(today.getFullYear());
                    setViewMonth(today.getMonth());
                    setSelectedKey(todayKey);
                  }}
                  className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#0071E3] transition hover:bg-black/[0.08] dark:bg-white/[0.08] dark:text-[#0A84FF]"
                >
                  回到今天
                </button>
              )}
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.04] text-[#6E6E73] transition hover:bg-black/[0.08] hover:text-[#1D1D1F] dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white"
                title="上个月"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={isCurrentMonth}
                onClick={() => shiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.04] text-[#6E6E73] transition hover:bg-black/[0.08] hover:text-[#1D1D1F] disabled:opacity-35 dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white"
                title="下个月"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-[#86868B]">
            {WEEKDAY_HEADERS.map((label) => (
              <div key={label} className="py-0.5">
                {label}
              </div>
            ))}
          </div>

          {/* Month Days Grid */}
          <div className="grid grid-cols-7 gap-1.5">
            {monthGrid.cells.map((cell, idx) => {
              if (!cell) {
                return <div key={`blank-${idx}`} className="h-9" />;
              }
              const log = logMap.get(cell.dateKey);
              const count =
                (log?.newLearnedWords.length ?? 0) + (log?.reviewedWords.length ?? 0);
              const ctx = Boolean(log?.completedContextStudio);
              const isToday = cell.dateKey === todayKey;
              const isSelected = cell.dateKey === selectedKey;
              const isFuture = cell.dateKey > todayKey;

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  disabled={isFuture}
                  onClick={() => setSelectedKey(cell.dateKey)}
                  className={`relative flex h-9 flex-col items-center justify-center rounded-xl text-xs font-medium tabular-nums transition ${
                    isFuture
                      ? 'cursor-default text-[#86868B]/40'
                      : `${getIntensityClass(count, ctx)} hover:brightness-95 active:scale-95`
                  } ${
                    isToday
                      ? 'ring-2 ring-[#0071E3] font-bold dark:ring-[#0A84FF]'
                      : isSelected
                        ? 'ring-2 ring-[#1D1D1F]/35 dark:ring-white/45'
                        : ''
                  }`}
                >
                  <span>{cell.day}</span>
                  {ctx && (
                    <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[#0071E3] dark:bg-[#0A84FF]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        /* Full-Width 16-Week Heatmap View */
        <div className="space-y-2">
          <div className="grid grid-cols-[18px_1fr] items-end gap-2">
            <div />
            <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-1 text-[10px] text-[#86868B]">
              {heatmapWeeks.map((w, i) => (
                <div key={i} className="truncate">
                  {w.monthLabel ?? ''}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-[18px_1fr] gap-2">
            <div className="grid grid-rows-7 gap-1 text-[10px] leading-none text-[#86868B]">
              {WEEKDAY_HEADERS.map((lbl, i) => (
                <div key={lbl} className="flex items-center">
                  {i % 2 === 0 ? lbl : ''}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-1">
              {heatmapWeeks.map((week, wIdx) => (
                <div key={wIdx} className="grid grid-rows-7 gap-1">
                  {week.days.map((d) => {
                    if (d.isFuture) {
                      return <div key={d.dateKey} className="aspect-square rounded-[4px]" />;
                    }
                    const log = logMap.get(d.dateKey);
                    const count =
                      (log?.newLearnedWords.length ?? 0) + (log?.reviewedWords.length ?? 0);
                    const ctx = Boolean(log?.completedContextStudio);
                    const isSelected = d.dateKey === selectedKey;

                    return (
                      <button
                        key={d.dateKey}
                        type="button"
                        onClick={() => setSelectedKey(d.dateKey)}
                        title={`${d.dateKey}：新学 ${log?.newLearnedWords.length ?? 0} 词，复习 ${
                          log?.reviewedWords.length ?? 0
                        } 词`}
                        className={`aspect-square w-full rounded-[4px] transition hover:scale-110 ${
                          count === 0 && !ctx
                            ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                            : count < 10
                              ? 'bg-[#34C759]/30 dark:bg-[#30D158]/30'
                              : count < 25
                                ? 'bg-[#34C759]/55 dark:bg-[#30D158]/55'
                                : count < 45
                                  ? 'bg-[#34C759]/80 dark:bg-[#30D158]/80'
                                  : 'bg-[#28A745] dark:bg-[#30D158]'
                        } ${
                          isSelected
                            ? 'ring-2 ring-[#1D1D1F] dark:ring-white'
                            : ctx
                              ? 'ring-1 ring-[#0071E3]/70 dark:ring-[#0A84FF]/70'
                              : ''
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#86868B]">
            <span>近 16 周打卡趋势（蓝点/蓝框代表完成语境练习）</span>
            <div className="flex items-center gap-1">
              <span>少</span>
              <span className="h-2.5 w-2.5 rounded-[3px] bg-black/[0.05] dark:bg-white/[0.07]" />
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#34C759]/30" />
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#34C759]/60" />
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#28A745] dark:bg-[#30D158]" />
              <span>多</span>
            </div>
          </div>
        </div>
      )}

      {/* Selected Day Interactive Detail Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 text-xs dark:bg-[#2C2C2E]/70">
        <span className="font-mono font-semibold text-[#1D1D1F] dark:text-white">
          {selectedKey}
          {selectedKey === todayKey ? '（今天）' : ''}
        </span>
        {selectedHasActivity ? (
          <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] text-[#6E6E73] dark:text-[#D1D1D6]">
            <span>
              新学 <strong className="text-[#1D1D1F] dark:text-white">{selectedNew}</strong> 词
            </span>
            <span>
              复习 <strong className="text-[#1D1D1F] dark:text-white">{selectedRev}</strong> 词
            </span>
            {selectedMin > 0 && (
              <span>
                专注 <strong className="text-[#1D1D1F] dark:text-white">{selectedMin}</strong> 分钟
              </span>
            )}
            {selectedCtx && (
              <span className="rounded-md bg-[#0071E3]/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                ✓ 语境练习
              </span>
            )}
          </div>
        ) : (
          <span className="text-[11.5px] text-[#86868B]">
            {selectedKey === todayKey ? '今日尚未打卡，开始背词点亮今天吧' : '当日无学习记录'}
          </span>
        )}
      </div>
    </div>
  );
}
