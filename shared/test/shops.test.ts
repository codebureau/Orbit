import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { suppliers } from '../src/past.ts';
import { olderShop, readSupplier, shopFor, supplierFact } from '../src/shops.ts';

const PETS = 'https://pets.example.com/';

test.each([
  ['Example Pets', { supplier: 'Example Pets' }],
  ['  Example   Pets ', { supplier: 'Example Pets' }],
  [PETS, { supplier: 'pets.example.com', link: PETS }],
  ['www.example.com/a?b=1', { supplier: 'example.com', link: 'https://www.example.com/a?b=1' }],
  ['pets.example.com', { supplier: 'pets.example.com', link: PETS }],
  ['example.com/litter', { supplier: 'example.com', link: 'https://example.com/litter' }],
  [`Example Pets ${PETS}`, { supplier: 'Example Pets', link: PETS }],
  [`Example Pets: ${PETS}`, { supplier: 'Example Pets', link: PETS }],
  [`${'A very long page title '.repeat(4)}${PETS}`, { supplier: 'pets.example.com', link: PETS }],
  ['St. Example', { supplier: 'St. Example' }],
  // A name is never turned into an address.
  ['J.Smith', { supplier: 'J.Smith' }],
  ['Dr.Jo', { supplier: 'Dr.Jo' }],
  ['St.Kilda', { supplier: 'St.Kilda' }],
  ['j.smith', { supplier: 'j.smith' }],
  ['Example.com', { supplier: 'example.com', link: 'https://example.com/' }],
  [
    'https://example.com/search?filter[size]=15kg&q={a}',
    { supplier: 'example.com', link: 'https://example.com/search?filter[size]=15kg&q={a}' },
  ],
  ['https://example.com/a!', { supplier: 'example.com', link: 'https://example.com/a' }],
  [
    'Example Pets (https://example.com/a)',
    { supplier: 'Example Pets', link: 'https://example.com/a' },
  ],
  ['https://example.com/a_(b)', { supplier: 'example.com', link: 'https://example.com/a_(b)' }],
  // Never kept as a name either, as it holds a password.
  ['https://alex:secret@example.com/', undefined],
  ['', undefined],
  ['\u200b', undefined],
  ['x'.repeat(41), undefined],
])('%j is read as %j', (typed, read) => expect(readSupplier(typed)).toEqual(read));

test('an address on a site used before takes the name used for it', () => {
  const known = [{ supplier: 'Example Pets', link: 'https://www.example.com/litter' }];
  expect(readSupplier('https://example.com/bowls', known)).toEqual({
    supplier: 'Example Pets',
    link: 'https://example.com/bowls',
  });
  expect(readSupplier('https://other.example.com/', known)?.supplier).toBe('other.example.com');
});

test('the address goes when it is from somewhere else, and stays when only the name is put right', () => {
  const had = { supplier: 'Example Pets', link: PETS };
  const said = (value: string | null, link: string | null) => ({ what: 'supplier', value, link });
  expect(supplierFact(had, { supplier: 'Example Teas' })).toEqual(said('Example Teas', null));
  expect(supplierFact(had, { supplier: 'example pets' })).toEqual(said('example pets', PETS));
  expect(supplierFact(had, { supplier: 'Example Pets' })).toBeUndefined();
  expect(supplierFact(had, { supplier: 'Example Pets', link: null })).toEqual(
    said('Example Pets', null),
  );
  expect(supplierFact(had, null)).toEqual(said(null, null));
  expect(supplierFact({}, had)).toEqual(said('Example Pets', PETS));
  // The address came first, so the site stood in for a name.
  expect(
    supplierFact({ supplier: 'pets.example.com', link: PETS }, { supplier: 'Example Pets' }),
  ).toEqual(said('Example Pets', PETS));
});

const one = (supplier?: string, link?: string) => ({
  id: `${supplier}`,
  orderedOn: '2026-02-02',
  arrivedOn: null,
  supplier,
  link,
});

test('the way back is to the last place it came from, and never to one before', () => {
  expect(shopFor({})).toBeUndefined();
  expect(shopFor({ past: [one('Example Pets')] })).toBeUndefined();
  expect(shopFor({ past: [one(), one('Example Pets'), one('example pets', PETS)] })).toEqual({
    link: PETS,
    site: 'pets.example.com',
    name: 'Example Pets',
  });
  expect(shopFor({ past: [one('Example Teas'), one('Example Pets', PETS)] })).toBeUndefined();
  expect(
    shopFor({ past: [one('Example Pets')], shop: { supplier: 'Example Pets', link: PETS } })?.link,
  ).toBe(PETS);
  expect(shopFor({ shop: { supplier: null, link: PETS } })?.name).toBe('pets.example.com');
});

test('an older order is only kept for the way back when none of the latest say', () => {
  const plain = Array.from({ length: 6 }, () => one('Example Pets'));
  expect(
    olderShop([
      ...plain,
      one('Example Teas', 'https://teas.example.com/'),
      one('Example Pets', PETS),
    ]),
  ).toEqual({ supplier: 'Example Pets', link: PETS });
  expect(
    olderShop([...plain.slice(1), one('Example Pets', PETS), one('Example Pets', PETS)]),
  ).toBeUndefined();
  expect(olderShop(plain)).toBeUndefined();
});

test('its own suppliers come first, then those of things like it, then the rest', () => {
  const item = (id: string, supplier: string, orderedOn: string) =>
    ({ id, past: [{ ...one(supplier), orderedOn }] }) as Item;
  const items = [
    item('tea', 'Example Teas', '2026-03-01'),
    item('treatment', 'Example Vets', '2026-02-01'),
    item('litter', 'Example Pets', '2026-01-01'),
  ];
  expect(suppliers({ id: 'litter' }, items, ({ id }) => id === 'treatment')).toEqual([
    'Example Pets',
    'Example Vets',
    'Example Teas',
  ]);
});
