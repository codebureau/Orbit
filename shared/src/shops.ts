import { cleanName, sameName } from './names.ts';
import {
  checkFact,
  type Facts,
  latest,
  type Past,
  type SaidFact,
  SUPPLIER_LENGTH,
} from './past.ts';

// Where to order something from again. Orbit only keeps the address someone gave, and opens it when asked.

/** The site an address is on, which is what says where it goes. */
export const siteOf = (link: string) => new URL(link).hostname.replace(/^www\.(?=.*\.)/, '');

const ADDRESS = /(?:https?:\/\/|www\.)\S+/i;
/** Only endings that names rarely have, in small letters, so "J.Smith" stays a name. */
const JUST_A_SITE =
  /^(?:[a-z\d-]+\.)+(?:com|net|org|shop|store|info|biz|app|io|[a-z]{2})(?:\/\S*)?$/;

/** Any address in it. What a sentence puts after one isn't part of it. */
function addressIn(text: string): string | undefined {
  if (JUST_A_SITE.test(text.replace(/^[A-Z]/, (first) => first.toLowerCase()))) return text;
  const found = text.match(ADDRESS)?.[0].replace(/[.,;:!…>"'”’]+$/u, '');
  return found?.endsWith(')') && !found.includes('(') ? found.slice(0, -1) : found;
}

/**
 * Who it is from, as typed: a name, a web address, or both. With only an address the name is the one
 * already used for that site, or the site itself. Undefined if there is nothing to go by.
 */
export function readSupplier(
  typed: string,
  known: Pick<Facts, 'supplier' | 'link'>[] = [],
): { supplier: string; link?: string } | undefined {
  const text = typed.trim();
  const address = addressIn(text);
  if (!address) {
    const supplier = checkFact('supplier', text);
    return typeof supplier === 'string' ? { supplier } : undefined;
  }
  const link = checkFact('link', /^https?:/i.test(address) ? address : `https://${address}`);
  if (typeof link !== 'string') return undefined;
  const words = cleanName(
    text
      .replace(address, ' ')
      .replace(/\(\s*\)|<\s*>/g, ' ')
      .replace(/^[\s:,|–-]+|[\s:,|.!…–-]+$/gu, ''),
  );
  const site = siteOf(link);
  const before = known.find((one) => one.supplier && one.link && siteOf(one.link) === site);
  // A page shared from a shop brings its title, which is no name for the shop.
  const name = (words.length <= SUPPLIER_LENGTH && words) || before?.supplier || site;
  const supplier = checkFact('supplier', name.slice(0, SUPPLIER_LENGTH));
  return typeof supplier === 'string' ? { supplier, link } : undefined;
}

/**
 * What to record when someone says who an order is from, if it is anything new. The address of
 * somewhere else goes. Giving the name of what was only an address keeps it.
 */
export function supplierFact(
  { supplier: was = null, link: had = null }: Facts,
  said: { supplier: string; link?: string | null } | null,
): SaidFact | undefined {
  const value = said?.supplier ?? null;
  const same = value && (!was || sameName(value, was) || (had && was === siteOf(had)));
  const link = value ? (said?.link === undefined ? (same ? had : null) : said.link) : null;
  return value === was && link === had ? undefined : { what: 'supplier', value, link };
}

/** Puts back what was known before, unless someone has changed it since. */
export function undoFact(facts: Facts, said: SaidFact) {
  if (said.what === 'supplier') {
    const { supplier = null, link = null } = facts;
    return {
      what: said.what,
      value: supplier,
      link,
      was: said.value,
      wasLink: said.link ?? null,
    };
  }
  if (said.what === 'product') {
    const { product = null, code = null } = facts;
    return {
      what: said.what,
      value: product,
      code,
      was: said.value,
      wasCode: said.code ?? null,
    };
  }
  const { what } = said;
  return { what, value: facts[what] ?? null, was: said.value } as SaidFact & {
    was: string | number | null;
  };
}

type Shop = Pick<Facts, 'supplier' | 'link'>;

/** Where to go to order it again: the last place it came from, if anyone has given its address. */
export function shopFor({ past = [], shop }: { past?: Shop[]; shop?: Shop }) {
  const all = [...past, ...(shop ? [shop] : [])];
  const last = all.find(({ supplier, link }) => supplier || link);
  const link =
    last?.link ??
    all.find((one) => one.link && sameName(one.supplier ?? '', last?.supplier ?? ''))?.link;
  if (!link) return undefined;
  const site = siteOf(link);
  return { link, site, name: last?.supplier || site };
}

/** What to keep from orders older than those kept, newest first, if only they say where to go back to. */
export function olderShop(all: (Shop & Pick<Past, 'got'>)[]): Shop | undefined {
  if (shopFor({ past: latest(all) })) return undefined;
  const from = shopFor({ past: all });
  return from && { supplier: from.name, link: from.link };
}
