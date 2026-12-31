import type { Item } from './api.ts';
import { type DateOnly, daysFrom } from './dates.ts';
import { sameName } from './names.ts';
import { type Past, stop, supplierName, type Timing } from './past.ts';
import { duration } from './runningLow.ts';
import { soonDays } from './supply.ts';

// What past orders say about when to order the next. Only ever offered: nothing changes by itself.

/** Fewer than this is chance. */
const ENOUGH_ORDERS = 3;
/** Closer than this isn't worth anyone's attention. */
export const WORTH_DAYS = 2;
export const SOON_CHOICES = [3, 7, 14, 21, 30];

export type Suggestion = { id: string; name: string } & (
  | { kind: 'lead'; days: number; instead: number }
  | { kind: 'soon'; days: number; instead: number; because: 'ranOut' | 'early' }
);

/** How long it took to come. Undefined if nobody knows, or it was bought there and then. */
const took = ({ orderedOn, arrivedOn, got, booked }: Past) =>
  got || booked || !arrivedOn ? undefined : daysFrom(orderedOn, arrivedOn);
const known = (past: Past[]) => past.map(took).filter((days) => days !== undefined);

/** The middle one, so a single very late order doesn't count for more. Of two, the longer. */
export function usual(days: number[]): number {
  return [...days].sort((a, b) => a - b)[Math.floor(days.length / 2)] ?? 0;
}

/** At most one for each Item, the likeliest to help first. */
export function suggest(item: Item): Suggestion | undefined {
  if (item.kind === 'service') return undefined;
  return suggestLead(item) ?? suggestSoon(item);
}

/** What the Lead time would be, going by past orders. Never none, which is how buying locally is said. */
function usualLead(past: Past[]): number | undefined {
  const all = known(past.filter(({ heldUp }) => !heldUp));
  return all.length < ENOUGH_ORDERS ? undefined : Math.min(365, Math.max(1, usual(all)));
}

function suggestLead({ id, name, past = [], leadDays, leadKept }: Item): Suggestion | undefined {
  const days = usualLead(past);
  if (leadDays === null || days === undefined) return undefined;
  if (Math.abs(days - leadDays) < WORTH_DAYS) return undefined;
  if (leadKept && Math.abs(days - leadKept) < WORTH_DAYS) return undefined;
  return { kind: 'lead', id, name, days, instead: leadDays };
}

function suggestSoon(item: Item): Suggestion | undefined {
  const { id, name, past = [], leadDays, soonAsked } = item;
  const rated = past
    .filter(({ timing, arrivedOn, heldUp }) => {
      const since = !soonAsked || (arrivedOn !== null && arrivedOn > soonAsked);
      return timing && timing !== 'unsure' && !heldUp && since;
    })
    .slice(0, ENOUGH_ORDERS);
  const often = (which: Timing, all = rated) =>
    all.filter(({ timing }) => timing === which).length * 2 > ENOUGH_ORDERS;
  const now = soonDays(item);
  const say = (because: 'ranOut' | 'early', days: number | undefined): Suggestion | undefined =>
    days === undefined ? undefined : { kind: 'soon', id, name, days, instead: now, because };
  // One that was slow to come would have been late however soon it was brought up.
  const slow = (one: Past) => leadDays === null || (took(one) ?? 0) > leadDays;
  if (
    often(
      'ranOut',
      rated.filter((one) => !slow(one)),
    )
  ) {
    return say(
      'ranOut',
      SOON_CHOICES.find((days) => days > now),
    );
  }
  if (often('early')) {
    return say(
      'early',
      SOON_CHOICES.findLast((days) => days < now),
    );
  }
  return undefined;
}

/** What says a Person has settled the timing for now, so only what arrives after counts. */
const settled = (today: DateOnly) => ({
  kind: 'answer' as const,
  question: 'soonAsked' as const,
  value: today,
});
const keep = (days: number) => ({
  kind: 'answer' as const,
  question: 'leadKept' as const,
  value: days,
});

/** A new Lead time, and what goes with it: Orbit doesn't argue with what someone has just said. */
export function leadChanges({ past = [] }: Pick<Item, 'past'>, days: number, today: DateOnly) {
  const lead = { kind: 'lead' as const, days };
  if (past.length === 0) return [lead];
  const usually = usualLead(past);
  const argued = usually !== undefined && Math.abs(usually - days) >= WORTH_DAYS;
  return [lead, settled(today), ...(argued ? [keep(usually)] : [])];
}

/** Turns an offer down, along with anything else the same orders might have led to. */
export const declined = (offer: Suggestion, today: DateOnly) => [
  ...(offer.kind === 'lead' ? [keep(offer.days)] : []),
  settled(today),
];

/** As a question, and what each answer would do. */
export function suggestionWords(one: Suggestion): { ask: string; yes: string; no: string } {
  const [days, instead] = [duration(one.days), duration(one.instead)];
  if (one.kind === 'lead') {
    const local = one.instead === 0;
    return {
      ask: `${one.name} usually takes about ${days} to arrive. Allow for that${local ? '' : `, instead of ${instead}`}?`,
      yes: `Allow ${days}`,
      no: local ? 'Leave it' : `Keep ${instead}`,
    };
  }
  const why = one.because === 'ranOut' ? 'after you had run out' : 'too early';
  return {
    ask: `${one.name} has often come ${why}. Bring it up ${days} ahead, instead of ${instead}?`,
    yes: `${days.charAt(0).toUpperCase()}${days.slice(1)} ahead`,
    no: `Keep ${instead}`,
  };
}

/** How long it has taken to come, from each Supplier if there has been more than one. */
export function deliveryWords({ past = [], kind }: Pick<Item, 'past' | 'kind'>): string {
  if (kind === 'service') return '';
  const from: { supplier: string; all: number[] }[] = [];
  for (const one of past) {
    const days = took(one);
    if (days === undefined || !one.supplier) continue;
    const { supplier } = one;
    const same = from.find((other) => sameName(other.supplier, supplier));
    if (same) same.all.push(days);
    else from.push({ supplier, all: [days] });
  }
  if (from.length > 1) {
    const each = from.map(({ supplier, all }) =>
      all.length > 1
        ? `${roughly(usual(all))} from ${supplierName(supplier)}`
        : `${within(usual(all))} from ${supplierName(supplier)}, once`,
    );
    return stop(`Lately it has taken ${each.join('; ')}`);
  }
  const all = known(past);
  if (all.length === 0) return '';
  return all.length > 1
    ? `Lately it has taken ${roughly(usual(all))} to arrive.`
    : `Last time it took ${within(usual(all))} to arrive.`;
}

/** How long something took to come. */
export const within = (days: number) => (days === 0 ? 'less than a day' : duration(days));
const roughly = (days: number) => `${days === 0 ? '' : 'about '}${within(days)}`;
