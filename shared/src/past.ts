import type { Item } from './api.ts';
import { readBarcode } from './barcodes.ts';
import { addDays, type DateOnly } from './dates.ts';
import { muchValue, readMuch } from './much.ts';
import { cleanName, sameName } from './names.ts';
import { sentence } from './runningLow.ts';

// What past orders were like. Nobody has to say any of it, and Orbit never fills it in.

/** What can be said about an order. Null, or missing, until someone does. */
export interface Facts {
  supplier?: string | null;
  /** In hundredths, with no currency: a Household only ever means its own. */
  price?: number | null;
  /** Where it was ordered, to go back to. A web address, exactly as someone gave it. */
  link?: string | null;
  /** How its timing went. Only for one that has arrived. */
  timing?: Timing | null;
  /** How much it was next to the usual, as `readMuch` takes it. */
  much?: string | null;
  /** Which product it was, in someone's own words, and the number under its barcode. */
  product?: string | null;
  code?: string | null;
  /** Where it was different: whether that is the usual from now on. */
  again?: Again | null;
}
/** `unsure`: it is asked again when it is next time to buy. */
export type Again = 'yes' | 'once' | 'unsure';
/** `unsure` is a real answer too: it was asked, and nobody could say. */
export type Timing = 'inTime' | 'ranOut' | 'early' | 'unsure';
export type SaidFact =
  /** With its address, or without one it has none. Together, so one can't be left with another's. */
  | { what: 'supplier'; value: string | null; link?: string | null }
  | { what: 'price'; value: number | null }
  | { what: 'timing'; value: Timing | null }
  | { what: 'much'; value: string | null }
  /** With its barcode, or without one it has none. Together, so one can't be left with another's. */
  | { what: 'product'; value: string | null; code?: string | null }
  | { what: 'again'; value: Again | null };

/** An order that has arrived. */
export interface Past extends Facts {
  id: string;
  orderedOn: DateOnly;
  /** Null when nobody was sure. */
  arrivedOn: DateOnly | null;
  /** Bought there and then, so it says nothing about how long one takes. */
  got?: true;
  /** Done as a service, so its days say how far ahead it was booked. */
  booked?: true;
  /** It couldn't be ordered when it should have been, so how that went says nothing about timing. */
  heldUp?: true;
}

/** How many each Item keeps on the phone, of those ordered and again of those got there and then. */
export const MOST_PAST = 6;
/** The latest to keep, newest first. Apart, so getting some locally never hides how orders went. */
export function latest<T extends Pick<Past, 'got'>>(all: T[]): T[] {
  const kept = { got: 0, ordered: 0 };
  return all.filter(({ got }) => kept[got ? 'got' : 'ordered']++ < MOST_PAST);
}
export const SUPPLIER_LENGTH = 40;
export const PRODUCT_LENGTH = 60;
export const LINK_LENGTH = 1000;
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
      : timing === 'early'
        ? 'It came too early.'
        : undefined;

/** What was bought there and then had no timing to go well or badly, and nor has a service. */
export const hasTiming = (
  { got, booked }: { got?: boolean; booked?: boolean },
  kind: string | null,
) => !got && !booked && kind !== 'service';

/** Whether what someone said had run out was before this came, which answers how its timing went. */
export const ranOutFirst = (ranOut: Item['ranOut'], arrivedOn: DateOnly | null) =>
  ranOut !== undefined && (arrivedOn === null || ranOut.on <= arrivedOn);

/** What has just arrived without anyone saying how its timing went, until the day after. Latest first. */
export function justArrived(items: Item[], today: DateOnly): { item: Item; one: Past }[] {
  const yesterday = addDays(today, -1);
  const day = ({ arrivedOn }: Past) => arrivedOn ?? '';
  return items
    .flatMap((item) => (item.past ?? []).map((one) => ({ item, one })))
    .filter(({ item, one }) => day(one) >= yesterday && !one.timing && hasTiming(one, item.kind))
    .sort((a, b) => day(b.one).localeCompare(day(a.one)));
}

/** Only a web address, so opening it can never do anything but open a page. */
function checkLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > LINK_LENGTH) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  // A sign-in name before the address can make it look like somewhere else.
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return undefined;
  return url.href.length <= LINK_LENGTH ? url.href : undefined;
}

/** What a product is called, as it should be kept. */
export function checkProduct(value: unknown): string | undefined {
  const name = typeof value === 'string' ? cleanName(value) : '';
  return name && name.length <= PRODUCT_LENGTH ? name : undefined;
}

/** The fact as it should be kept, or undefined if it isn't one. Null takes it back. */
export function checkFact(what: string, value: unknown): string | number | null | undefined {
  if (what === 'supplier') {
    if (value === null) return null;
    const name = typeof value === 'string' ? cleanName(value) : '';
    return name && name.length <= SUPPLIER_LENGTH ? name : undefined;
  }
  if (value === null) {
    return ['link', 'price', 'timing', 'much', 'product', 'code', 'again'].includes(what)
      ? null
      : undefined;
  }
  if (what === 'product') return checkProduct(value);
  if (what === 'code') return readBarcode(value);
  if (what === 'again') {
    return ['yes', 'once', 'unsure'].find((one) => one === value);
  }
  if (what === 'link') return checkLink(value);
  if (what === 'timing') return TIMINGS.find((one) => one.value === value)?.value;
  if (what === 'much') {
    const much = readMuch(value);
    return much && muchValue(much);
  }
  if (what !== 'price') return undefined;
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MOST_PRICE
    ? Number(value)
    : undefined;
}

/** "42.50", "42,5" or "$1,042" in hundredths. Undefined if it can't be told what was meant. */
export function readPrice(typed: string): number | undefined {
  const text = typed.replace(/[\s\p{Sc}]/gu, '');
  // Three decimals, or thousands? Better to ask than to be a thousand times out.
  if (/^(\d+\.\d{3}|0,\d{3})$/.test(text)) return undefined;
  const found = /^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(text);
  if (!found) return undefined;
  const whole = Number(found[1]?.replace(/[.,]/g, ''));
  const price = whole * 100 + Number((found[2] ?? '').padEnd(2, '0'));
  return checkFact('price', price) === undefined ? undefined : price;
}

export const priceName = (price: number) => (price / 100).toFixed(2);

/**
 * Where things have come from, each once as it was last typed: this Item's own first, then those of
 * anything `alike`, such as of the same Topic.
 */
export function suppliers(
  item: Pick<Item, 'id'>,
  items: Item[],
  alike: (other: Item) => boolean = () => false,
): string[] {
  const from = ({ order, past = [] }: Item) =>
    [...(order ? [order] : []), ...past].flatMap(({ supplier, orderedOn }) =>
      supplier ? [{ supplier, orderedOn }] : [],
    );
  const newest = (all: Item[]) =>
    all.flatMap(from).sort((a, b) => b.orderedOn.localeCompare(a.orderedOn));
  const own = newest(items.filter(({ id }) => id === item.id));
  const others = items.filter(({ id }) => id !== item.id);
  const near = newest(others.filter(alike));
  return [...own, ...near, ...newest(others)]
    .map(({ supplier }) => supplier)
    .filter((name, at, all) => all.findIndex((other) => sameName(other, name)) === at);
}

/** A name as it can stand in a sentence: one written right to left mustn't reorder what follows. */
export const supplierName = (name: string) =>
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Cf}]/u.test(name) ? `\u2068${name}\u2069` : name;

/** Ends a sentence that may end with a name such as "Example Co." */
export const stop = (words: string) => (/\.\u2069?$/u.test(words) ? words : `${words}.`);

/** "from Example Pets", or who a service is with. */
export const fromWords = (supplier: string | null | undefined, kind: string | null) =>
  supplier ? `${kind === 'service' ? 'with' : 'from'} ${supplierName(supplier)}` : '';

/** The same, as what is said of it once it is done. */
export const saysFacts = ({
  supplier,
  price,
}: Pick<Facts, 'supplier' | 'price'> = {}): SaidFact[] => [
  ...(supplier ? [{ what: 'supplier' as const, value: supplier }] : []),
  ...(typeof price === 'number' ? [{ what: 'price' as const, value: price }] : []),
];

/** What it is to cost this time, next to last time. Nothing if nobody has said anything of this time. */
export function thisTime({ low, kind, past = [] }: Pick<Item, 'low' | 'kind' | 'past'>): string {
  const { supplier, price } = low?.says ?? {};
  const from = supplier && stop(sentence(fromWords(supplier, kind)));
  if (typeof price !== 'number') return from ? `${from} ${lastFrom({ past, kind })}`.trim() : '';
  const last = past.find((one) => typeof one.price === 'number');
  const before = typeof last?.price === 'number' ? `, ${priceName(last.price)} last time` : '';
  // With someone else, that is worth knowing next to what they asked.
  const other =
    last?.supplier && supplier && !sameName(last.supplier, supplier)
      ? ` ${fromWords(last.supplier, kind)}`
      : '';
  return [stop(`${priceName(price)} this time${before}${before && other}`), from]
    .filter(Boolean)
    .join(' ');
}

/** Where it last came from and what it last cost, as far as anyone has said. */
export function lastFrom({
  past = [],
  kind,
  product,
}: Pick<Item, 'past' | 'kind' | 'product'>): string {
  const [latest] = past;
  // Only where it wasn't the usual, which is said already.
  const other = latest?.product && product && !sameName(latest.product, product);
  const was = other ? stop(`Last was ${latest.product}`) : '';
  const from = past.find(({ supplier }) => supplier);
  const paid = past.find(({ price }) => typeof price === 'number');
  const cost = typeof paid?.price === 'number' ? priceName(paid.price) : '';
  const last = from && `Last ${fromWords(from.supplier, kind)}`;
  if (last && from === paid) return [was, `${last}, ${cost}.`].filter(Boolean).join(' ');
  return [was, last && stop(last), cost && `Last cost ${cost}.`].filter(Boolean).join(' ');
}
