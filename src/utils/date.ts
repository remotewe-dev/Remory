export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getRecentDateKeys(days: number, endDate: Date = new Date()): string[] {
  const result: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(endDate);
    d.setDate(d.getDate() - i);
    result.push(getLocalDateKey(d));
  }
  return result;
}

export function calculateStreak(activeDateKeys: Set<string>, today: Date = new Date()): number {
  let streak = 0;
  const cursor = new Date(today);
  const todayKey = getLocalDateKey(cursor);

  // If today hasn't been logged yet, count streak ending yesterday
  if (!activeDateKeys.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (activeDateKeys.has(getLocalDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return streak;
}

export function formatIntervalZh(dueMs: number, nowMs: number = Date.now()): string {
  const diffMinutes = Math.max(1, Math.round((dueMs - nowMs) / 60000));
  if (diffMinutes < 60) {
    return `${diffMinutes} 分钟`;
  }
  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} 小时`;
  }
  const diffDays = Math.round(diffMinutes / 1440);
  if (diffDays < 30) {
    return `${diffDays} 天`;
  }
  if (diffDays < 365) {
    const months = (diffDays / 30).toFixed(1).replace(/\.0$/, '');
    return `${months} 个月`;
  }
  const years = (diffDays / 365).toFixed(1).replace(/\.0$/, '');
  return `${years} 年`;
}

export function normalizeWordKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function generateDailyReminderIcs(reminderTime: string): string {
  const [hourStr = '20', minuteStr = '30'] = reminderTime.split(':');
  const hour = hourStr.padStart(2, '0');
  const minute = minuteStr.padStart(2, '0');

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const dtStart = `${y}${m}${d}T${hour}${minute}00`;
  const endDate = new Date(y, now.getMonth(), now.getDate(), Number(hour), Number(minute) + 20);
  const endH = String(endDate.getHours()).padStart(2, '0');
  const endM = String(endDate.getMinutes()).padStart(2, '0');
  const dtEnd = `${y}${m}${d}T${endH}${endM}00`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LexiFlow//Daily English Study//CN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:lexiflow-daily-study-${Date.now()}@lexiflow.app`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    'RRULE:FREQ=DAILY',
    'SUMMARY:LexiFlow 语流记词 · 今日背词与 AI 语境练习',
    'DESCRIPTION:打开 LexiFlow 完成今天的 FSRS 复习、新词记忆与 AI 语境短文巩固。',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:该背今天的英语单词啦！',
    'TRIGGER:-PT5M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
