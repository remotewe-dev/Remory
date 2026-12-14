import type { DailyLog } from '../types';
import { getRecentDateKeys } from '../utils/date';

interface HeatmapProps {
  logs: DailyLog[];
  days?: number;
}

export function Heatmap({ logs, days = 91 }: HeatmapProps) {
  const dateKeys = getRecentDateKeys(days);
  const logMap = new Map(logs.map((l) => [l.date, l]));

  const getCellStyle = (count: number, completedContext: boolean) => {
    if (count === 0 && !completedContext) {
      return 'bg-slate-100 dark:bg-slate-800/80';
    }
    if (count < 10) {
      return 'bg-emerald-200 dark:bg-emerald-900/70';
    }
    if (count < 20) {
      return 'bg-emerald-400 dark:bg-emerald-700';
    }
    if (count < 35) {
      return 'bg-emerald-500 dark:bg-emerald-500';
    }
    return 'bg-emerald-600 dark:bg-emerald-400';
  };

  // Group into 7-day columns
  const weeks: string[][] = [];
  for (let i = 0; i < dateKeys.length; i += 7) {
    weeks.push(dateKeys.slice(i, i + 7));
  }

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex gap-1.5">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1.5">
              {week.map((dateKey) => {
                const log = logMap.get(dateKey);
                const count =
                  (log?.newLearnedWords.length ?? 0) + (log?.reviewedWords.length ?? 0);
                const ctx = Boolean(log?.completedContextStudio);
                return (
                  <div
                    key={dateKey}
                    title={`${dateKey}：新学 ${log?.newLearnedWords.length ?? 0} 词，复习 ${
                      log?.reviewedWords.length ?? 0
                    } 词${ctx ? '，已完成 AI 语境工坊 ✓' : ''}`}
                    className={`h-3.5 w-3.5 rounded-[4px] transition hover:scale-125 ${getCellStyle(
                      count,
                      ctx
                    )} ${ctx ? 'ring-1 ring-brand-500 ring-offset-1 dark:ring-offset-slate-900' : ''}`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>近 {days} 天学习打卡记录（蓝圈表示当日完成 AI 语境巩固）</span>
        <div className="flex items-center gap-1">
          <span>少</span>
          <span className="h-2.5 w-2.5 rounded-sm bg-slate-100 dark:bg-slate-800" />
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-200 dark:bg-emerald-900" />
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400 dark:bg-emerald-700" />
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-400" />
          <span>多</span>
        </div>
      </div>
    </div>
  );
}
