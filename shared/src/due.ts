import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { type Advice, about, duration, type RunningLow, SOON_DAYS } from './runningLow.ts';

/**
 * What to tell someone about something that needs doing, rather than buying. `leadDays` is how far
 * ahead to book it, and 0 means they do it themselves.
 */
export function adviseDue(low: RunningLow, leadDays: number | null, today: DateOnly): Advice {
  const neededBy = addDays(low.noticedOn, low.lastsDays);
  const actBy = leadDays === null ? undefined : addDays(neededBy, -leadDays);
  const soon = daysFrom(today, actBy ?? neededBy) < SOON_DAYS;
  const due = `due ${about(neededBy, today)}`;
  const say = (headline: string, detail = ''): Advice => ({
    neededBy,
    actBy,
    soon,
    headline,
    detail,
  });

  if (daysFrom(today, neededBy) < 0) {
    return say(`was due ${about(neededBy, today)}`, leadDays === 0 ? '' : 'Book it today.');
  }
  if (!leadDays || !actBy) return say(due);
  const detail = `D${due.slice(1)}.`;
  if (daysFrom(today, actBy) < 0) return say('book today', `${detail} It may not be done in time.`);
  const by = actBy === today ? 'today' : `by ${dayName(actBy, today)}`;
  return say(`book ${by}`, `${detail} Usually booked about ${duration(leadDays)} ahead.`);
}
