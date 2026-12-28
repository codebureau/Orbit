/**
 * Calendar dates as "2026-03-02". A date has no time or zone, so adding days is never affected by
 * daylight saving. Only `todayIn` needs a clock.
 */
export type DateOnly = string;

const DAY = 24 * 60 * 60 * 1000;

export function todayIn(timeZone: string, now: Date): DateOnly {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function addDays(date: DateOnly, days: number): DateOnly {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

/** Whether it is a day that exists, written the way dates are kept. */
export function isDate(value: unknown): value is DateOnly {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export function daysFrom(from: DateOnly, to: DateOnly): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY);
}

/** "today", "tomorrow", "Wednesday" within the coming week, otherwise "Wed 11 Mar", with the year if it is far off. */
export function dayName(date: DateOnly, today: DateOnly): string {
  const days = daysFrom(today, date);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  const show = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-AU', { ...options, timeZone: 'UTC' }).format(new Date(date));
  if (days > 1 && days < 7) return show({ weekday: 'long' });
  const year = Math.abs(days) > 300 ? ` ${date.slice(0, 4)}` : '';
  return `${show({ weekday: 'short' })} ${show({ day: 'numeric' })} ${show({ month: 'short' })}${year}`;
}
