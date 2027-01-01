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

/** The day and time in the Household. */
export interface Clock {
  today: DateOnly;
  /** Since midnight, by the clock on the wall. */
  minutes: number;
}

export function clockIn(timeZone: string, now: Date): Clock {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { today: todayIn(timeZone, now), minutes: part('hour') * 60 + part('minute') };
}

/** The moment a clock in that zone shows this time. If clocks skip it, up to an hour either side. */
export function instantOf(timeZone: string, date: DateOnly, minutes: number): Date {
  const wanted = Date.parse(date) + minutes * 60_000;
  let at = wanted;
  // The second pass is for a clock change between the first guess and the answer.
  for (let pass = 0; pass < 2; pass += 1) {
    const shown = clockIn(timeZone, new Date(at));
    at += wanted - (Date.parse(shown.today) + shown.minutes * 60_000);
  }
  return new Date(at);
}

export function addDays(date: DateOnly, days: number): DateOnly {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

/**
 * A date with no time, so clocks changing never moves it. The 31st is the last day of a short month.
 * `keeps` is the day of the month to keep to, where the date itself was moved by one of those.
 */
export function addMonths(date: DateOnly, months: number, keeps?: number): DateOnly {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(keeps ?? day, last)))
    .toISOString()
    .slice(0, 10);
}

/** Whether it is a day that exists, written the way dates are kept. */
export function isDate(value: unknown): value is DateOnly {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/** So far off that only a mistake would say it. What follows from such a day may be past the end of the calendar. */
const TOO_FAR_DAYS = 3650;
export const isNearDate = (value: unknown, today: DateOnly): value is DateOnly =>
  isDate(value) && Math.abs(daysFrom(today, value)) <= TOO_FAR_DAYS;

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
