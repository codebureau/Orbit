import type { Item } from './api.ts';
import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { sentence } from './runningLow.ts';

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

/** What to tell someone about an Item that is On its way. */
export function onItsWay(
  order: NonNullable<Item['order']>,
  low: Item['low'],
  leadDays: number | null,
  today: DateOnly,
): Waiting {
  const ordered = `Ordered ${dayName(order.orderedOn, today)}.`;
  const neededBy = low && addDays(low.noticedOn, low.lastsDays);
  const ranOut = neededBy !== null && daysFrom(today, neededBy) < 0;
  const join = (...parts: (string | false)[]) => parts.filter(Boolean).join(' ');
  const gone = ranOut && 'It has probably run out.';
  if (leadDays === null) {
    return { late: false, headline: 'on its way', detail: join(ordered, gone) };
  }
  const expectedOn = addDays(order.orderedOn, leadDays);
  const days = daysFrom(today, expectedOn);
  if (days < 0) {
    return {
      expectedOn,
      late: true,
      headline: 'has it arrived?',
      detail: `It was expected ${about(expectedOn, today)}.`,
    };
  }
  const first =
    neededBy !== null &&
    !ranOut &&
    daysFrom(neededBy, expectedOn) > 0 &&
    `It may run out first, ${about(neededBy, today)}.`;
  return {
    expectedOn,
    late: false,
    headline: `should arrive ${about(expectedOn, today)}`,
    detail: join(ordered, gone, first),
  };
}

/** Whether it is late enough to ask if it has arrived. Asked once, so it may be later than that. */
export function askArrived(item: Item, today: DateOnly): boolean {
  if (!item.order) return false;
  const { expectedOn } = onItsWay(item.order, item.low, item.leadDays, today);
  return expectedOn !== undefined && daysFrom(expectedOn, today) >= ASK_AFTER_DAYS;
}

function about(date: DateOnly, today: DateOnly): string {
  const near = Math.abs(daysFrom(today, date)) < 2;
  return `${near ? '' : 'about '}${dayName(date, today)}`;
}

/** When it might have arrived. `daysAgo` null is not knowing, which is never turned into a date. */
export function arrivalChoices(
  orderedOn: DateOnly,
  today: DateOnly,
): { value: number | null; label: string }[] {
  const most = Math.min(MOST_DAYS_AGO, Math.max(0, daysFrom(orderedOn, today)));
  const days = Array.from({ length: most + 1 }, (_, daysAgo) => ({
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
