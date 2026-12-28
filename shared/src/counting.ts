import { addDays, type DateOnly, dayName } from './dates.ts';
import {
  type Away,
  isAway,
  LONGEST_GAP_DAYS,
  type Once,
  occurrences,
  type Part,
  type Routine,
} from './routines.ts';

// Supply of something a Routine uses. Kept in halves, so half a tablet is exact (ADR-0003).

/** How much of an Item one recipient uses each time a Routine is done. */
export interface Portion {
  id: string;
  /** Null if there is only one, so nobody needs telling whose it is. */
  name: string | null;
  itemId: string;
  halves: number;
  from: DateOnly;
  /** The first day it no longer applies, because it was changed. */
  until: DateOnly | null;
}

/** What one Routine takes from an Item, and when. */
export interface Use {
  parts: Part[];
  once?: Once[];
  away?: Away[];
  portions: Pick<Portion, 'halves' | 'from' | 'until'>[];
  done: DateOnly[];
}

/** What there was as that day started, before anything for that day or later was used. */
export interface Count {
  on: DateOnly;
  halves: number;
}

export const MOST_HOLDS = 999;
export const MOST_HALVES = 2 * 9999;
export const MOST_PORTION_HALVES = 2 * 99;

export const usesOf = (routines: Routine[], itemId: string): Use[] =>
  routines.flatMap(({ parts, once, away, done, portions = [] }) => {
    const own = portions.filter((portion) => portion.itemId === itemId);
    return own.length > 0 ? [{ parts, once, ...(away && { away }), done, portions: own }] : [];
  });

/**
 * The day a change to a Portion counts from: today, or the day after any already done, because what
 * that used has gone.
 */
export const changesFrom = (done: DateOnly[], today: DateOnly): DateOnly =>
  done.reduce((from, on) => (on >= from ? addDays(on, 1) : from), today);

/** Whether anything still takes from it, rather than only having done so. */
export const inUse = (uses: Use[]) =>
  uses.some(
    ({ parts, portions, away = [] }) =>
      away.every(({ until }) => until) &&
      parts.some(({ until }) => !until) &&
      portions.some(({ until }) => !until),
  );

const applies = ({ from, until }: Use['portions'][number], day: DateOnly) =>
  from <= day && (!until || day < until);

/** Each Portion once a day, however many parts of a Rotation fall on it. */
const amountOn = ({ portions }: Use, day: DateOnly) =>
  portions.reduce((sum, one) => sum + (applies(one, day) ? one.halves : 0), 0);

/** What is used on each day from one to before another, whether or not anyone said it was done. */
function takes(uses: Use[], from: DateOnly, before: DateOnly): Count[] {
  if (before <= from) return [];
  return uses
    .flatMap((use) => {
      const due = occurrences(use, from, addDays(before, -1)).map(({ on }) => on);
      // One that was done counts even if the pattern has since been changed.
      const done = use.done.filter((on) => on >= from && on < before);
      return [...new Set([...due, ...done])].map((on) => ({ on, halves: amountOn(use, on) }));
    })
    .filter(({ halves }) => halves > 0)
    .sort((a, b) => a.on.localeCompare(b.on));
}

/** The same Supply, as a later day starts. */
export function countOn({ on, halves }: Count, uses: Use[], day: DateOnly): Count {
  if (day <= on) return { on, halves };
  const left = takes(uses, on, day).reduce((sum, take) => Math.max(0, sum - take.halves), halves);
  return { on: day, halves: left };
}

/** As today starts, or as the first day started that there wasn't enough for. */
export function settle({ on, halves }: Count, uses: Use[], today: DateOnly): Count {
  let left = halves;
  for (const take of takes(uses, on, today)) {
    if (take.halves > left) return { on: take.on, halves: left };
    left -= take.halves;
  }
  return { on: today > on ? today : on, halves: left };
}

/** The first day there won't be enough for. */
export function shortOn(count: Count, uses: Use[]): DateOnly | null {
  let left = count.halves;
  for (const take of takes(uses, count.on, addDays(count.on, LONGEST_GAP_DAYS))) {
    if (take.halves > left) return take.on;
    left -= take.halves;
  }
  return null;
}

/** Already used for that day or later ones, because they have been done. */
/** Once a day, however many People said so. */
const usedEarly = (uses: Use[], day: DateOnly) =>
  uses.reduce(
    (sum, use) =>
      sum +
      [...new Set(use.done)].reduce((own, on) => own + (on >= day ? amountOn(use, on) : 0), 0),
    0,
  );

/** After someone said how much is left. What that day's Portions have already taken isn't in it. */
export const countedAs = (halves: number, uses: Use[], day: DateOnly): Count => ({
  on: day,
  halves: halves + usedEarly(uses, day),
});

/** What should be there now. */
export const leftNow = (count: Count, uses: Use[], today: DateOnly): number =>
  Math.max(0, countOn(count, uses, today).halves - usedEarly(uses, today));

/** About how much there is if it will last this long, or nothing if no Routine used it then. */
export function lasting(days: number, uses: Use[], day: DateOnly): Count | undefined {
  const using = (use: Use) => !isAway(use, day) && use.portions.some((one) => applies(one, day));
  if (!uses.some(using)) return undefined;
  const halves = takes(uses, day, addDays(day, days)).reduce((sum, take) => sum + take.halves, 0);
  return { on: day, halves };
}

/** "half a tablet", "1 tablet", "2½ tablets", or without the word if nobody has said it. */
export function amount(halves: number, unit?: string | null): string {
  const one = unit && single(unit);
  if (halves === 1) return one ? `half ${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${one}` : 'half';
  const number = `${halves > 1 ? Math.floor(halves / 2) : 0}${halves % 2 ? '½' : ''}`;
  if (!one) return number;
  return `${number} ${halves === 2 ? one : several(one)}`;
}

/** Whichever way someone typed it. */
const single = (unit: string) => unit.replace(/(x|ch|sh|ss)es$/i, '$1').replace(/([^s])s$/i, '$1');

/** "tablets", "boxes". */
export function several(unit: string): string {
  const one = single(unit);
  return `${one}${/(s|x|ch|sh)$/.test(one) ? 'es' : 's'}`;
}

export const leftName = (halves: number, unit?: string | null) =>
  halves > 0 ? `about ${amount(halves, unit)} left` : 'probably none left';

/** "1 tablet for Miso and half a tablet for Tofu", for one that is for doing on that day. */
export function portionNames(
  { portions = [] }: Pick<Routine, 'portions'>,
  day: DateOnly,
  /** Leaves out what is no longer kept track of. */
  items?: { id: string; unit?: string | null }[],
): string {
  const words = portions
    .filter((one) => applies(one, day) && (!items || items.some(({ id }) => id === one.itemId)))
    .map(({ name, itemId, halves }) => {
      const what = amount(halves, items?.find(({ id }) => id === itemId)?.unit);
      return name ? `${what} for ${name}` : what;
    });
  const last = words.pop();
  if (!last) return '';
  return words.length > 0 ? `${words.join(', ')} and ${last}` : last;
}

/** Why it needs ordering, instead of only when it runs out. */
export const shortWords = (left: number, unit: string | null, day: DateOnly, today: DateOnly) =>
  `${leftName(left, unit)}, not enough for ${dayName(day, today)}`;
