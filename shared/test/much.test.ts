import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { type Bought, lastedEach, partWords, spent, usuallyLasts } from '../src/lookingBack.ts';
import { asksMuch, compare, isSized, muchCompared, muchWords, readMuch } from '../src/much.ts';
import { checkFact } from '../src/past.ts';
import { afterGetting, afterSizing, runsOutOn } from '../src/supply.ts';

/** A 15 kg bag that lasts 5 weeks. */
const litter: Item = {
  id: 'litter',
  name: 'Cat litter',
  leadDays: 3,
  usualDays: 7,
  kind: 'buy',
  orderLasts: 35,
  pack: '15 kg bag',
  packs: null,
  unit: null,
  holds: null,
  uses: [],
  supply: { on: '2026-03-02', left: 0, orders: 1 },
  low: null,
  order: null,
};

test('an amount is compared with what is usually bought, however either is written', () => {
  const next = (typed: string, pack: string | null, packs: number | null = null) =>
    compare(typed, { pack, packs })?.percent;
  expect(compare('5 kg', litter)).toEqual({ percent: 33, words: '5 kg' });
  expect(next('7.5kg', '15 kg bag')).toBe(50);
  expect(next('7,5 kg', '15KG bag')).toBe(50);
  expect(next('1 kilo', '500 g bag', 4)).toBe(50);
  expect(next('1,000 g', '1 kg')).toBe(100);
  expect(next('2 x 500 g', '2 kg')).toBe(50);
  expect(next('3 bags of 5 kg', '15 kg bag')).toBe(100);
  expect(next('1 litre', '250 ml bottle')).toBe(400);
  expect(['1/2 kg', '½ kg', '.5 kg', '0.5kg'].map((typed) => next(typed, '1 kg bag'))).toEqual([
    50, 50, 50, 50,
  ]);
  expect(['1 1/2 kg', '1½ kg', '1.5 kg'].map((typed) => next(typed, '1 kg bag'))).toEqual([
    150, 150, 150,
  ]);
  expect(
    ['5 kg bag x 2', '5 kg x2', '2* 5 kg', '2 bags of 5kg', '2 x 5 kg bags'].map((typed) =>
      next(typed, '10 kg'),
    ),
  ).toEqual([100, 100, 100, 100, 100]);
  expect(next('0,500 kg', '1 kg')).toBe(50);
  expect(isSized({ pack: 'Café blend 1 kg', packs: null })).toBe(true);
  expect(next('75 cl', '1.5 l bottle')).toBe(50);
  expect(next('1 kg', '2 x 1 kg bags', 3)).toBe(17);
  expect(next('2 x box of 40', 'box of 80')).toBe(100);
  expect(next('box of 40', 'box of 80')).toBe(50);
  expect(next('2 boxes of 40', 'box of 80')).toBe(100);
  // None of these can be told for sure.
  for (const typed of [
    ...['lots', '5', '1 box', '2 litres', '1 kg and 500 g', '0 kg', '900 kg', '1 mg', '-5 kg'],
    ...['1/4 kg', '4 to 5 kg', '4 or 5 kg', '4-5 kg', '4–5 kg', 'half a 15 kg bag', '50% of 15 kg'],
    ...['two 5 kg bags', '2 bags, 5 kg each', '5 kg, 2 bags', '2 5 kg bags', '2 x big 5 kg bags'],
    ...['500 g pack of 4', '4 packs of 2 x 500 g', '2 x 4 x 100 g', '1.5 x 2 kg', '15 kg x 1.5'],
    ...['⅓ of 15 kg', 'a fifth of 15 kg', 'under 15 kg', 'not 15 kg', 'most of 15 kg'],
    ...['both 5 kg bags', '5 kg bags', 'twenty 5 kg', '２ x 5 kg', '−5 kg', '3 kgé'],
    ...['1 500 g', '6 week 10 kg', 'Brand 7 beans 1 kg', '2 bags 5 kg x 2'],
  ]) {
    expect(next(typed, '15 kg bag'), typed).toBeUndefined();
  }
  for (const typed of ['1 box', 'half a box of 80', '20 of 80', '1 box of 40 and 20 loose']) {
    expect(next(typed, 'box of 80'), typed).toBeUndefined();
  }
  // Nor can a usual one with a number in its name.
  for (const pack of [
    'Size 4 box of 80',
    'Brand 5 beans 1 kg',
    'No 4 roast 1 kg',
    'Roast 3 ½ kg',
    'Blend 2 1/2 kg',
  ]) {
    expect(isSized({ pack, packs: null }), pack).toBe(false);
  }
  expect(next('5 kg', null)).toBeUndefined();
  expect([isSized(litter), isSized({ pack: 'big bag', packs: 2 })]).toEqual([true, false]);
});

test('only what can be read back is kept', () => {
  expect(checkFact('much', '33 5 kg')).toBe('33 5 kg');
  expect(checkFact('much', '50  5   kg ')).toBe('50 5 kg');
  expect(checkFact('much', null)).toBeNull();
  for (const wrong of [
    '',
    '0',
    '-5',
    '1001',
    'half',
    '5 kg'.repeat(20),
    50,
    `50 ${'x'.repeat(41)}`,
  ]) {
    expect(checkFact('much', wrong), String(wrong)).toBeUndefined();
  }
  expect(readMuch('5 kg')).toEqual({ percent: 5, words: 'kg' });
  expect(['100', '50', '200', '33 5 kg', undefined].map(muchWords)).toEqual([
    '',
    'about half the usual',
    'about double the usual',
    '5 kg',
    '',
  ]);
  // So that one taken wrongly can be seen.
  expect(['33 5 kg', '100 15 kg', '50'].map(muchCompared)).toEqual([
    '5 kg, about 33% of the usual',
    '15 kg, the usual amount',
    'about half the usual',
  ]);
});

test('what there is lasts as long as how much came, after what was left', () => {
  const got = (share?: number) => afterGetting(litter, '2026-04-02', undefined, share);
  // Four days were left, and the clocks change in between.
  expect(runsOutOn({ ...litter, supply: got() })).toBe('2026-05-11');
  expect(runsOutOn({ ...litter, supply: got(50) })).toBe('2026-04-24');
  expect(runsOutOn({ ...litter, supply: got(200) })).toBe('2026-06-15');
  // The next is the usual again, after what was left of the small one.
  const next = afterGetting({ ...litter, supply: got(50) }, '2026-04-20');
  expect(next).toEqual({ on: '2026-04-20', left: 4, orders: 1 });
  // Said after, or said again, it comes to the same.
  for (const share of [25, 100, 200]) {
    expect(afterSizing({ ...litter, supply: got(50) }, share)).toEqual(got(share));
  }
});

test('what a Routine counts down is counted by how much came', () => {
  const uses = [
    {
      parts: [
        { id: 'a', name: null, every: 1, unit: 'month', startsOn: '2026-01-10', until: null },
      ],
      portions: [{ halves: 2, from: '2026-01-01', until: null }],
      done: [],
    },
  ] as unknown as Item['uses'];
  const count = { on: '2026-03-02', halves: 2 };
  const tablets: Item = {
    ...litter,
    holds: 6,
    orderLasts: null,
    uses,
    supply: { on: '2026-03-02', left: 0, orders: 0, count },
  };
  const got = (share?: number) => afterGetting(tablets, '2026-03-05', undefined, share);
  expect([got()?.count?.halves, got(50)?.count?.halves]).toEqual([14, 8]);
  expect(runsOutOn({ ...tablets, supply: got(50) })).toBe('2026-07-10');
  expect(afterSizing({ ...tablets, supply: got() }, 50)).toEqual(got(50));
  expect(afterSizing({ ...tablets, supply: got(50) }, 100)).toEqual(got());
  expect([asksMuch(tablets), asksMuch({ ...tablets, uses: [] })]).toEqual([true, false]);
  // With nothing counted yet it would change nothing.
  expect(asksMuch({ ...tablets, supply: got(100) && null })).toBe(false);
});

test('it is only asked where it changes something, and what someone says is left stands', () => {
  expect(asksMuch(litter)).toBe(true);
  expect(asksMuch({ ...litter, orderLasts: null })).toBe(false);
  expect(asksMuch({ ...litter, kind: 'service' })).toBe(false);
  const said = { on: '2026-03-04', left: 10, orders: 0 };
  expect(afterSizing({ ...litter, supply: said }, 50)).toEqual(said);
  expect(afterSizing({ ...litter, supply: null }, 50)).toBeNull();
});

const bought = (day: string, extra: Partial<Bought> = {}): Bought => ({
  id: day,
  of: { id: 'litter', name: 'Cat litter', service: false, topic: null },
  day,
  price: null,
  supplier: null,
  ...extra,
});
const words = (...those: Bought[]) => {
  const [group] = spent(those, {
    by: 'thing',
    span: null,
    today: '2026-12-31',
    topicFor: () => undefined,
  }).groups;
  return group && partWords(group, 'thing').detail;
};

test('looking back, a small one is not taken for using it faster', () => {
  const those = [
    bought('2026-05-01', { lasted: 36 }),
    bought('2026-06-06', { lasted: 18, much: '50' }),
    bought('2026-06-24', { lasted: 35 }),
  ];
  expect(usuallyLasts(those, 35)).toBe(35);
  const often = ['01-01', '03-01', '05-01', '05-20', '06-08'].map((day) => bought(`2026-${day}`));
  expect(words(...often)).toContain('more often lately');
  const small = often.map((one, n) => (n > 2 ? { ...one, much: '33 5 kg' } : one));
  expect(words(...small)).not.toContain('lately');
  // Those that came together share the time by how much each was.
  const came = [
    { id: 'big', day: '2026-01-01', at: '1', share: 100 },
    { id: 'small', day: '2026-01-01', at: '2', share: 50 },
    { id: 'next', day: '2026-02-15', at: '3' },
  ];
  expect(
    lastedEach(
      came.map(({ share, ...one }) => one),
      [],
    ).get('big'),
  ).toBe(45 / 2);
  expect([...lastedEach(came, [])]).toEqual([
    ['big', 30],
    ['small', 15],
  ]);
});

test('with no amount said, how long one lasts is exactly as it was', () => {
  const third = 70 / 3;
  const all = [40, 35, 30, third, third, third].map((lasted, n) =>
    bought(`2026-${String(12 - n).padStart(2, '0')}-01`, { lasted }),
  );
  // The longest counted is half as long again as the shortest, which is the most it may be.
  expect(usuallyLasts(all.slice(1), 20)).toBe(27);
});

test('looking back, what a different amount cost is not a change in price', () => {
  const usual = [bought('2026-01-01', { price: 4000 }), bought('2026-03-01', { price: 4200 })];
  const small = bought('2026-04-01', { price: 1500, much: '33 5 kg' });
  expect(words(...usual, small)).toContain('Last cost 15.00, for 5 kg.');
  expect(words(...usual, small, bought('2026-05-01', { price: 4200 }))).toContain(
    'Last cost 42.00, up from 40.00 at first.',
  );
  expect(words(small)).toBe('Once.');
  expect(words(small, bought('2026-05-01', { price: 4200 }))).not.toContain('at first');
});
