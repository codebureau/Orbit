import { LONGEST_ORDER_DAYS, lastedValue, MOST_LASTED, readLasted } from './answers.ts';
import { addDays, type DateOnly, daysFrom } from './dates.ts';
import { muchWords, shareOf, USUAL } from './much.ts';
import { sameName } from './names.ts';
import { priceName, stop, supplierName, type Timing } from './past.ts';
import { duration } from './runningLow.ts';
import { usual, WORTH_DAYS, within } from './suggest.ts';

// How often things are bought or done, what they cost, and whether either is changing. Only what someone said
// is counted, and what nobody said is never guessed.

/** One order, or something got there and then, or a service once it is done. */
export interface Bought {
  id: string;
  of: {
    id: string;
    name: string;
    service: boolean;
    /** What it is itself said to be to do with, for one no longer kept track of. */
    topic: string | null;
  };
  /** When it was ordered or got, or a service was done. */
  day: DateOnly;
  /** In hundredths. Null if nobody has said. */
  price: number | null;
  supplier: string | null;
  /** How many days it took to arrive, if both days are known. Never for one bought there and then, or a service. */
  took?: number;
  /** How its timing went, if anyone could say. Never for one bought there and then, or a service. */
  timing?: Exclude<Timing, 'unsure'>;
  /** How much it was next to the usual, if it wasn't that. */
  much?: string;
  /** Which product it was. Missing if that isn't known. */
  product?: string;
  /** It is what has been the usual since. */
  kept?: true;
  /** About how many days it lasted, once that is known. Never for a service. */
  lasted?: number;
  /** It came before what is bought was changed, such as to a bigger pack. */
  before?: true;
}

export type SpentBy = 'thing' | 'topic' | 'supplier' | 'month';
/** How many calendar months, with this one. Null is all there are. */
export type Span = 3 | 12 | null;

interface Sum {
  /** In hundredths. */
  total: number;
  /** How many have a cost, and how many don't. */
  priced: number;
  unpriced: number;
}
export interface Spent extends Sum {
  /** The first month counted, such as "October". Null if there is nothing at all. */
  since: string | null;
  groups: SpentGroup[];
  /** What says when the marks are. */
  ticks: Tick[];
}
export interface SpentGroup extends Sum {
  key: string;
  name: string;
  /** Newest first. */
  those: Bought[];
  /** Left to right, over all the time looked at. Of one thing it is each time, otherwise each month. */
  marks: Mark[];
}
/** Where a month or a year starts, along the bottom. */
export interface Tick {
  /** How far along, from 0 to 1. */
  at: number;
  /** "Aug", "Aug 25" where there is more than a year, or "2025". */
  label: string;
}
export interface Mark {
  /** How far along, from 0 to 1. */
  at: number;
  /** Next to the most here, from 0 to 1. Null if no cost was given. */
  high: number | null;
}

/** The month so many before this one, as "2026-10". */
function monthsBefore(today: DateOnly, count: number): string {
  const at = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - count;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
}

/** The first one looked at. Undefined if there is nothing at all. */
export const firstMonth = (span: Span, today: DateOnly, oldest: DateOnly | undefined) =>
  span ? monthsBefore(today, span - 1) : oldest?.slice(0, 7);
/** How far along a day is, from 0 to 1. */
export const placed = (day: DateOnly, from: DateOnly, today: DateOnly) =>
  Math.min(1, Math.max(0, daysFrom(from, day) / Math.max(1, daysFrom(from, today))));

/** As many as fit under one another's marks on a phone, with none so near the end that it is cut off. */
const MOST_TICKS = 4;
const NEAR_END = 0.88;
const STEPS = [1, 2, 3, 4, 6, 12, 24, 60, 120];
const SHORT = new Intl.DateTimeFormat('en-AU', { month: 'short', timeZone: 'UTC' });

/** From the first month looked at until today. */
export function ticksFrom(first: string | undefined, today: DateOnly): Tick[] {
  if (!first) return [];
  const number = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  const [start, end] = [number(first), number(today)];
  const months = end - start + 1;
  const step = STEPS.find((size) => months / size <= MOST_TICKS) ?? months;
  // Whole years are easiest to read from their start.
  const from = step >= 12 ? Math.ceil(start / 12) * 12 : start;
  const ticks: Tick[] = [];
  for (let at = from; at <= end; at += step) {
    const year = Math.floor(at / 12);
    const day = `${year}-${String((at % 12) + 1).padStart(2, '0')}-01`;
    const month = SHORT.format(new Date(day)).slice(0, 3);
    const label = step >= 12 ? String(year) : months > 12 ? `${month} ${day.slice(2, 4)}` : month;
    ticks.push({ at: placed(day, `${first}-01`, today), label });
  }
  return ticks.filter(({ at }) => at <= NEAR_END);
}

const MONTH = new Intl.DateTimeFormat('en-AU', { month: 'long', timeZone: 'UTC' });
/** "October", with the year if it isn't this one. */
function monthName(month: string, today: DateOnly): string {
  const name = MONTH.format(new Date(`${month}-01`));
  return month.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`;
}

const sum = (those: Bought[]): Sum => ({
  total: those.reduce((total, { price }) => total + (price ?? 0), 0),
  priced: those.filter(({ price }) => price !== null).length,
  unpriced: those.filter(({ price }) => price === null).length,
});

/** What it all came to, and each part of it: the most first, or the latest month. */
export function spent(
  all: Bought[],
  {
    by,
    span,
    today,
    topicFor,
    oldest,
  }: {
    by: SpentBy;
    span: Span;
    today: DateOnly;
    /** What each is to do with, counting what it is linked with. */
    topicFor: (of: Bought['of']) => string | undefined;
    /** The first day of anything else shown with these, so that the same place is the same time in all of them. */
    oldest?: DateOnly;
  },
): Spent {
  const newest = [...all].sort((a, b) => b.day.localeCompare(a.day));
  const first = firstMonth(span, today, newest.at(-1)?.day);
  const start = firstMonth(span, today, [oldest, newest.at(-1)?.day].filter(Boolean).sort()[0]);
  const counted = newest.filter(({ day }) => first && day.slice(0, 7) >= first);

  const groups: { key: string; name: string; unknown?: boolean; those: Bought[] }[] = [];
  // Each way it was typed is only compared with the others once.
  const found = new Map<string, (typeof groups)[number]>();
  const put = (one: Bought, key: string, name: string, unknown = false) => {
    let group = found.get(key) ?? groups.find((other) => sameName(other.key, key));
    if (!group) {
      group = { key, name, unknown, those: [] };
      groups.push(group);
    }
    found.set(key, group);
    group.those.push(one);
  };
  for (const one of counted) {
    const month = one.day.slice(0, 7);
    if (by === 'thing') put(one, one.of.id, one.of.name);
    if (by === 'month') put(one, month, monthName(month, today));
    if (by === 'supplier') {
      put(one, one.supplier ?? '', one.supplier ?? 'No Supplier given', !one.supplier);
    }
    if (by === 'topic') {
      const topic = topicFor(one.of);
      put(one, topic ?? '', topic || 'No Topic', !topic);
    }
  }
  const summed = groups.map(({ unknown = false, ...group }) => ({
    ...group,
    ...sum(group.those),
    unknown,
  }));
  if (by !== 'month') {
    summed.sort(
      (a, b) =>
        Number(a.unknown) - Number(b.unknown) ||
        b.total - a.total ||
        b.those.length - a.those.length ||
        a.name.localeCompare(b.name),
    );
  }
  return {
    ...sum(counted),
    since: first ? monthName(first, today) : null,
    ticks: ticksFrom(start, today),
    groups: summed.map(({ unknown, ...group }) => ({
      ...group,
      marks: first ? marksOf(group.those, `${start}-01`, today, by) : [],
    })),
  };
}

/** How much there is to go on, and what that came to, so that a gap is never hidden. */
export function spentWords({ total, priced, unpriced, since }: Spent): string {
  const all = priced + unpriced;
  if (!since) return 'Nothing bought or done yet.';
  if (all === 0) return `Nothing bought or done since ${since}.`;
  const things = `${all} ${all === 1 ? 'thing' : 'things'} bought or done since ${since}`;
  if (priced === 0) return `${things}, with no cost given.`;
  if (unpriced === 0) return `${things}, ${priceName(total)} in all.`;
  return `${things}. ${priced} ${priced === 1 ? 'has' : 'have'} a cost, ${priceName(total)} in all.`;
}

/** Each time by itself, or what each month came to where there are several things. */
function marksOf(those: Bought[], from: DateOnly, today: DateOnly, by: SpentBy): Mark[] {
  const sums = new Map<string, Bought[]>();
  for (const one of those) {
    const when = by === 'thing' ? one.day : `${one.day.slice(0, 7)}-01`;
    sums.set(when, [...(sums.get(when) ?? []), one]);
  }
  const each = [...sums].map(([when, some]) => ({ when, ...sum(some) }));
  const most = Math.max(1, ...each.map(({ total }) => total));
  return each
    .map(({ when, total, priced }) => ({
      at: placed(when, from, today),
      high: priced > 0 ? total / most : null,
    }))
    .sort((a, b) => a.at - b.at);
}

/** In days, but no closer than anyone would say it: whole weeks from four, and whole months from three. */
function rounded(days: number): number {
  // Already how someone would say it, such as two months.
  if (Math.round(days) % 30 === 0) return Math.max(1, Math.round(days));
  const size = days < 28 ? 1 : days < 91 ? 7 : 30;
  return Math.max(1, Math.round(days / size) * size);
}
/** "10 days", "nine weeks", "four months". */
export const roughly = (days: number) => duration(rounded(days));

/** How much the time between has to change before it is worth saying. */
const CHANGED = 1.3;

/** How often, and whether that is changing: two at the start and end of a year say nothing about it. */
function oftenWords(those: Bought[]): string {
  const times =
    those.length === 1 ? 'Once' : those.length === 2 ? 'Twice' : `${those.length} times`;
  const days = [...new Set(those.map(({ day }) => day))].sort();
  const mean = (some: DateOnly[]) =>
    daysFrom(some[0] ?? '', some.at(-1) ?? '') / Math.max(1, some.length - 1);
  if (days.length < 2) return times;
  if (days.length === 2) return `${times}, ${roughly(mean(days))} apart`;
  const often = `${times}, about every ${roughly(mean(days)).replace(/^a /, '')}`;
  // At least two gaps on each side, or one late order would look like a change.
  if (days.length < 5) return often;
  if (byProduct(those).length > 1) return often;
  // A smaller one is soon followed by another, which says nothing about how fast it is used.
  if (those.some(({ much }) => much)) return often;
  const half = Math.floor(days.length / 2);
  const [before, lately] = [mean(days.slice(0, half + 1)), mean(days.slice(half))];
  if (before > lately * CHANGED) return `${often}, and more often lately`;
  if (lately > before * CHANGED) return `${often}, and less often lately`;
  return often;
}

/** How long one really lasts, next to what it is set to. Without that, how often says as much. */
function lastsWords({ days, set }: Lasts): string {
  if (!set || !days) return '';
  if (!isOff(days, set)) return `Lasts about the ${duration(set).replace(/^a /, '')} it is set to.`;
  return `Lasts about ${roughly(days)}, but is set to ${duration(set)}.`;
}

/** How long each delivery took, latest first. Several things that were sent together came once. */
function deliveries(those: Bought[]): number[] {
  const all = new Map<string, { day: DateOnly; took: number }>();
  for (const { day, took } of those) {
    if (took !== undefined) all.set(`${day} ${took}`, { day, took });
  }
  return [...all.values()].sort((a, b) => b.day.localeCompare(a.day)).map(({ took }) => took);
}
const about = (days: number) => `${days === 0 ? '' : 'about '}${within(days)}`;

/** How long a Supplier takes, and how many times that goes by. */
function takesWords(those: Bought[]): string {
  const all = deliveries(those);
  if (all.length === 0) return '';
  if (all.length === 1) return `Took ${within(usual(all))} to arrive, the one time that is known.`;
  const longest = Math.max(...all);
  const often = `Takes ${about(usual(all))} to arrive, going by ${all.length} deliveries.`;
  // Of two, the longer is what is said already.
  return longest - usual(all) < WORTH_DAYS
    ? often
    : `${often} The longest took ${within(longest)}.`;
}

/** As many on each side, or one slow delivery would look like a change. */
const LATELY = 3;
/** Only said of one thing: a Supplier may just have been asked for something slower. */
function slowerWords(those: Bought[]): string {
  const all = deliveries(those);
  if (all.length < LATELY * 2) return '';
  const [now, before] = [usual(all.slice(0, LATELY)), usual(all.slice(LATELY))];
  const [most, least] = [Math.max(now, before), Math.min(now, before)];
  if (most - least < WORTH_DAYS || most < least * CHANGED) return '';
  return `${now > before ? 'Slower' : 'Quicker'} to arrive lately, ${about(now)} instead of ${within(before)}.`;
}

/** How often it had run out before the next one came, latest first. Nothing if it never has, or nobody said. */
function ranOutWords(those: Bought[]): string {
  const all = those.flatMap(({ timing }) => timing ?? []);
  const out = all.filter((timing) => timing === 'ranOut').length;
  if (out === 0) return '';
  // Said where that isn't all of them, so that a gap is never hidden.
  const known = those.length > all.length ? 'known ' : '';
  const times = `${known}${all.length === 1 ? 'time' : 'times'}`;
  const often =
    out < all.length
      ? `${out} of ${known && 'the '}${all.length} ${times}`
      : all.length === 1
        ? `the one ${times}`
        : all.length === 2
          ? `both ${times}`
          : `all ${out} ${times}`;
  const better = !all.slice(0, LATELY).includes('ranOut');
  return `Ran out first ${often}${better ? `, but not the last ${LATELY}` : ''}.`;
}

/** How much one was next to the usual since. */
const shareIn = ({ much, kept }: Bought) => (kept ? USUAL : shareOf(much));
const sameProduct = (one: string | null | undefined, other: string | null | undefined) =>
  sameName(one ?? '', other ?? '');

/** Each product it has been, the latest first. Only the same one says how it is changing. */
export function byProduct(those: Bought[]): { product?: string; those: Bought[] }[] {
  const all: { product?: string; those: Bought[] }[] = [];
  for (const one of [...those].sort((a, b) => b.day.localeCompare(a.day))) {
    const same = all.find(({ product }) => sameProduct(product, one.product));
    if (same) same.those.push(one);
    else all.push({ ...(one.product && { product: one.product }), those: [one] });
  }
  return all;
}

/** What is said of one product, where there are several. */
export function productWords(those: Bought[]): string {
  const days = usuallyLasts(those);
  return [`${oftenWords(those)}.`, days && `Lasts about ${roughly(days)}.`, costWords(those)]
    .filter(Boolean)
    .join(' ');
}

/** "Two products, lately Example Clumping." */
function productsWords(all: { product?: string }[]): string {
  const [latest] = all;
  return stop(
    `${all.length} products${latest?.product ? `, lately ${supplierName(latest.product)}` : ''}`,
  );
}

/** What one cost last, next to the first time in all this. Only for one product. */
function costWords(those: Bought[]): string {
  const priced = those.filter((one): one is Bought & { price: number } => one.price !== null);
  const last = priced[0];
  // One is all it came to, which is said already.
  if (priced.length < 2) return '';
  if (!last) return '';
  // Another size from before the usual changed, says nothing about the price.
  const usual = priced.filter((one) => one.before === last.before && shareIn(one) === USUAL);
  const share = shareIn(last);
  if (share !== USUAL) {
    const cost = `Last cost ${priceName(last.price)}, for ${muchWords(last.much)}.`;
    const [next] = usual;
    return next
      ? `${cost} Bought in the usual amount, that much cost about ${priceName(Math.round((next.price * share) / USUAL))}.`
      : cost;
  }
  const first = usual.at(-1);
  if (!first) return '';
  // One is all it came to, which is said already.
  if (last === first) return '';
  const now = `Last cost ${priceName(last.price)}`;
  if (last.price === first.price) return `${now}, the same as at first.`;
  return `${now}, ${last.price > first.price ? 'up' : 'down'} from ${priceName(first.price)} at first.`;
}

/** Someone saying how long there was left, sooner than this before it ran out, knew it was near. */
const NEAR_DAYS = 30;

interface Came {
  id: string;
  /** Null if nobody was sure. */
  day: DateOnly | null;
  /** When it was recorded, which settles the order within a day. */
  at: string;
  /** How much it was, in hundredths of the usual. Missing if it was that. */
  share?: number;
}
interface SaidLeft {
  day: DateOnly;
  at: string;
  days: number;
}
const after = (one: { day: DateOnly; at: string }, other: { day: DateOnly; at: string }) =>
  one.day > other.day || (one.day === other.day && one.at > other.at);

/**
 * How long each lasted, going by when it was used up: when someone said it would be, or else when the next
 * one came. What was left of one is used before the next, so buying early doesn't make it look shorter.
 */
export function lastedEach(
  /** In the order they came. */
  got: Came[],
  said: SaidLeft[],
): Map<string, number> {
  const lasted = new Map<string, number>();
  const words = [...said].sort((a, b) => (after(a, b) ? 1 : -1));
  // What came together, the same day or the next, was used together.
  const groups: { day: DateOnly | null; at: string; those: Came[] }[] = [];
  for (const one of got) {
    const { day, at } = one;
    const last = groups.at(-1);
    if (last?.day && day && daysFrom(last.day, day) <= 1) {
      last.those.push(one);
    } else groups.push({ day, at, those: [one] });
  }
  let usedUp: DateOnly = '';
  groups.forEach(({ day, at, those }, n) => {
    const next = groups[n + 1];
    if (!day || next?.day === null) return;
    const last = words.findLast(
      (one) =>
        after(one, { day, at }) &&
        !(next?.day && after(one, { day: next.day, at: next.at })) &&
        one.days <= NEAR_DAYS &&
        // Soon after it came, how much is left is a guess from how long it usually lasts.
        daysFrom(day, one.day) >= one.days,
    );
    const until = last ? addDays(last.day, last.days) : next?.day;
    if (!until) return;
    const from = usedUp > day ? usedUp : day;
    const days = Math.max(0, daysFrom(from, until));
    // The more one was, the more of that time it lasted.
    const all = those.reduce((sum, { share = USUAL }) => sum + share, 0);
    for (const { id, share = USUAL } of those) lasted.set(id, days / (all / share));
    // The latest word on it, even if that is sooner than was thought before.
    usedUp = until;
  });
  return lasted;
}

/** Fewer than this is chance. */
const ENOUGH = 3;
/** Longer ago says less about now. */
const LATEST = 6;
/** So many times the shortest at most, or they don't agree about how long one lasts. */
const ALIKE = 1.5;
/** Where nobody has said how long one lasts, less time than this may only be stocking up. */
const A_WHILE = 28;

/**
 * How many days one lasts, on average, if the latest few agree. A holiday, or buying several close together,
 * can't be told from using it faster or slower, so nothing is said until they agree again.
 */
export function usuallyLasts(
  those: Bought[],
  set?: number | null,
  /** The usual one. Any other may last longer or less. Without it, all are taken to be the same. */
  usual?: { product?: string | null },
): number | undefined {
  const named = usual?.product || byProduct(those).length > 1;
  const known = those
    .filter((one) => !usual || !named || sameProduct(one.product, usual.product))
    .sort((a, b) => b.day.localeCompare(a.day))
    .flatMap((one) => {
      const { day, lasted, before } = one;
      return (
        // As long as the usual amount would have.
        lasted === undefined || before ? [] : [{ day, days: lasted / (shareIn(one) / USUAL) }]
      );
    });
  const alike: typeof known = [];
  for (const one of known) {
    const all = [...alike, one].map(({ days }) => days);
    if (Math.max(...all) > Math.min(...all) * ALIKE) break;
    alike.push(one);
  }
  // Those got on one day say it only once.
  if (new Set(alike.map(({ day }) => day)).size < ENOUGH) return undefined;
  const total = (some: typeof known) => some.reduce((all, { days }) => all + days, 0);
  // All got before even one was meant to run out.
  if (total(alike) < (set ?? A_WHILE)) return undefined;
  const latest = alike.slice(0, LATEST);
  // Never rounded up, as each time a little would seem to be left that isn't.
  const mean = total(latest) / latest.length;
  return Math.min(LONGEST_ORDER_DAYS, Math.max(1, Math.floor(mean)));
}

/** What to record to go by that. If it is less than was said, what seemed to be left over never was. */
export function goBy(those: Bought[], days: number, now: GoingBy, today: DateOnly): GoingBy {
  const first = those
    .filter(({ before }) => !before)
    .map(({ day }) => day)
    .sort()[0];
  const less = first && first <= today && now.orderLasts !== null && days < now.orderLasts;
  if (!less) return { orderLasts: days, lastedFrom: now.lastedFrom };
  const said = [...(readLasted(now.lastedFrom) ?? []), { from: first, to: today, days }];
  return { orderLasts: days, lastedFrom: lastedValue(said.slice(-MOST_LASTED)) };
}
export interface GoingBy {
  orderLasts: number | null;
  lastedFrom: string | null;
}

/** Whether that is far enough from what it is set to for anyone to mind. */
export const isOff = (days: number, set: number | null) =>
  set === null || Math.abs(days - set) >= Math.max(2, set / 5);

/** How long one lasts by `usuallyLasts`, and how long it is set to, where that is something someone says. */
interface Lasts {
  days?: number;
  set?: number | null;
}

/** What is said of one part of it: of one thing, how that is changing. */
export function partWords(
  { total, priced, unpriced, those }: SpentGroup,
  by: SpentBy,
  lasts: Lasts = {},
): { amount: string; detail: string } {
  const things = new Set(those.map(({ of }) => of.id)).size;
  const often =
    by === 'thing'
      ? oftenWords(those)
      : `${those.length === 1 ? 'Once' : those.length === 2 ? 'Twice' : `${those.length} times`}, ${things === 1 ? '1 thing' : `${things} things`}`;
  const products = by === 'thing' ? byProduct(those) : [];
  const several = products.length > 1;
  const gap = priced > 0 && unpriced > 0 && `${unpriced} with no cost given.`;
  return {
    amount: priced > 0 ? priceName(total) : 'No cost given',
    detail: [
      `${often}.`,
      several && productsWords(products),
      by === 'thing' && lastsWords(lasts),
      by === 'thing' && !several && costWords(those),
      by === 'thing' && ranOutWords(those),
      by === 'thing' && slowerWords(those),
      by === 'supplier' && those[0]?.supplier && takesWords(those),
      gap,
    ]
      .filter(Boolean)
      .join(' '),
  };
}
