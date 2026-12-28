import type { Item } from './api.ts';
import { type DateOnly, daysFrom } from './dates.ts';
import { sameName } from './names.ts';
import type { Past, Timing } from './past.ts';
import { duration } from './runningLow.ts';
import { soonDays } from './supply.ts';

// What past orders say about when to order the next. Only ever offered: nothing changes by itself.

/** Fewer than this is chance. */
const ENOUGH_ORDERS = 3;
/** Closer than this isn't worth anyone's attention. */
const WORTH_DAYS = 2;
export const SOON_CHOICES = [3, 7, 14, 21];

export type Suggestion = { id: string; name: string } & (
  | { kind: 'lead'; days: number; instead: number }
  | { kind: 'soon'; days: number; instead: number; because: 'ranOut' | 'early' }
);

/** How long it took to come. Undefined if nobody knows, or it was bought there and then. */
const took = ({ orderedOn, arrivedOn, got }: Past) =>
  got || !arrivedOn ? undefined : daysFrom(orderedOn, arrivedOn);
const known = (past: Past[]) => past.map(took).filter((days) => days !== undefined);

/** The middle one, so a single very late order doesn't count for more. Of two, the longer. */
function usual(days: number[]): number {
  return [...days].sort((a, b) => a - b)[Math.floor(days.length / 2)] ?? 0;
}

/** At most one for each Item, the likeliest to help first. */
export function suggest(item: Item): Suggestion | undefined {
  if (item.kind === 'service') return undefined;
  return suggestLead(item) ?? suggestSoon(item);
}

function suggestLead({ id, name, past = [], leadDays, leadKept }: Item): Suggestion | undefined {
  const all = known(past);
  // Zero days is how buying locally is said, which this isn't.
  const days = Math.min(365, Math.max(1, usual(all)));
  if (leadDays === null || all.length < ENOUGH_ORDERS) return undefined;
  if (Math.abs(days - leadDays) < WORTH_DAYS) return undefined;
  if (leadKept && Math.abs(days - leadKept) < WORTH_DAYS) return undefined;
  return { kind: 'lead', id, name, days, instead: leadDays };
}

function suggestSoon(item: Item): Suggestion | undefined {
  const { id, name, past = [], leadDays, soonAsked } = item;
  const rated = past
    .filter(({ timing, arrivedOn }) => {
      const since = !soonAsked || (arrivedOn !== null && arrivedOn > soonAsked);
      return timing && timing !== 'unsure' && since;
    })
    .slice(0, ENOUGH_ORDERS);
  const often = (which: Timing, all = rated) =>
    all.filter(({ timing }) => timing === which).length * 2 > ENOUGH_ORDERS;
  const now = soonDays(item);
  const say = (because: 'ranOut' | 'early', days: number | undefined): Suggestion | undefined =>
    days === undefined ? undefined : { kind: 'soon', id, name, days, instead: now, because };
  // One that was slow to come would have been late however soon it was brought up.
  const slow = (one: Past) => leadDays !== null && (took(one) ?? 0) > leadDays;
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

/**
 * A new Lead time, and what goes with it: how earlier orders went says nothing about the timing it
 * will give.
 */
export function leadChanges({ past = [] }: Pick<Item, 'past'>, days: number, today: DateOnly) {
  const asked = { kind: 'answer' as const, question: 'soonAsked' as const, value: today };
  return [{ kind: 'lead' as const, days }, ...(past.length > 0 ? [asked] : [])];
}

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
        ? `about ${within(usual(all))} from ${supplier}`
        : `${within(usual(all))} from ${supplier}, once`,
    );
    return `Lately it has taken ${each.join('; ')}.`;
  }
  const all = known(past);
  if (all.length === 0) return '';
  return all.length > 1
    ? `Lately it has taken about ${within(usual(all))} to arrive.`
    : `Last time it took ${within(usual(all))} to arrive.`;
}

const within = (days: number) => (days === 0 ? 'less than a day' : duration(days));
