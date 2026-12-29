import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { type Advice, about, duration, type RunningLow, SOON_DAYS } from './runningLow.ts';

/**
 * What to tell someone about something that needs doing, rather than buying. `leadDays` is how far
 * ahead to book it, and 0 means they do it themselves. `oneOff`: it has a day someone gave, rather
 * than one that is about right.
 */
export function adviseDue(
  low: RunningLow,
  leadDays: number | null,
  today: DateOnly,
  oneOff = Boolean(low.neededOn),
): Advice {
  const neededBy = addDays(low.noticedOn, low.lastsDays);
  const actBy = leadDays === null ? undefined : addDays(neededBy, -leadDays);
  const soon = daysFrom(today, actBy ?? neededBy) < SOON_DAYS;
  const day = oneOff ? dayName(neededBy, today) : about(neededBy, today);
  const by = (date: DateOnly) => (date === today ? 'today' : `by ${dayName(date, today)}`);
  const say = (headline: string, detail = ''): Advice => ({
    neededBy,
    actBy,
    soon,
    headline,
    detail,
  });

  if (daysFrom(today, neededBy) < 0) {
    return say(`was due ${day}`, leadDays === 0 ? '' : 'Book it today.');
  }
  if (!leadDays || !actBy) return say(oneOff ? `do it ${by(neededBy)}` : `due ${day}`);
  const detail = oneOff ? `It needs doing ${by(neededBy)}.` : `Due ${day}.`;
  if (daysFrom(today, actBy) < 0) return say('book today', `${detail} It may not be done in time.`);
  return say(`book ${by(actBy)}`, `${detail} Usually booked about ${duration(leadDays)} ahead.`);
}
