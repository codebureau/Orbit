import type { Item } from './api.ts';
import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { stop } from './past.ts';
import { type Advice, about, duration, ranOutWords, sentence, willRunOut } from './runningLow.ts';

// An Item that needs ordering, but can't be yet. When it is Needed by doesn't change.

/** Nobody knows when, so it is asked again after this long. */
export const ASK_AGAIN_DAYS = 7;
/** With no report to end with, it matters for this long after that day. Later is another time. */
const OVER_AFTER_DAYS = 7;
export const LONGEST_HELD_UP_DAYS = 365;
export const WHY_LENGTH = 60;

type HeldUp = NonNullable<Item['heldUp']>;
type Kept = Pick<Item, 'kind' | 'leadDays' | 'low' | 'ranOut' | 'nextFrom'>;

/** Whether it is still about what is needed now, which it is for as long as what ran out by then is. */
export const stillMatters = (
  { until, lowId }: Pick<HeldUp, 'until' | 'lowId'>,
  on: DateOnly,
  ranOut: Item['ranOut'],
) =>
  lowId !== undefined ||
  daysFrom(until, on) <= OVER_AFTER_DAYS ||
  (ranOut !== undefined && ranOut.on <= until);

/** "order", "buy", "book" or "do". */
export const verb = ({ kind, leadDays }: Pick<Item, 'kind' | 'leadDays'>) =>
  kind === 'service' ? (leadDays ? 'book' : 'do') : leadDays === 0 ? 'buy' : 'order';

/** What it is called on the card, and asked. */
export const heldUpWords = (item: Pick<Item, 'kind' | 'leadDays'>) => ({
  fact: `Can’t ${verb(item)} it yet`,
  ask: `When can you ${verb(item)} it?`,
  now: `I can ${verb(item)} it now`,
});

/** The usual reasons. Anything else is in someone's own words. */
export const reasons = ({ kind }: Pick<Item, 'kind'>) =>
  kind === 'service'
    ? ['Nobody is free', 'They are closed']
    : ['Out of stock', 'The supplier is closed'];

/** The Monday after today. */
export function nextWeek(today: DateOnly): DateOnly {
  const weekday = new Date(today).getUTCDay();
  return addDays(today, (8 - weekday) % 7 || 7);
}

/** "until Tuesday", or that nobody is sure. */
export const untilWords = ({ until, unsure }: HeldUp, today: DateOnly) =>
  unsure ? `not sure, ask again ${dayName(until, today)}` : `until ${dayName(until, today)}`;

/**
 * What to say while it is held up. `advice` is what would be said otherwise. It needs nobody until that
 * day, which is then the day to act.
 */
export function adviseHeldUp(
  item: Kept & { heldUp: HeldUp },
  advice: Advice,
  today: DateOnly,
): Advice {
  const { until, unsure, why } = item.heldUp;
  const headline = unsure
    ? `can’t ${verb(item)} it yet`
    : `${verb(item)}${verb(item) === 'do' ? ' it' : ''} from ${dayName(until, today)}`;
  const again = unsure ? `Orbit will ask again ${dayName(until, today)}.` : '';
  const detail = [why && stop(sentence(why)), whatFollows(item, advice.neededBy, today), again]
    .filter(Boolean)
    .join(' ');
  return { neededBy: advice.neededBy, actBy: until, soon: false, headline, detail };
}

/** That it may run out, or be late, and for about how long. Only ever what is likely. */
function whatFollows(item: Kept & { heldUp: HeldUp }, neededBy: DateOnly, today: DateOnly): string {
  const { until, unsure } = item.heldUp;
  const { kind, leadDays, low, ranOut, nextFrom } = item;
  const due = nextFrom === 'due' ? dayName(neededBy, today) : about(neededBy, today);
  const ready = addDays(until, leadDays ?? 0);
  const past = neededBy < today;
  const short = daysFrom(neededBy, ready);
  // Without a day to count to, that it is likely is all there is to say.
  const vague = unsure || (leadDays === null && kind !== 'service');
  if (kind === 'service' || low?.neededOn) {
    const when = low?.neededOn
      ? `${past ? 'Was needed' : 'Needed'} by ${dayName(neededBy, today)}`
      : `${past ? 'Was due' : 'Due'} ${due}`;
    if (past) {
      const done = kind === 'service' ? 'be done' : 'come';
      return vague ? `${when}.` : `${when}. It may not ${done} until ${about(ready, today)}.`;
    }
    if (short <= 0) return `${when}.`;
    return `${when}, so it may be ${vague ? '' : `about ${duration(short)} `}late.`;
  }
  const without = vague ? '' : ` You may be without it until ${about(ready, today)}.`;
  if (ranOut) return `${sentence(ranOutWords(ranOut.on, today))}.${without}`;
  if (past) {
    // Nobody has noticed, so it is only what Orbit worked out.
    const gone = low
      ? 'Probably run out.'
      : `Estimated to run out ${dayName(neededBy, today)}, so it may have.`;
    return `${gone}${without}`;
  }
  const runsOut = low
    ? sentence(willRunOut(neededBy, today))
    : `Estimated to run out ${about(neededBy, today)}`;
  if (short <= 0) return `${runsOut}.`;
  if (vague) return `${runsOut}, so you may be without it for a while.`;
  return `${runsOut}, so you may be without it for about ${duration(short)}.`;
}
