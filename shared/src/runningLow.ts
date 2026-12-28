import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';

/** Used the first time an Item is Running low. After that, what the Person said last time. */
export const FIRST_LASTS_DAYS = 7;

export interface RunningLow {
  noticedOn: DateOnly;
  /** How long the Person expects it to last from the day they noticed. */
  lastsDays: number;
}

export interface Advice {
  neededBy: DateOnly;
  /** Missing until the Item has a Lead time: Orbit asks rather than guessing. */
  actBy?: DateOnly;
  /** Needs attention within the week, rather than later. */
  soon: boolean;
  headline: string;
  detail: string;
}

/** What to tell someone about an Item that is Running low. `leadDays` 0 means bought locally. */
export function advise(low: RunningLow, leadDays: number | null, today: DateOnly): Advice {
  const neededBy = addDays(low.noticedOn, low.lastsDays);
  const actBy = leadDays === null ? undefined : addDays(neededBy, -leadDays);
  const soon = daysFrom(today, actBy ?? neededBy) < 7;
  const runsOut = `${sentence(willRunOut(neededBy, today))}.`;
  const say = (headline: string, detail: string): Advice => ({
    neededBy,
    actBy,
    soon,
    headline,
    detail,
  });

  if (daysFrom(today, neededBy) < 0) {
    const expected = `Expected to run out ${dayName(neededBy, today)}.`;
    if (leadDays === 0) return say('probably run out', `${expected} Buy it today.`);
    return say('probably run out', `${expected} Buy it locally, or order today.`);
  }
  if (leadDays === null || actBy === undefined) {
    return say(willRunOut(neededBy, today), '');
  }
  if (leadDays === 0) return say(`buy ${by(actBy, today)}`, runsOut);
  if (daysFrom(today, actBy) < 0) {
    return say('too late to arrive in time', `${runsOut} Buy it locally, or order today.`);
  }
  const takes = `Usually takes about ${duration(leadDays)} to arrive.`;
  return say(`order ${by(actBy, today)}`, `${runsOut} ${takes}`);
}

export const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function willRunOut(date: DateOnly, today: DateOnly): string {
  const near = daysFrom(today, date) < 2;
  return `${near ? 'probably runs out' : 'runs out about'} ${dayName(date, today)}`;
}

function duration(days: number): string {
  if (days === 1) return 'a day';
  if (days === 7) return 'a week';
  return days === 14 ? 'two weeks' : `${days} days`;
}

function by(date: DateOnly, today: DateOnly): string {
  return date === today ? 'today' : `by ${dayName(date, today)}`;
}
