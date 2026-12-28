import type { Item } from './api.ts';
import { addDays, type DateOnly } from './dates.ts';
import { cleanName, sameName } from './names.ts';

// What past orders were like. Nobody has to say any of it, and Orbit never fills it in.

/** What can be said about an order. Null, or missing, until someone does. */
export interface Facts {
  supplier?: string | null;
  /** In hundredths, with no currency: a Household only ever means its own. */
  price?: number | null;
  /** How its timing went. Only for one that has arrived. */
  timing?: Timing | null;
}
/** `unsure` is a real answer too: it was asked, and nobody could say. */
export type Timing = 'inTime' | 'ranOut' | 'early' | 'unsure';
export type SaidFact =
  | { what: 'supplier'; value: string | null }
  | { what: 'price'; value: number | null }
  | { what: 'timing'; value: Timing | null };

/** An order that has arrived. */
export interface Past extends Facts {
  id: string;
  orderedOn: DateOnly;
  /** Null when nobody was sure. */
  arrivedOn: DateOnly | null;
  /** Bought there and then, so it says nothing about how long one takes. */
  got?: true;
}

/** How many each Item keeps on the phone. */
export const MOST_PAST = 6;
export const SUPPLIER_LENGTH = 40;
const MOST_PRICE = 100_000_00;

export const TIMINGS: { value: Timing; label: string }[] = [
  { value: 'inTime', label: 'In time' },
  { value: 'ranOut', label: 'We’d run out' },
  { value: 'early', label: 'Too early' },
  { value: 'unsure', label: 'Not sure' },
];

/** As told in the history, where there is something to tell. */
export const timingWords = (timing: Timing | null | undefined) =>
  timing === 'inTime'
    ? 'It came in time.'
    : timing === 'ranOut'
      ? 'It had run out by then.'
      : timing === 'early' && 'It came too early.';

/** What was bought there and then had no timing to go well or badly, and nor has a service. */
export const hasTiming = ({ got }: { got?: boolean }, kind: string | null) =>
  !got && kind !== 'service';

/** What has just arrived without anyone saying how its timing went. Asked until the day after. */
export function justArrived(
  items: Item[],
  today: DateOnly,
  /** The Item to ask about before any other. */
  first?: string,
): { item: Item; one: Past } | undefined {
  const yesterday = addDays(today, -1);
  const day = ({ arrivedOn }: Past) => arrivedOn ?? '';
  return items
    .flatMap((item) => (item.past ?? []).map((one) => ({ item, one })))
    .filter(({ item, one }) => day(one) >= yesterday && !one.timing && hasTiming(one, item.kind))
    .sort(
      (a, b) =>
        Number(b.item.id === first) - Number(a.item.id === first) ||
        day(b.one).localeCompare(day(a.one)),
    )[0];
}

/** The fact as it should be kept, or undefined if it isn't one. Null takes it back. */
export function checkFact(what: string, value: unknown): string | number | null | undefined {
  if (what === 'supplier') {
    if (value === null) return null;
    const name = typeof value === 'string' ? cleanName(value) : '';
    return name && name.length <= SUPPLIER_LENGTH ? name : undefined;
  }
  if (value === null) return what === 'price' || what === 'timing' ? null : undefined;
  if (what === 'timing') return TIMINGS.find((one) => one.value === value)?.value;
  if (what !== 'price') return undefined;
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MOST_PRICE
    ? Number(value)
    : undefined;
}

/** "42.50", "42,5" or "$1,042" in hundredths. Undefined if it can't be told what was meant. */
export function readPrice(typed: string): number | undefined {
  const text = typed.replace(/[\s\p{Sc}]/gu, '');
  const found = /^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(text);
  if (!found) return undefined;
  const whole = Number(found[1]?.replace(/[.,]/g, ''));
  const price = whole * 100 + Number((found[2] ?? '').padEnd(2, '0'));
  return checkFact('price', price) === undefined ? undefined : price;
}

export const priceName = (price: number) => (price / 100).toFixed(2);

/** Where things have come from, this Item's own first, each once as it was last typed. */
export function suppliers(item: Pick<Item, 'id'>, items: Item[]): string[] {
  const from = ({ order, past = [] }: Item) =>
    [...(order ? [order] : []), ...past].flatMap(({ supplier, orderedOn }) =>
      supplier ? [{ supplier, orderedOn }] : [],
    );
  const newest = (all: Item[]) =>
    all.flatMap(from).sort((a, b) => b.orderedOn.localeCompare(a.orderedOn));
  const own = newest(items.filter(({ id }) => id === item.id));
  const others = newest(items.filter(({ id }) => id !== item.id));
  return [...own, ...others]
    .map(({ supplier }) => supplier)
    .filter((name, at, all) => all.findIndex((other) => sameName(other, name)) === at);
}

/** "from Example Pets", or who a service is with. */
export const fromWords = (supplier: string | null | undefined, kind: string | null) =>
  supplier ? `${kind === 'service' ? 'with' : 'from'} ${supplier}` : '';

/** Where it last came from and what that cost, as far as anyone has said. */
export function lastFrom({ past = [], kind }: Pick<Item, 'past' | 'kind'>): string {
  const last = past.find(({ supplier }) => supplier) ?? past[0];
  if (!last) return '';
  const cost = typeof last.price === 'number' ? priceName(last.price) : '';
  if (last.supplier) {
    return `Last ${fromWords(last.supplier, kind)}${cost && `, ${cost}`}.`;
  }
  return cost && `Last cost ${cost}.`;
}
