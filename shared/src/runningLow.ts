import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';

/** Used the first time an Item is Running low. After that, what the Person said last time. */
export const FIRST_LASTS_DAYS = 7;

/** What is offered for how long it will last: a few days, a week, two weeks. */
export const LASTS_DAYS = [3, 7, 14];

/** The longest from noticing to the day it is Needed by. */
export const LONGEST_LASTS_DAYS = 365;

/** How long before its Act by date something is brought up, unless someone has said otherwise. */
export const SOON_DAYS = 7;

export interface RunningLow {
  noticedOn: DateOnly;
  /** How long the Person expects it to last from the day they noticed. */
  lastsDays: number;
  /** The very day it is Needed by, if they gave one. `lastsDays` is then how long until it. */
  neededOn?: DateOnly;
}

export interface Advice {
  neededBy: DateOnly;
  /** Missing until the Item has a Lead time: Orbit asks rather than guessing. */
  actBy?: DateOnly;
  /** Needs attention now or soon, rather than later. */
  soon: boolean;
  headline: string;
  detail: string;
  /** The headline alone would sound like something someone had noticed. */
  estimated?: boolean;
}

/** The headline where there is no room for the detail, which is what says it is an estimate. */
export const inShort = ({ headline, estimated }: Pick<Advice, 'headline' | 'estimated'>) =>
  estimated ? `${headline} (estimate)` : headline;

/**
 * What to tell someone about an Item that is Running low. `leadDays` 0 means bought locally.
 * `estimated`: nobody has noticed. This is only what Orbit works out, and says so, or says why.
 */
export function advise(
  low: RunningLow,
  leadDays: number | null,
  today: DateOnly,
  estimate: boolean | string = false,
  soonDays = SOON_DAYS,
): Advice {
  const estimated = estimate !== false;
  const why = typeof estimate === 'string' ? estimate : undefined;
  const neededBy = addDays(low.noticedOn, low.lastsDays);
  const byDay = !estimated && low.neededOn ? `needed by ${dayName(neededBy, today)}` : undefined;
  const actBy = leadDays === null ? undefined : addDays(neededBy, -leadDays);
  const soon = daysFrom(today, actBy ?? neededBy) < soonDays;
  const runsOut =
    why ??
    (estimated
      ? `Estimated to run out ${about(neededBy, today)}.`
      : `${sentence(byDay ?? willRunOut(neededBy, today))}.`);
  const say = (headline: string, detail: string): Advice => ({
    neededBy,
    actBy,
    soon,
    headline,
    detail,
    ...(estimated && !headline.startsWith('may ') && { estimated }),
  });

  if (daysFrom(today, neededBy) < 0) {
    if (byDay)
      return say(`was ${byDay}`, `Buy it ${leadDays === 0 ? 'today' : 'locally, or order today'}.`);
    const headline = estimated ? 'may have run out' : 'probably run out';
    const expected =
      why ?? `${estimated ? 'Estimated' : 'Expected'} to run out ${dayName(neededBy, today)}.`;
    if (leadDays === 0) return say(headline, `${expected} Buy it today.`);
    return say(headline, `${expected} Buy it locally, or order today.`);
  }
  if (leadDays === null || actBy === undefined) {
    return estimated
      ? say(`may run out ${about(neededBy, today)}`, why ?? 'That is an estimate.')
      : say(byDay ?? willRunOut(neededBy, today), '');
  }
  if (leadDays === 0) return say(`buy ${by(actBy, today)}`, runsOut);
  if (daysFrom(today, actBy) < 0) {
    return say('too late to arrive in time', `${runsOut} Buy it locally, or order today.`);
  }
  const takes = `Usually takes about ${duration(leadDays)} to arrive.`;
  return say(`order ${by(actBy, today)}`, `${runsOut} ${takes}`);
}

export const ranOutWords = (on: DateOnly, today: DateOnly) => `ran out ${dayName(on, today)}`;

/** What to tell someone about an Item they said there is none of. The day to act is the day it ran out. */
export const adviseRanOut = (on: DateOnly, leadDays: number | null, today: DateOnly): Advice => ({
  neededBy: on,
  actBy: on,
  soon: true,
  headline: ranOutWords(on, today),
  detail: leadDays === 0 ? 'Buy it today.' : 'Buy it locally, or order today.',
});

export const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

export function willRunOut(date: DateOnly, today: DateOnly): string {
  const near = daysFrom(today, date) < 2;
  return `${near ? 'probably runs out' : 'runs out about'} ${dayName(date, today)}`;
}

/** "about Monday", but "today" and "tomorrow" as they are. */
export function about(date: DateOnly, today: DateOnly): string {
  const near = Math.abs(daysFrom(today, date)) < 2;
  return `${near ? '' : 'about '}${dayName(date, today)}`;
}

const NUMBERS = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

export function duration(days: number): string {
  if (days === 1) return 'a day';
  if (days === 7) return 'a week';
  if (days === 30) return 'a month';
  if (days === 365) return 'a year';
  const count = (size: number) => NUMBERS[days / size] ?? days / size;
  if (days > 0 && days % 30 === 0) return `${count(30)} months`;
  if (days > 0 && days % 7 === 0) return `${count(7)} weeks`;
  return `${days} days`;
}

function by(date: DateOnly, today: DateOnly): string {
  return date === today ? 'today' : `by ${dayName(date, today)}`;
}
