import { expect, test } from 'vitest';
import { checkAnswer, readUsedTo, usedToValue } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import type { Past } from '../src/past.ts';
import {
  gotWords,
  hasBarcode,
  isDifferent,
  newUsual,
  otherProducts,
  whichAsks,
} from '../src/usual.ts';

const litter = (extra: Partial<Item> = {}) =>
  ({
    id: 'litter',
    name: 'Cat litter',
    kind: 'buy',
    product: 'Example Clumping',
    barcode: '2000000000015',
    pack: '15 kg bag',
    packs: null,
    holds: null,
    orderLasts: 60,
    past: [],
    ...extra,
  }) as unknown as Item;
const got = (extra: Partial<Past> = {}) => ({ id: 'one', got: true, ...extra }) as Past;
const asks = (item: Item, one: Past, mayChange = true, skipped: string[] = []) =>
  whichAsks(item, one, { mayChange, skipped });

test('the usual is one question, and nothing more is asked about it', () => {
  expect(asks(litter(), got())).toEqual(['usual']);
  expect(asks(litter(), got({ much: '100', product: 'Example Clumping' }))).toEqual([]);
  // Said while it was On its way.
  expect(asks(litter(), got({ product: 'Example Clumping' }))).toEqual(['much']);
  expect(asks(litter(), got(), true, ['one usual'])).toEqual([]);
  expect(asks(litter({ kind: 'service' }), got())).toEqual([]);
});

test('only what was different is asked about, and the usual only of someone who can change it', () => {
  const other = got({ product: 'Example Crystals' });
  expect(asks(litter(), other)).toEqual(['code', 'much', 'again']);
  expect(asks(litter(), other, false)).toEqual(['code', 'much']);
  expect(asks(litter(), got({ much: '33 5 kg' }))).toEqual(['again']);
  expect(asks(litter(), got({ much: '33 5 kg', again: 'once' }))).toEqual([]);
  expect(asks(litter(), { ...other, code: '2000000000022', much: '100' })).toEqual(['again']);
});

test('which one is usual is asked once, where nobody has said', () => {
  const unnamed = litter({ product: null });
  const other = got({ product: 'Example Crystals', code: '2000000000022', much: '33 5 kg' });
  expect(asks(unnamed, got({ much: '100' }))).toEqual(['name']);
  expect(asks(unnamed, other)).toEqual(['again', 'name']);
  expect(asks(unnamed, got({ ...other, again: 'yes' }))).toEqual([]);
  expect(asks(unnamed, got({ much: '100' }), true, ['litter product'])).toEqual([]);
  expect(asks(unnamed, got({ much: '100' }), false)).toEqual([]);
});

test('from now on, what is bought changes, and how long it lasts follows from how much', () => {
  const other = got({ product: 'Example Crystals', code: '2000000000022', much: '33 5 kg' });
  expect(newUsual(litter(), other)).toEqual({
    product: 'Example Crystals',
    usedTo: '2000000000015 Example Clumping',
    barcode: '2000000000022',
    pack: '5 kg',
    packs: null,
    orderLasts: 20,
  });
  // The old barcode isn't on the new one.
  expect(newUsual(litter(), got({ product: 'Example Crystals', much: '100' }))).toEqual({
    product: 'Example Crystals',
    usedTo: '2000000000015 Example Clumping',
    barcode: null,
  });
  // Only an amount leaves which product it is alone.
  expect(newUsual(litter(), got({ much: '200' }))).toEqual({ packs: 2, orderLasts: 120 });
  expect(newUsual(litter({ packs: 2 }), got({ much: '50' }))).toEqual({ packs: 1, orderLasts: 30 });
  // Half a bag isn't a size anyone has given.
  expect(newUsual(litter(), got({ much: '50' }))).toEqual({
    pack: null,
    packs: null,
    orderLasts: 30,
  });
  expect(newUsual(litter({ holds: 30 }), got({ much: '33 5 kg' })).holds).toBe(10);
});

test('different is another product or amount, until it is the usual', () => {
  expect(isDifferent(litter(), { product: 'example clumping', much: '100' })).toBe(false);
  expect(isDifferent(litter(), { much: '50' })).toBe(true);
  expect(isDifferent(litter(), { much: '50', again: 'yes' })).toBe(false);
  expect(gotWords(litter(), { product: 'Example Crystals', much: '33 5 kg' })).toBe(
    'Example Crystals',
  );
  expect(gotWords(litter(), { much: '33 5 kg' })).toBe('5 kg');
  expect(gotWords(litter(), { much: '50' })).toBe('this much');
});

test('each other product is known once, with its barcode, so scanning either finds it', () => {
  const item = litter({
    past: [
      got({ product: 'Example Crystals' }),
      got({ product: 'Example Clumping' }),
      got({ product: 'example crystals', code: '2000000000022' }),
    ],
    products: [{ name: 'Example Pine', code: '2000000000039' }],
  });
  expect(otherProducts(item)).toEqual([
    { name: 'Example Crystals', code: '2000000000022' },
    { name: 'Example Pine', code: '2000000000039' },
  ]);
  for (const code of ['2000000000015', '2000000000022', '2000000000039'])
    expect(hasBarcode(item, code)).toBe(true);
  expect(hasBarcode(item, '2000000000046')).toBe(false);
});

test('what was usual before is its barcode, its name or both', () => {
  for (const one of [
    { name: 'Example Clumping', code: '2000000000015' },
    { name: 'Example Clumping' },
    { code: '2000000000015' },
    { name: '2000000000015' },
    { name: '20000000' },
  ]) {
    const value = usedToValue([one]);
    expect(readUsedTo(value)).toEqual([one]);
    expect(checkAnswer('usedTo', value)).toBe(value);
  }
  for (const value of ['', ' ', 7, '123 x'.repeat(40)])
    expect(checkAnswer('usedTo', value)).toBeUndefined();
});

test('each that was usual is remembered, with the barcode it had last', () => {
  const past = [got({ product: 'Example Clumping', code: '2000000000015' })];
  const first = litter({ past, barcode: '2000000000046' });
  const second = {
    ...first,
    ...newUsual(first, got({ product: 'Example Crystals', much: '100' })),
  };
  expect(otherProducts(second)).toEqual([{ name: 'Example Clumping', code: '2000000000046' }]);
  const third = { ...second, ...newUsual(second, got({ product: 'Example Pine', much: '100' })) };
  expect(otherProducts(third).map(({ name }) => name)).toEqual([
    'Example Crystals',
    'Example Clumping',
  ]);
  expect(hasBarcode(third, '2000000000046')).toBe(true);
  // Gone back to, it isn't there twice.
  const back = { ...third, ...newUsual(third, got({ product: 'Example Clumping', much: '100' })) };
  const again = { ...back, ...newUsual(back, got({ product: 'Example Pine', much: '100' })) };
  expect(otherProducts(again).map(({ name }) => name)).toEqual([
    'Example Clumping',
    'Example Crystals',
  ]);
});
