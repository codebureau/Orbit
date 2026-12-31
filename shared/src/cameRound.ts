import type { DateOnly } from './dates.ts';
import { firstMonth, type Mark, placed, type Span, type Tick, ticksFrom } from './lookingBack.ts';

// How regularly Routines are done, as far as anyone has said. One nobody said was done is only Not confirmed:
// it may well have been. Never who did it, which could feel like keeping score.

export interface CameRound {
  of: { id: string; name: string };
  /** Each day it came round, but for one still to be done. Newest first. */
  days: { day: DateOnly; done: boolean }[];
}
export interface Regularity {
  id: string;
  name: string;
  words: string;
  /** Each time by itself, or how much of each month was done where there are too many to tell apart. */
  marks: Mark[];
  ticks: Tick[];
}

/** Closer than this, of the whole width, marks would touch on a phone. */
const TOUCHING = 1 / 40;
/** Fewer than this on each side is chance. */
const HALF = 4;
/** How much more, or less, of the times has to be done before it is worth saying. */
const CHANGED = 0.25;

type Days = CameRound['days'];
const doneIn = (days: Days) => days.filter(({ done }) => done).length;

function regularlyWords(days: Days): string {
  const [all, done] = [days.length, doneIn(days)];
  const every = all === 1 ? 'the one time' : all === 2 ? 'both times' : `all ${all} times`;
  if (done === 0) return `Not confirmed, ${every}.`;
  if (done === all) return all === 1 ? 'Done once.' : `Done ${every}.`;
  const times = done === 1 ? 'once' : done === 2 ? 'twice' : `${done} times`;
  const half = Math.floor(all / 2);
  const more = doneIn(days.slice(0, half)) / half - doneIn(days.slice(half)) / (all - half);
  const lately =
    half < HALF || Math.abs(more) <= CHANGED
      ? ''
      : ` ${more > 0 ? 'More' : 'Less'} often confirmed lately.`;
  return `Done ${times}, ${all - done} not confirmed.${lately}`;
}

function marksOf(days: Days, from: DateOnly, today: DateOnly): Mark[] {
  const each = days
    .map(({ day, done }) => ({ at: placed(day, from, today), high: done ? 1 : null }))
    .reverse();
  if (each.every(({ at }, n) => n === 0 || at - (each[n - 1]?.at ?? 0) >= TOUCHING)) return each;
  const months = new Map<string, Days>();
  for (const one of days) {
    const month = one.day.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), one]);
  }
  return [...months]
    .map(([month, some]) => ({
      at: placed(`${month}-01`, from, today),
      high: doneIn(some) / some.length || null,
    }))
    .reverse();
}

/** The first day any of them came round. */
export const oldestOf = (all: CameRound[]): DateOnly | undefined =>
  all.flatMap(({ days }) => days.at(-1)?.day ?? []).sort()[0];

/** Each Routine that has come round in that time, by name. `oldest` is of anything shown with them. */
export function regularity(
  all: CameRound[],
  { span, today, oldest }: { span: Span; today: DateOnly; oldest: DateOnly | undefined },
): Regularity[] {
  const first = firstMonth(span, today, oldest);
  if (!first) return [];
  const ticks = ticksFrom(first, today);
  return all
    .map(({ of, days }) => ({ of, days: days.filter(({ day }) => day.slice(0, 7) >= first) }))
    .filter(({ days }) => days.length > 0)
    .map(({ of, days }) => ({
      ...of,
      words: regularlyWords(days),
      marks: marksOf(days, `${first}-01`, today),
      ticks,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
