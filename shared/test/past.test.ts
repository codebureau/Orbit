import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { checkFact, lastFrom, type Past, priceName, readPrice, suppliers } from '../src/past.ts';

const past = (orderedOn: string, facts: Partial<Past> = {}): Past => ({
  id: orderedOn,
  orderedOn,
  arrivedOn: orderedOn,
  ...facts,
});
const item = (id: string, all: Past[]) => ({ id, order: null, past: all, kind: 'buy' }) as Item;

test.each([
  ['42.50', 4250],
  ['42,5', 4250],
  ['$ 1,042', 104200],
  ['£1,042.99', 104299],
  ['1.042,99', 104299],
  ['7', 700],
  ['0', 0],
])('a price typed as %s is understood', (typed, price) => {
  expect(readPrice(typed)).toBe(price);
});

test.each(['', 'free', '-3', '1.2.3', '42.5055', '9999999'])('%s is not a price', (typed) => {
  expect(readPrice(typed)).toBeUndefined();
});

test('prices are shown whole', () => expect(priceName(4205)).toBe('42.05'));

test('a fact is tidied, taken back with null, or refused', () => {
  expect(checkFact('supplier', '  Example   Pets ')).toBe('Example Pets');
  expect(checkFact('supplier', null)).toBeNull();
  for (const [what, value] of [
    ['supplier', ' '],
    ['supplier', 'x'.repeat(41)],
    ['supplier', 3],
    ['price', 1.5],
    ['price', -1],
    ['price', '5'],
    ['colour', 'red'],
    ['colour', null],
  ] as const) {
    expect(checkFact(what, value), `${what} ${value}`).toBeUndefined();
  }
});

test('its own Suppliers come first, then others, each once as last typed', () => {
  const litter = item('litter', [
    past('2026-02-01', { supplier: 'example pets' }),
    past('2026-01-01', { supplier: 'Example Pets' }),
  ]);
  const tea = item('tea', [past('2026-03-01', { supplier: 'Example Teas' }), past('2026-02-20')]);
  expect(suppliers(litter, [tea, litter])).toEqual(['example pets', 'Example Teas']);
  expect(suppliers(tea, [tea, litter])).toEqual(['Example Teas', 'example pets']);
});

test('it says where something last came from, only as far as anyone said', () => {
  const said = (...all: Past[]) => lastFrom({ past: all, kind: 'buy' });
  expect(said()).toBe('');
  expect(said(past('2026-02-01'))).toBe('');
  expect(said(past('2026-02-01', { price: 900 }))).toBe('Last cost 9.00.');
  expect(
    said(past('2026-02-01'), past('2026-01-01', { supplier: 'Example Pets', price: 4250 })),
  ).toBe('Last from Example Pets, 42.50.');
  const service = { past: [past('2026-02-01', { supplier: 'Example Windows' })], kind: 'service' };
  expect(lastFrom(service as Item)).toBe('Last with Example Windows.');
});
