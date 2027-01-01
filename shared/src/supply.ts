import type { Item } from './api.ts';
import {
  type Count,
  countedAs,
  countOn,
  inUse,
  lasting,
  leftName,
  leftNow,
  shortOn,
  shortWords,
  type Use,
} from './counting.ts';
import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { adviseDue } from './due.ts';
import { adviseHeldUp, stillMatters } from './heldUp.ts';
import { dueDay, nextDue, whichDone } from './nextDue.ts';
import { onItsWay } from './onItsWay.ts';
import {
  type Advice,
  advise,
  adviseRanOut,
  inShort,
  type RunningLow,
  ranOutWords,
  SOON_DAYS,
  sentence,
} from './runningLow.ts';

/** An estimate is worth showing this long before it is brought up as needing someone. */
const COMING_UP_DAYS = 7;

/** How long before its Act by date it is brought up. */
export const soonDays = ({ soon, kind }: Pick<Item, 'soon' | 'kind'>) =>
  (kind !== 'service' && soon) || SOON_DAYS;

/** Needs doing once, rather than every so often. Once done, it is no longer kept track of. */
export const isOneOff = ({ kind, oneOff }: Pick<Item, 'kind' | 'oneOff'>) =>
  kind === 'service' && Boolean(oneOff);

/** A service that is due on a day of its own, however early or late the last one was done. */
export const keepsDay = (item: Pick<Item, 'kind' | 'oneOff' | 'nextFrom'>) =>
  item.kind === 'service' && !isOneOff(item) && item.nextFrom === 'due';

/** What keeps its day is mostly renewed or paid, so whether it needs booking is for someone to say, not to be asked. */
export const asksLead = (item: Item) => item.leadDays === null && !keepsDay(item);

/** The day a one-off needs doing by. Null if any day will do, or nobody has said. */
export function oneOffBy({ by, low }: Pick<Item, 'by' | 'low'>): DateOnly | null {
  if (by) return by === 'any' ? null : by;
  return low ? addDays(low.noticedOn, low.lastsDays) : null;
}

/** For whenever there is time, so it is never brought up. */
export const isWhenever = (item: Item) => isOneOff(item) && !item.order && !oneOffBy(item);

/** What was left the last time Orbit learned something, plus any order that came in then. */
export type Supply = NonNullable<Item['supply']>;

type Told = Pick<Item, 'orderLasts' | 'kind' | 'holds'> &
  Partial<Pick<Item, 'packs' | 'oneOff' | 'nextFrom'>>;
type Known = Told & Pick<Item, 'supply' | 'uses'>;
type Noticed = { low: RunningLow | null };

/** Set once how many there are is known, and a Routine uses them. */
function counted({ supply, uses = [] }: Pick<Item, 'supply' | 'uses'>) {
  return supply?.count && inUse(uses) ? { count: supply.count, uses } : undefined;
}

/** When one that keeps its day is next due. With no day ever given, that is counted from when it was done. */
function comesDue({ supply, orderLasts }: Pick<Item, 'supply' | 'orderLasts'>) {
  if (!supply) return undefined;
  const { on, left, orders, due = dueDay(addDays(on, left)) } = supply;
  if (!orders) return due;
  return orderLasts ? nextDue(due, orderLasts, on) : undefined;
}

/** When it is estimated to run out, if enough is known to say. */
export function runsOutOn(
  item: Pick<Item, 'supply' | 'orderLasts' | 'kind' | 'uses' | 'holds'> &
    Partial<Pick<Item, 'packs' | 'oneOff' | 'nextFrom'>>,
): DateOnly | null {
  const { supply, orderLasts, holds, packs } = item;
  if (keepsDay(item)) return comesDue(item)?.on ?? null;
  const known = counted(item);
  if (known) return shortOn(known.count, known.uses);
  if (supply?.count) {
    // No Routine uses it any more, so it lasts as long as that much of an order usually does.
    if (!orderLasts || !holds) return null;
    const { on, halves } = supply.count;
    return addDays(on, Math.round((orderLasts * halves) / (2 * holds * (packs ?? 1))));
  }
  if (!supply || (supply.orders > 0 && !orderLasts)) return null;
  return addDays(supply.on, supply.left + supply.orders * (orderLasts ?? 0));
}

/**
 * After getting an order on `day`. What was still left then is used up first. A service has nothing
 * left over: the next is due that long after this one, or after this one was due.
 */
export function afterGetting(
  { ranOut, ...known }: Known & Noticed & Pick<Item, 'ranOut'>,
  day: DateOnly,
): Supply {
  // What there is none of is what the Supply says by then, not the report from before.
  const item = ranOut ? { ...known, low: null } : known;
  const { low } = item;
  if (item.kind === 'service') {
    const due = keepsDay(item) ? dueDone(item, day) : undefined;
    return { on: day, left: 0, orders: 1, ...(due && { due }) };
  }
  const until = low ? addDays(low.noticedOn, low.lastsDays) : runsOutOn(item);
  const left = until ? Math.max(0, daysFrom(day, until)) : 0;
  return { on: day, left, orders: 1, ...withCount(countAfterGetting(item, day)) };
}

/** Missing if nobody has said when it was due. How soon someone thought it was needed isn't that. */
function dueDone(item: Known & Noticed, day: DateOnly) {
  const { orderLasts, low } = item;
  const known = comesDue(item);
  const said = low?.neededOn;
  if (said) return known && known.on === said ? known : dueDay(said);
  return known ? whichDone(known, orderLasts, day) : undefined;
}

const withCount = (count: Count | undefined) => (count ? { count } : {});

/** Only if how many there were, and how many came, are both known. */
function countAfterGetting(item: Known & Noticed, day: DateOnly): Count | undefined {
  const { low, supply, holds, packs, uses = [] } = item;
  const before = low ? lasting(low.lastsDays, uses, low.noticedOn) : supply?.count;
  if (!before || !holds || !inUse(uses)) return undefined;
  const { on, halves } = countOn(before, uses, day);
  return { on, halves: halves + 2 * holds * (packs ?? 1) };
}

/** After someone said how many days' worth there is. */
export const afterSaying = (days: number, uses: Use[], day: DateOnly): Supply => ({
  on: day,
  left: days,
  orders: 0,
  ...withCount(lasting(days, uses, day)),
});

/** After someone said how many there are. */
export const afterCounting = (halves: number, uses: Use[], day: DateOnly): Supply => ({
  on: day,
  left: 0,
  orders: 0,
  count: countedAs(halves, uses, day),
});

/** `neededOn` is the day given for what it dealt with, if one was: that is the one that is done. */
type Got = { kind: 'got'; neededOn?: DateOnly };

/** Something recorded that says how much there was. `at` settles the order within a day. */
export type SupplyEvent = { day: DateOnly; at: string } & (
  | Got
  /**
   * Someone said how many days were left, or that it was Running low until `dealtWith`. `neededOn` is the day
   * they gave then, if they did.
   */
  | { kind: 'left'; days: number; dealtWith?: string; neededOn?: DateOnly }
  | { kind: 'count'; halves: number }
);

/**
 * `knownAt` gives the answers as they were at a time: a bigger pack now doesn't change past ones.
 * `usesAt` is what took from it as things stood then, so a later change doesn't either.
 */
export function supplyFrom(
  events: SupplyEvent[],
  knownAt: (at: string) => Told,
  usesAt: (at: string) => Use[] = () => [],
): Supply | null {
  return [...events]
    .sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at))
    .reduce<Supply | null>((supply, event) => {
      if (event.kind === 'left') {
        const { dealtWith, neededOn } = event;
        const known = dealtWith && knownAt(dealtWith);
        // Noticing it doesn't move the day it was due. Only giving another does.
        if (known && keepsDay(known)) {
          const same = supply && runsOutOn({ ...known, supply, uses: [] }) === neededOn;
          if (!neededOn || same) return supply;
        }
        return afterSaying(event.days, usesAt(event.dealtWith ?? event.at), event.day);
      }
      const uses = usesAt(event.at);
      if (event.kind === 'count') return afterCounting(event.halves, uses, event.day);
      const known = knownAt(event.at);
      const { neededOn } = event;
      const low =
        neededOn && keepsDay(known) ? { noticedOn: event.day, lastsDays: 0, neededOn } : null;
      return afterGetting({ ...known, supply, uses, low }, event.day);
    }, null);
}

/** When it arrived, or about when if nobody was sure. Only ever used for an estimate. */
export function arrivedAbout(
  order: Pick<NonNullable<Item['order']>, 'orderedOn' | 'expectedOn'>,
  arrivedOn: DateOnly | null,
  saidOn: DateOnly,
  leadDays: number | null,
  /** When the report it dealt with was noticed, or it ran out, which must have been before it came. */
  noticedOn?: DateOnly,
): DateOnly {
  if (arrivedOn) return arrivedOn;
  const expected = order.expectedOn ?? addDays(order.orderedOn, leadDays ?? 0);
  if (noticedOn && expected < noticedOn) return noticedOn;
  return expected < saidOn ? expected : saidOn;
}

/**
 * What to say about an Item that needs ordering, now or soon. While it can't be, it waits, and says
 * what that means.
 */
export function attention(item: Item, today: DateOnly): Advice | undefined {
  const advice = needs(item, today);
  const { heldUp } = item;
  if (!advice || !heldUp || isOneOff(item) || !stillMatters(heldUp, today, item.ranOut))
    return advice;
  if (heldUp.until > today) return adviseHeldUp({ ...item, heldUp }, advice, today);
  if (!heldUp.unsure) return advice;
  return { ...advice, detail: `${advice.detail} See if you can now.`.trim() };
}

/** Running low overrides the estimate. */
function needs(item: Item, today: DateOnly): Advice | undefined {
  if (item.order) return undefined;
  if (isOneOff(item)) {
    const advice = estimate(item, today);
    return advice && isNear(item, advice, today) ? advice : undefined;
  }
  const { low, ranOut } = item;
  // The day it is Needed by still counts, if someone gave one.
  if (ranOut && !low?.neededOn) return adviseRanOut(ranOut.on, item.leadDays, today);
  if (low) {
    // Noticing it doesn't move the day it is due.
    const known = !low.neededOn && isSure(item) && estimate(item, today);
    if (known) return known;
    if (item.kind === 'service') return adviseDue(low, item.leadDays, today);
    const advice = advise(low, item.leadDays, today, false, soonDays(item));
    if (!ranOut) return advice;
    return {
      ...advice,
      detail: `${sentence(ranOutWords(ranOut.on, today))}. ${advice.detail}`.trim(),
    };
  }
  const advice = estimate(item, today);
  return advice && isNear(item, advice, today) ? advice : undefined;
}

const isNear = (item: Item, { actBy, neededBy }: Advice, today: DateOnly) =>
  daysFrom(today, actBy ?? neededBy) < soonDays(item) + COMING_UP_DAYS;

function estimate(item: Item, today: DateOnly): Advice | undefined {
  if (isOneOff(item)) {
    const on = oneOffBy(item);
    return on ? adviseDue({ noticedOn: on, lastsDays: 0 }, item.leadDays, today, true) : undefined;
  }
  const until = runsOutOn(item);
  if (!until || !item.supply) return undefined;
  const { on } = item.supply;
  const low = { noticedOn: on, lastsDays: daysFrom(on, until) };
  if (item.kind === 'service') return adviseDue(low, item.leadDays, today, isSure(item));
  return advise(low, item.leadDays, today, whyShort(item, until, today) ?? true, soonDays(item));
}

/** It is due on a day someone gave, or one that follows from it, rather than about then. */
export const isSure = (item: Item) =>
  keepsDay(item) && Boolean(item.supply?.due || item.supply?.orders === 0);

function whyShort(item: Item, until: DateOnly, today: DateOnly): string | undefined {
  const known = counted(item);
  if (!known) return undefined;
  const left = leftNow(known.count, known.uses, today);
  return `${sentence(shortWords(left, item.unit ?? null, until, today))}.`;
}

/** Where things stand, in a few words. */
export function standing(item: Item, today: DateOnly): string {
  if (item.order) return onItsWay({ ...item, order: item.order }, today).headline;
  const now = attention(item, today);
  if (now) return inShort(now);
  if (isOneOff(item)) {
    const on = oneOffBy(item);
    return on ? `to do by ${dayName(on, today)}` : 'for when you have time';
  }
  const known = counted(item);
  if (known) return leftName(leftNow(known.count, known.uses, today), item.unit);
  const until = runsOutOn(item);
  if (until && item.kind === 'service') {
    return `due ${isSure(item) ? '' : 'about '}${dayName(until, today)}`;
  }
  return until ? `should last until about ${dayName(until, today)}` : 'nothing needed';
}

/** What Orbit will do with what it knows, so the answers can be seen to matter. */
export function plan(item: Item, today: DateOnly): string {
  if (item.order || attention(item, today)) {
    return sentence(standing(item, today)).replace(/[^?]$/, '$&.');
  }
  if (isWhenever(item)) {
    return item.by
      ? 'It waits under “When you have time”, and Orbit won’t remind you.'
      : 'Say when it needs doing, and Orbit can bring it up in time.';
  }
  const service = item.kind === 'service';
  const known = counted(item);
  if (!known && item.uses?.length && !estimate(item, today)) {
    return 'Say about how many are left, and Orbit can tell you when to order.';
  }
  if (known && !estimate(item, today)) return `${sentence(standing(item, today))}.`;
  if (!known && !item.orderLasts && !(service && item.supply) && !isOneOff(item)) {
    if (service) return 'Say how often it needs doing, and Orbit can tell you when it is due.';
    return 'Say how long an order lasts, and Orbit can tell you when to order before you notice.';
  }
  const advice = estimate(item, today);
  if (!advice && service) return 'Say when it is next due, and Orbit can bring it up in time.';
  if (!advice) return 'Say how much is left, and Orbit can tell you when to order.';
  const mention = addDays(advice.actBy ?? advice.neededBy, 1 - soonDays(item));
  const until = isOneOff(item)
    ? `It needs doing by ${dayName(advice.neededBy, today)}`
    : known
      ? `${sentence(standing(item, today))}, enough until ${dayName(advice.neededBy, today)}`
      : `${service ? 'It is due' : 'It should last until'} ${isSure(item) ? '' : 'about '}${dayName(advice.neededBy, today)}`;
  return `${until}. Orbit will bring it up about ${dayName(mention, today)}.`;
}

/** What to order: "You buy 2 × 15 kg bag." */
export function usually({ kind, pack, packs }: Item): string {
  if (!pack || kind === 'service') return '';
  return `You buy ${packs && packs > 1 ? `${packs} × ` : ''}${pack}.`;
}
