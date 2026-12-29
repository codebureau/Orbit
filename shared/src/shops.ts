import type { Item } from './api.ts';
import { sameName } from './names.ts';
import { noteParts } from './notes.ts';
import { checkFact, type Facts, type SaidFact, SUPPLIER_LENGTH } from './past.ts';

// Where to order something from again. Orbit only keeps the address someone gave, and opens it when asked.

/** The site an address is on, which is what says where it goes. */
export const siteOf = (link: string) => new URL(link).hostname.replace(/^www\.(?=.*\.)/, '');

const JUST_A_SITE = /^(?:[a-z\d-]+\.)+[a-z]{2,}(?:\/\S*)?$/i;

/**
 * Who it is from, as typed: a name, a web address, or both. With only an address the name is the one
 * already used for that site, or the site itself. Undefined if there is nothing to go by.
 */
export function readSupplier(
  typed: string,
  known: Pick<Facts, 'supplier' | 'link'>[] = [],
): { supplier: string; link?: string } | undefined {
  const text = typed.trim();
  const parts = noteParts(JUST_A_SITE.test(text) ? `https://${text}` : text);
  const link = checkFact('link', parts.find(({ href }) => href)?.href);
  const words = parts
    .filter(({ href }) => !href)
    .map((part) => part.text)
    .join(' ')
    .replace(/^[\s:,|–-]+|[\s:,|–-]+$/gu, '');
  if (typeof link !== 'string') {
    const supplier = checkFact('supplier', text);
    return typeof supplier === 'string' ? { supplier } : undefined;
  }
  const site = siteOf(link);
  const before = known.find((one) => one.supplier && one.link && siteOf(one.link) === site);
  // A page shared from a shop brings its title, which is no name for the shop.
  const name =
    (words.length <= SUPPLIER_LENGTH && words) ||
    before?.supplier ||
    site.slice(0, SUPPLIER_LENGTH);
  const supplier = checkFact('supplier', name);
  return typeof supplier === 'string' ? { supplier, link } : undefined;
}

/** What to record when someone says who an order is from. The address of somewhere else goes. */
export function supplierFacts(
  { supplier: was, link: had }: Facts,
  said: { supplier: string; link?: string } | null,
): SaidFact[] {
  const supplier = said?.supplier ?? null;
  const moved = !supplier || !was || !sameName(supplier, was);
  const link = said?.link ?? (moved ? null : (had ?? null));
  return [
    ...(supplier === (was ?? null) ? [] : [{ what: 'supplier' as const, value: supplier }]),
    ...(link === (had ?? null) ? [] : [{ what: 'link' as const, value: link }]),
  ];
}

/** Where to go to order it again: the last place it came from, if anyone has given its address. */
export function shopFor({ past = [], shop }: Pick<Item, 'past' | 'shop'>) {
  const all: Pick<Facts, 'supplier' | 'link'>[] = [...past, ...(shop ? [shop] : [])];
  const last = all.find(({ supplier, link }) => supplier || link);
  const link =
    last?.link ??
    all.find((one) => one.link && sameName(one.supplier ?? '', last?.supplier ?? ''))?.link;
  if (!link) return undefined;
  const site = siteOf(link);
  return { link, site, name: last?.supplier || site };
}
