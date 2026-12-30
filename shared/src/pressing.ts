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
