import { addDays, addMonths, type DateOnly, daysFrom } from './dates.ts';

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

/**
 * Which one was done: the nearest. Just after the one before `due`, that is what was done, again, such as by
 * someone who hadn't heard. Taking it for the next would skip one that nobody has dealt with.
 */
export function whichDone(due: DueDay, every: number | null, doneOn: DateOnly): DueDay {
  const before = every ? step(due, every, -1) : undefined;
  return before && daysFrom(before.on, doneOn) <= daysFrom(doneOn, due.on) ? before : due;
}
