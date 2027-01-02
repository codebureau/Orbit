import { LONGEST_ORDER_DAYS, readUsedTo, usedToValue } from './answers.ts';
import type { Item } from './api.ts';
import { MOST_HOLDS } from './counting.ts';
import { asksMuch, readMuch, shareOf, USUAL } from './much.ts';
import { sameName } from './names.ts';
import type { Facts, Past } from './past.ts';

// The usual is what is normally bought, and what every estimate goes by. Something different is only for that
// once, until someone says that it is the usual from now on.

type Bought = Pick<Facts, 'product' | 'much' | 'again'>;
type Kept = Pick<Item, 'product'>;

/** Another product than the usual one. */
export const isOther = ({ product: usual }: Kept, { product }: Bought) =>
  Boolean(product) && !sameName(product ?? '', usual ?? '');

/** Whether it was something other than the usual, in product or amount, and still is. */
export const isDifferent = (item: Kept, one: Bought) =>
  one.again !== 'yes' && (isOther(item, one) || shareOf(one.much) !== USUAL);

/** What to ask about something that has just come, in turn. "Yes, the usual" is the end of it. */
export type Which = 'usual' | 'code' | 'much' | 'again' | 'name';

/** `skipped` has "<order> <question>", or "<item> product" for the name of the usual one, which isn't about an order. */
export function whichAsks(
  item: Item,
  one: Past,
  { mayChange, skipped }: { mayChange: boolean; skipped: string[] },
): Which[] {
  if (item.kind === 'service' || !(asksMuch(item) || item.product)) return [];
  const all: (Which | false)[] =
    !one.much && !one.product
      ? ['usual']
      : [
          isOther(item, one) && !one.code && 'code',
          Boolean(one.product) && !one.much && asksMuch(item) && 'much',
          mayChange && isDifferent(item, one) && !one.again && 'again',
          // Once it has a name, one that is different can be told apart.
          mayChange && !item.product && one.again !== 'yes' && 'name',
        ];
  return all.filter((ask): ask is Which => {
    const key = ask === 'name' ? `${item.id} product` : `${one.id} ${ask}`;
    return ask !== false && !skipped.includes(key);
  });
}

/** "Example Clumping", "5 kg", or "this much": what is to be bought from now on. */
export const gotWords = (item: Kept, one: Bought) =>
  (isOther(item, one) && one.product) || readMuch(one.much)?.words || 'this much';

type Setup = Pick<
  Item,
  'product' | 'usedTo' | 'barcode' | 'pack' | 'packs' | 'holds' | 'orderLasts'
>;
/**
 * What changes when that is the usual from now on, going by how much it was. How long it lasts is only an
 * estimate. A size nobody gave isn't made up, so it is left to be said.
 */
export function newUsual(item: Setup, one: Facts): Partial<Setup> {
  const to: Partial<Setup> = {};
  if (isOther(item, one)) {
    to.product = one.product;
    // Scanning the one before still finds it, and going back to it is one tap.
    const before = usedToValue({
      name: item.product ?? undefined,
      code: item.barcode ?? undefined,
    });
    if (before) to.usedTo = before;
    if (item.barcode || one.code) to.barcode = one.code ?? null;
  }
  const much = readMuch(one.much);
  if (!much || much.percent === USUAL) return to;
  const times = ((item.packs ?? 1) * much.percent) / USUAL;
  const whole = item.pack !== null && Number.isInteger(times) && times >= 1 && times <= 99;
  if (much.words) Object.assign(to, { pack: much.words, packs: null });
  else if (whole) to.packs = times;
  else if (item.pack) Object.assign(to, { pack: null, packs: null });
  const packs = (to.packs === undefined ? item.packs : to.packs) ?? 1;
  if (item.holds) {
    const holds = Math.round((item.holds * (item.packs ?? 1) * much.percent) / USUAL / packs);
    to.holds = Math.min(MOST_HOLDS, Math.max(1, holds));
  }
  if (item.orderLasts) {
    const days = Math.round((item.orderLasts * much.percent) / USUAL);
    to.orderLasts = Math.min(LONGEST_ORDER_DAYS, Math.max(1, days));
  }
  return to;
}

/** Every other product it has been, the latest first, with the barcode last given for each. */
export function otherProducts({
  product: usual,
  order,
  past = [],
  products = [],
  usedTo,
}: Pick<Item, 'product' | 'order' | 'past' | 'products' | 'usedTo'>): {
  name: string;
  code?: string;
}[] {
  const all: { name: string; code?: string }[] = [];
  const said = [...(order ? [order] : []), ...past].flatMap(({ product, code }) =>
    product ? [{ name: product, ...(code && { code }) }] : [],
  );
  const { name, code } = readUsedTo(usedTo);
  const before = name ? [{ name, ...(code && { code }) }] : [];
  for (const one of [...said, ...before, ...products]) {
    if (sameName(one.name, usual ?? '')) continue;
    const known = all.find(({ name }) => sameName(name, one.name));
    if (!known) all.push({ ...one });
    else if (!known.code && one.code) known.code = one.code;
  }
  return all;
}

/** Whether that barcode is on this, whichever product of it that is. */
export const hasBarcode = (item: Item, code: string) =>
  item.barcode === code ||
  readUsedTo(item.usedTo).code === code ||
  otherProducts(item).some((one) => one.code === code);
