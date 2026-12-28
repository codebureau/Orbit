import type { Item } from './api.ts';
import { addDays, type DateOnly, dayName, daysFrom } from './dates.ts';
import { adviseDue } from './due.ts';
import { onItsWay } from './onItsWay.ts';
import { type Advice, advise, inShort, sentence } from './runningLow.ts';

/** An estimate is worth showing this long before its Act by date, and needs someone in the last 7. */
const COMING_UP_DAYS = 14;
const SOON_DAYS = 7;

/** What was left the last time Orbit learned something, plus any order that came in then. */
export type Supply = NonNullable<Item['supply']>;

type Known = Pick<Item, 'supply' | 'orderLasts' | 'kind'>;

/** When it is estimated to run out, if enough is known to say. */
export function runsOutOn({ supply, orderLasts }: Omit<Known, 'kind'>): DateOnly | null {
  if (!supply || (supply.orders > 0 && !orderLasts)) return null;
  return addDays(supply.on, supply.left + supply.orders * (orderLasts ?? 0));
}

/**
 * After getting an order on `day`. What was still left then is used up first. A service has nothing
 * left over: the next is due that long after this one.
 */
export function afterGetting(item: Known & Pick<Item, 'low'>, day: DateOnly): Supply {
  const { low } = item;
  if (item.kind === 'service') return { on: day, left: 0, orders: 1 };
  const until = low ? addDays(low.noticedOn, low.lastsDays) : runsOutOn(item);
  return { on: day, left: until ? Math.max(0, daysFrom(day, until)) : 0, orders: 1 };
}

/** Something recorded that says how much there was. `at` settles the order within a day. */
export type SupplyEvent = { day: DateOnly; at: string } & (
  | { kind: 'got' }
  /** Someone said how many days were left, or that it was Running low. */
  | { kind: 'left'; days: number }
);

/** `knownAt` gives the answers as they were at a time: a bigger pack now doesn't change past ones. */
export function supplyFrom(
  events: SupplyEvent[],
  knownAt: (at: string) => Pick<Item, 'orderLasts' | 'kind'>,
): Supply | null {
  return [...events]
    .sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at))
    .reduce<Supply | null>(
      (supply, event) =>
        event.kind === 'left'
          ? { on: event.day, left: event.days, orders: 0 }
          : afterGetting({ ...knownAt(event.at), supply, low: null }, event.day),
      null,
    );
}

/** When it arrived, or about when if nobody was sure. Only ever used for an estimate. */
export function arrivedAbout(
  order: Pick<NonNullable<Item['order']>, 'orderedOn' | 'expectedOn'>,
  arrivedOn: DateOnly | null,
  saidOn: DateOnly,
  leadDays: number | null,
  /** When the report it dealt with was noticed, which must have been before it came. */
  noticedOn?: DateOnly,
): DateOnly {
  if (arrivedOn) return arrivedOn;
  const expected = order.expectedOn ?? addDays(order.orderedOn, leadDays ?? 0);
  if (noticedOn && expected < noticedOn) return noticedOn;
  return expected < saidOn ? expected : saidOn;
}

/** What to say about an Item that needs ordering, now or soon. Running low overrides the estimate. */
export function attention(item: Item, today: DateOnly): Advice | undefined {
  if (item.order) return undefined;
  if (item.low) {
    const say = item.kind === 'service' ? adviseDue : advise;
    return say(item.low, item.leadDays, today);
  }
  const advice = estimate(item, today);
  if (!advice) return undefined;
  const day = advice.actBy ?? advice.neededBy;
  return daysFrom(today, day) < COMING_UP_DAYS ? advice : undefined;
}

function estimate(item: Item, today: DateOnly): Advice | undefined {
  const until = runsOutOn(item);
  if (!until || !item.supply) return undefined;
  const { on } = item.supply;
  const low = { noticedOn: on, lastsDays: daysFrom(on, until) };
  if (item.kind === 'service') return adviseDue(low, item.leadDays, today);
  return advise(low, item.leadDays, today, true);
}

/** Where things stand, in a few words. */
export function standing(item: Item, today: DateOnly): string {
  if (item.order) return onItsWay({ ...item, order: item.order }, today).headline;
  const now = attention(item, today);
  if (now) return inShort(now);
  const until = runsOutOn(item);
  if (until && item.kind === 'service') return `due about ${dayName(until, today)}`;
  return until ? `should last until about ${dayName(until, today)}` : 'nothing needed';
}

/** What Orbit will do with what it knows, so the answers can be seen to matter. */
export function plan(item: Item, today: DateOnly): string {
  if (item.order || attention(item, today)) {
    return sentence(standing(item, today)).replace(/[^?]$/, '$&.');
  }
  const service = item.kind === 'service';
  if (!item.orderLasts && !(service && item.supply)) {
    if (service) return 'Say how often it needs doing, and Orbit can tell you when it is due.';
    return 'Say how long an order lasts, and Orbit can tell you when to order before you notice.';
  }
  const advice = estimate(item, today);
  if (!advice && service) return 'Say when it is next due, and Orbit can bring it up in time.';
  if (!advice) return 'Say how much is left, and Orbit can tell you when to order.';
  const mention = addDays(advice.actBy ?? advice.neededBy, 1 - SOON_DAYS);
  const until = `${service ? 'It is due' : 'It should last until'} about ${dayName(advice.neededBy, today)}`;
  return `${until}. Orbit will bring it up about ${dayName(mention, today)}.`;
}

/** What to order: "You buy 2 × 15 kg bag." */
export function usually({ kind, pack, packs }: Item): string {
  if (!pack || kind === 'service') return '';
  return `You buy ${packs && packs > 1 ? `${packs} × ` : ''}${pack}.`;
}
