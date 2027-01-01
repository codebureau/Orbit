import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import {
  checkFact,
  justArrived,
  lastFrom,
  type Past,
  priceName,
  readPrice,
  suppliers,
  thisTime,
} from '../src/past.ts';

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

test.each(['', 'free', '-3', '1.2.3', '42.5055', '42.505', '0.999', '0,125', '9999999'])(
  '%s is not a price',
  (typed) => {
    expect(readPrice(typed)).toBeUndefined();
  },
);

test('prices are shown whole', () => expect(priceName(4205)).toBe('42.05'));

test('a fact is tidied, taken back with null, or refused', () => {
  expect(checkFact('supplier', '  Example   Pets ')).toBe('Example Pets');
  expect(checkFact('supplier', null)).toBeNull();
  expect(checkFact('timing', 'ranOut')).toBe('ranOut');
  expect(checkFact('timing', null)).toBeNull();
  for (const [what, value] of [
    ['supplier', ' '],
    ['supplier', 'x'.repeat(41)],
    ['supplier', 3],
    ['price', 1.5],
    ['price', -1],
    ['price', '5'],
    ['timing', 'late'],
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

test('how the timing went is asked of what was bought, until the day after it came', () => {
  const asked = (one: Partial<Past>, kind: Item['kind'] = 'buy', today = '2026-02-05') =>
    justArrived([{ ...item('litter', [past('2026-02-04', one)]), kind }], today)[0]?.one.id;
  expect(asked({})).toBe('2026-02-04');
  expect(asked({}, null)).toBe('2026-02-04');
  expect(asked({}, 'buy', '2026-02-06')).toBeUndefined();
  expect(asked({ got: true })).toBeUndefined();
  expect(asked({}, 'service')).toBeUndefined();
  expect(asked({ timing: 'unsure' })).toBeUndefined();
  // Nobody knows when it came.
  expect(asked({ arrivedOn: null })).toBeUndefined();
  const tea = item('tea', [past('2026-02-05')]);
  const litter = item('litter', [past('2026-02-04')]);
  // The latest first.
  expect(justArrived([litter, tea], '2026-02-05').map(({ item }) => item)).toEqual([tea, litter]);
});

test('the last of each is shown, wherever each was said', () => {
  const said = (...all: Past[]) => lastFrom({ past: all, kind: 'buy' });
  const pets = { supplier: 'Example Pets' };
  expect(
    said(past('2026-02-01', { price: 5000 }), past('2026-01-01', { ...pets, price: 4200 })),
  ).toBe('Last from Example Pets. Last cost 50.00.');
  expect(said(past('2026-02-01', pets), past('2026-01-01', { price: 4200 }))).toBe(
    'Last from Example Pets. Last cost 42.00.',
  );
  expect(said(past('2026-02-01'), past('2026-01-01', { price: 4200 }))).toBe('Last cost 42.00.');
});

test('a Supplier’s name never spoils the sentence it is in', () => {
  const said = (supplier: string) =>
    lastFrom({ past: [past('2026-02-01', { supplier })], kind: 'buy' });
  expect(said('Example Co.')).toBe('Last from Example Co.');
  expect(said('متجر المثال')).toBe('Last from \u2068متجر المثال\u2069.');
});

test('what something due costs this time is next to last time', () => {
  const low = { id: 'low', noticedOn: '2026-03-02', lastsDays: 12, neededOn: '2026-03-14' };
  const before = (supplier?: string) => [
    { id: 'a', orderedOn: '2025-03-10', arrivedOn: '2025-03-10', price: 20500, supplier },
  ];
  const says = { price: 22050, supplier: 'Example Roads' };
  const of = (said: object | undefined, past?: ReturnType<typeof before>) =>
    thisTime({ low: { ...low, says: said }, kind: 'service', past });
  expect(of(undefined, before())).toBe('');
  expect(of(says)).toBe('220.50 this time. With Example Roads.');
  expect(of(says, before('example roads'))).toBe(
    '220.50 this time, 205.00 last time. With Example Roads.',
  );
  expect(of(says, before('Example Lanes'))).toBe(
    '220.50 this time, 205.00 last time with Example Lanes. With Example Roads.',
  );
  expect(of({ price: 22050 }, before('Example Lanes'))).toBe('220.50 this time, 205.00 last time.');
  expect(of({ supplier: 'Example Roads' }, before('Example Lanes'))).toBe(
    'With Example Roads. Last with Example Lanes, 205.00.',
  );
});
