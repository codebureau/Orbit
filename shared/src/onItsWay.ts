import type { Item } from './api.ts';
import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { fromWords, stop } from './past.ts';
import { about, ranOutWords, sentence } from './runningLow.ts';

/** How long after an order was expected the Daily summary asks, once, whether it has arrived. */
const ASK_AFTER_DAYS = 2;
const MOST_DAYS_AGO = 3;

export interface Waiting {
  /** Missing until the Item has a Lead time. */
  expectedOn?: DateOnly;
  /** Expected before today, so it may have arrived without anyone saying. */
  late: boolean;
  headline: string;
  detail: string;
}

type Awaited = Pick<Item, 'low' | 'leadDays' | 'kind' | 'ranOut'> & {
  order: NonNullable<Item['order']>;
};

/** When it should come: the day given for it, or else from the Lead time. */
export function expectedOn({ order, leadDays }: Pick<Awaited, 'order' | 'leadDays'>) {
  if (order.expectedOn) return order.expectedOn;
  return leadDays === null ? undefined : addDays(order.orderedOn, leadDays);
}

/** What to tell someone about an Item that is On its way, or booked. */
export function onItsWay(item: Awaited, today: DateOnly): Waiting {
  const { order, low, kind } = item;
  const service = kind === 'service';
  const from = fromWords(order.supplier, kind);
  const ordered = `${service ? 'Booked' : 'Ordered'} ${dayName(order.orderedOn, today)}`;
  const did = stop(from ? `${ordered} ${from}` : ordered);
  const said = item.ranOut && `It ${ranOutWords(item.ranOut.on, today)}.`;
  const neededBy = service || said || !low ? null : addDays(low.noticedOn, low.lastsDays);
  const ranOut = neededBy !== null && daysFrom(today, neededBy) < 0;
  const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ');
  const gone = said || (ranOut && 'It has probably run out.');
  const expected = expectedOn(item);
  if (!expected) {
    return { late: false, headline: service ? 'booked' : 'on its way', detail: join(did, gone) };
  }
  const day = order.expectedOn ? dayName(expected, today) : about(expected, today);
  if (daysFrom(today, expected) < 0) {
    const was = service && order.expectedOn ? 'booked for' : 'expected';
    return {
      expectedOn: expected,
      late: true,
      headline: service ? 'has it been done?' : 'has it arrived?',
      detail: join(`It was ${was} ${day}.`, said),
    };
  }
  const first =
    neededBy !== null &&
    !ranOut &&
    daysFrom(neededBy, expected) > 0 &&
    `It may run out first, ${about(neededBy, today)}.`;
  const booked = order.expectedOn ? `booked for ${day}` : `should be done ${day}`;
  return {
    expectedOn: expected,
    late: false,
    headline: service ? booked : `should arrive ${day}`,
    detail: join(did, gone, first),
  };
}

/** Whether it is late enough to ask if it has arrived. Asked once, so it may be later than that. */
export function askArrived(item: Item, today: DateOnly): boolean {
  const expected = item.order && expectedOn({ order: item.order, leadDays: item.leadDays });
  return Boolean(expected) && daysFrom(expected ?? today, today) >= ASK_AFTER_DAYS;
}

/** When it might have arrived. `daysAgo` null is not knowing, which is never turned into a date. */
export function arrivalChoices(
  { orderedOn, expectedOn }: Pick<NonNullable<Item['order']>, 'orderedOn' | 'expectedOn'>,
  today: DateOnly,
): { value: number | null; label: string }[] {
  const most = Math.min(MOST_DAYS_AGO, Math.max(0, daysFrom(orderedOn, today)));
  const ago = Array.from({ length: most + 1 }, (_, daysAgo) => daysAgo);
  // The day it was booked for is the likeliest, however long ago that was.
  const given = expectedOn && expectedOn >= orderedOn ? daysFrom(expectedOn, today) : 0;
  if (given > most) ago.push(given);
  const days = ago.map((daysAgo) => ({
    value: daysAgo,
    label: sentence(dayName(addDays(today, -daysAgo), today)),
  }));
  return [...days, { value: null, label: 'Not sure' }];
}

/** The day it arrived, never before it was ordered. */
export function arrivalDay(
  orderedOn: DateOnly,
  saidOn: DateOnly,
  daysAgo: number | null,
): DateOnly | null {
  if (daysAgo === null) return null;
  const day = addDays(saidOn, -daysAgo);
  return day < orderedOn ? orderedOn : day;
}

/** Whether an arrival deals with a report. One noticed after it arrived is about running low again. */
export const dealsWith = (arrivedOn: DateOnly | null, noticedOn: DateOnly) =>
  arrivedOn === null || noticedOn <= arrivedOn;

/** Two People who both say Got it may be a day apart. Any further, and it was got twice. */
const SAME_GOT_DAYS = 1;

/**
 * Whether Got it, said on a day, is about something that came. `saidOn`: when that was said. They may
 * both be when it was noticed, and if nobody is `sure` when it came, it could be any day between.
 */
export function isSameGot(
  came: { day: DateOnly; sure: boolean; saidOn: DateOnly },
  gotOn: DateOnly,
): boolean {
  const near = (day: DateOnly) => Math.abs(daysFrom(day, gotOn)) <= SAME_GOT_DAYS;
  const between = !came.sure && came.day <= gotOn && gotOn <= came.saidOn;
  return between || near(came.day) || near(came.saidOn);
}
