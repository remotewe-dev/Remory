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
      return 'bg-black/[0.05] dark:bg-white/[0.07]';
    }
    if (count < 10) {
      return 'bg-[#34C759]/30 dark:bg-[#30D158]/30';
    }
    if (count < 20) {
      return 'bg-[#34C759]/55 dark:bg-[#30D158]/55';
    }
    if (count < 35) {
      return 'bg-[#34C759]/80 dark:bg-[#30D158]/80';
    }
    return 'bg-[#28A745] dark:bg-[#30D158]';
  };

  const weeks: string[][] = [];
  for (let i = 0; i < dateKeys.length; i += 7) {
    weeks.push(dateKeys.slice(i, i + 7));
  }

  return (
    <div className="space-y-2.5">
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
                    } 词${ctx ? '，已完成语境短文' : ''}`}
                    className={`h-3.5 w-3.5 rounded-[4px] transition hover:scale-125 ${getCellStyle(
                      count,
                      ctx
                    )} ${ctx ? 'ring-1 ring-[#0071E3]/70 ring-offset-1 dark:ring-[#0A84FF]/70 dark:ring-offset-[#1C1C1E]' : ''}`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#86868B]">
        <span>近 {days} 天坚持记录（蓝圈代表完成语境练习）</span>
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
  );
}
