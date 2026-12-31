import type { Item } from './api.ts';
import type { Clock, DateOnly } from './dates.ts';
import { dueNow, type Routine } from './routines.ts';
import { attention } from './supply.ts';

/** How much something needs someone: soon, now, or since before today. */
export type Pressing = 'soon' | 'now' | 'overdue';

const by = (day: DateOnly, today: DateOnly): Pressing =>
  day < today ? 'overdue' : day === today ? 'now' : 'soon';

/** Missing if it needs nobody yet. An Item is judged by its Act by date, or without one, by Needed by. */
export function howPressing(thing: Item | Routine, clock: Clock): Pressing | undefined {
  const { today } = clock;
  if ('parts' in thing) {
    const now = dueNow(thing, clock);
    // It is only brought up when it is for doing, even if that is the day before.
    return now && (now.on < today ? 'overdue' : 'now');
  }
  const advice = attention(thing, today);
  return advice?.soon ? by(advice.actBy ?? advice.neededBy, today) : undefined;
}

const STEPS: Record<Pressing, number> = { overdue: 0, now: 1, soon: 2 };
/** After any time of day. */
const NO_TIME = '24:00';

/**
 * Where something goes among the rest, to be compared as text: overdue, now, soon, then what needs nobody
 * yet. Within each it is by the day to act, then by a time of its own. `otherwise` is the day that counts
 * if it needs nobody.
 */
export function rank(thing: Item | Routine, clock: Clock, otherwise = '9999'): string {
  const { today } = clock;
  const pressing = howPressing(thing, clock);
  const [day = otherwise, time] =
    'parts' in thing ? timeOf(thing, clock) : [dayToAct(thing, today), NO_TIME];
  if (!pressing) return `3 ${day}`;
  // One brought up the day before is for doing today, after what can't wait until tomorrow.
  return `${STEPS[pressing]} ${day < today || pressing === 'soon' ? day : today} ${time} ${day}`;
}

function dayToAct(item: Item, today: DateOnly): DateOnly | undefined {
  const advice = attention(item, today);
  return advice?.actBy ?? advice?.neededBy;
}

/** The day it is for, and when it stops mattering if that is today, or else when it reminds someone. */
function timeOf(routine: Routine, clock: Clock): [DateOnly | undefined, string] {
  const { cutOff, remind } = routine;
  const day = dueNow(routine, clock)?.on;
  const ends = day === clock.today && cutOff && cutOff !== 'never' ? cutOff : undefined;
  return [day, ends ?? remind?.at ?? NO_TIME];
}

/** The one order things are shown in, wherever they are. Those that tie stay as they were. */
export const inOrder = <T extends Item | Routine>(things: T[], clock: Clock): T[] =>
  things
    .map((thing) => ({ thing, at: rank(thing, clock) }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ thing }) => thing);
