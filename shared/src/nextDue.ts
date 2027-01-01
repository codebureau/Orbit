import { addDays, addMonths, type DateOnly } from './dates.ts';

/**
 * A day something was due, and the day of the month it keeps to: what is due on the 31st is due on the
 * last day of a shorter month, then on the 31st again.
 */
export interface DueDay {
  on: DateOnly;
  day: number;
}

export const dueDay = (on: DateOnly): DueDay => ({ on, day: Number(on.slice(8)) });

/** How often is kept in days. What is said as months or years is meant as those, not as 30 or 365 days. */
function monthsIn(days: number): number | undefined {
  if (days % 365 === 0) return (days / 365) * 12;
  return days % 30 === 0 ? days / 30 : undefined;
}

function step({ on, day }: DueDay, every: number, times: number): DueDay {
  const months = monthsIn(every);
  return months
    ? { on: addMonths(on, months * times, day), day }
    : dueDay(addDays(on, every * times));
}

/** The first time it comes round after it was done, and after the one that was done. */
export function nextDue(was: DueDay, every: number, doneOn: DateOnly): DueDay {
  let times = 1;
  while (step(was, every, times).on <= doneOn) times += 1;
  return step(was, every, times);
}

/** The one due on a day someone gave. At the end of a short month, it still keeps to the day it did. */
export function dueOnDay(on: DateOnly, next?: DueDay): DueDay {
  const own = dueDay(on);
  const ends = addDays(on, 1).endsWith('-01');
  return next && ends && next.day > own.day ? { on, day: next.day } : own;
}
