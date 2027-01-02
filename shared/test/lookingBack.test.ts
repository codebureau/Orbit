import { expect, test } from 'vitest';
import { readLasted } from '../src/answers.ts';
import {
  type Bought,
  byProduct,
  goBy,
  isOff,
  lastedEach,
  partWords,
  productWords,
  type Span,
  type SpentBy,
  spent,
  spentWords,
  ticksFrom,
  usuallyLasts,
} from '../src/lookingBack.ts';

const today = '2027-01-01';
let made = 0;
const bought = (
  name: string,
  day: string,
  price: number | null,
  extra: Partial<Bought> = {},
): Bought => {
  made += 1;
  return {
    id: String(made),
    of: { id: name, name, service: false, topic: null },
    day,
    price,
    supplier: null,
    ...extra,
  };
};
const look = (all: Bought[], by: SpentBy = 'thing', span: Span = 12, on = today) =>
  spent(all, { by, span, today: on, topicFor: ({ topic }) => topic ?? undefined });
const parts = (all: Bought[], by?: SpentBy, span?: Span) =>
  look(all, by, span).groups.map(({ name, total }) => [name, total]);

test('whole calendar months are counted, with this one, across a new year', () => {
  const all = [
    bought('Tea', '2027-01-01', 1),
    bought('Tea', '2026-11-01', 10),
    bought('Tea', '2026-10-31', 100),
    bought('Tea', '2026-02-01', 1000),
    bought('Tea', '2026-01-31', 10000),
    bought('Tea', '2024-02-29', 100000),
  ];
  expect([look(all, 'thing', 3).total, look(all, 'thing', 3).since]).toEqual([11, 'November 2026']);
  expect([look(all).total, look(all).since]).toEqual([1111, 'February 2026']);
  expect([look(all, 'thing', null).total, look(all, 'thing', null).since]).toEqual([
    111111,
    'February 2024',
  ]);
  expect(look(all, 'thing', 3, '2026-12-31').since).toBe('October');
});

test('the most comes first, and what nobody has said comes last', () => {
  const all = [
    bought('Tea', '2026-12-01', 900, { supplier: 'Example Teas' }),
    bought('Foil', '2026-12-02', null),
    bought('Cat litter', '2026-12-03', 4250, { supplier: 'Example Pets' }),
    bought('Cat litter', '2026-10-03', 4000, { supplier: 'example pets' }),
    bought('Twine', '2026-12-04', 99999),
  ];
  expect(parts(all)).toEqual([
    ['Twine', 99999],
    ['Cat litter', 8250],
    ['Tea', 900],
    ['Foil', 0],
  ]);
  // One Supplier however it was typed, by its latest name.
  expect(parts(all, 'supplier')).toEqual([
    ['Example Pets', 8250],
    ['Example Teas', 900],
    ['No Supplier given', 99999],
  ]);
  expect(look(all, 'supplier').groups[0]?.those.map(({ day }) => day)).toEqual([
    '2026-12-03',
    '2026-10-03',
  ]);
});

test('months are latest first, and things of one Topic are together', () => {
  const of = (id: string, topic: string) => ({ of: { id, name: id, service: false, topic } });
  const all = [
    bought('', '2025-12-05', 5),
    bought('', '2027-01-01', 1, of('Tea', 'Kitchen')),
    bought('', '2026-12-05', 700, of('Cat litter', 'Pets')),
    bought('', '2026-12-01', 20, of('Tablets', 'pets')),
    bought('', '2026-12-02', 9999, of('Twine', '')),
  ];
  expect(parts(all, 'month', null)).toEqual([
    ['January', 1],
    ['December 2026', 10719],
    ['December 2025', 5],
  ]);
  expect(parts(all, 'topic', null)).toEqual([
    ['Pets', 720],
    ['Kitchen', 1],
    ['No Topic', 10004],
  ]);
});

test('a gap is always said, and nothing said is not nothing spent', () => {
  const words = (...all: Bought[]) => spentWords(look(all));
  const [tea, free, unsaid] = [
    bought('Tea', '2026-12-01', 1250),
    bought('Bags', '2026-12-01', 0),
    bought('Foil', '2026-12-01', null),
  ];
  expect(words()).toBe('Nothing bought or done since February 2026.');
  expect(spentWords(look([], 'thing', null))).toBe('Nothing bought or done yet.');
  expect(words(unsaid)).toBe('1 thing bought or done since February 2026, with no cost given.');
  expect(words(tea)).toBe('1 thing bought or done since February 2026, 12.50 in all.');
  expect(words(tea, unsaid, unsaid)).toContain(
    '3 things bought or done since February 2026. 1 has a cost, 12.50',
  );
  expect(words(tea, free, unsaid)).toContain('2 have a cost, 12.50 in all.');
  expect(words(free)).toContain('0.00 in all.');
});

/** What is said of one thing, got on these days. */
const said = (days: [day: string, price: number | null][], by: SpentBy = 'thing') => {
  const [group] = look(
    days.map(([day, price]) => bought('Tea', day, price)),
    by,
    null,
  ).groups;
  return group && partWords(group, by);
};
const every = (gaps: number[]) => {
  let at = Date.parse('2026-01-01');
  return [0, ...gaps].map((gap): [string, null] => {
    at += gap * 86_400_000;
    return [new Date(at).toISOString().slice(0, 10), null];
  });
};
const often = (...gaps: number[]) => said(every(gaps))?.detail;

test('a thing says how often it is got, no closer than it is known', () => {
  expect(often()).toBe('Once.');
  expect(often(0)).toBe('Twice.');
  expect(often(5)).toBe('Twice, 5 days apart.');
  expect(often(1, 1)).toBe('3 times, about every day.');
  expect(often(60, 60)).toBe('3 times, about every two months.');
  expect(often(60, 66)).toBe('3 times, about every nine weeks.');
  expect(often(120, 125)).toBe('3 times, about every four months.');
});

test('getting it more or less often is only said once it is clear', () => {
  expect(often(60, 60, 20)).toBe('4 times, about every seven weeks.');
  expect(often(60, 60, 30, 30)).toBe('5 times, about every six weeks, and more often lately.');
  expect(often(30, 30, 60, 60)).toBe('5 times, about every six weeks, and less often lately.');
  expect(often(30, 30, 35, 33)).toBe('5 times, about every five weeks.');
  expect(often(35, 33, 30, 28)).toBe('5 times, about every five weeks.');
});

test('its last cost is next to its first, and one nobody gave is said', () => {
  const [march, june, july] = ['2026-03-01', '2026-06-01', '2026-07-01'];
  expect(
    said([
      [march, 1700],
      [june, 1850],
    ]),
  ).toEqual({
    amount: '35.50',
    detail: 'Twice, three months apart. Last cost 18.50, up from 17.00 at first.',
  });
  expect(
    said([
      [march, 1700],
      [june, 900],
    ])?.detail,
  ).toContain('9.00, down from 17.00 at first.');
  expect(
    said([
      [march, 900],
      [june, 900],
    ])?.detail,
  ).toContain('9.00, the same as at first.');
  expect(
    said([
      [march, null],
      [june, 900],
      [july, null],
    ]),
  ).toEqual({
    amount: '9.00',
    detail: '3 times, about every nine weeks. 2 with no cost given.',
  });
  expect(said([[march, null]])).toEqual({ amount: 'No cost given', detail: 'Once.' });
});

test('things together say how many there are, not a cost that mixes them', () => {
  const all = [bought('Tea', '2026-12-01', 500), bought('Foil', '2026-12-02', null)];
  const [group] = look(all, 'month').groups;
  expect(group && partWords(group, 'month')).toEqual({
    amount: '5.00',
    detail: 'Twice, 2 things. 1 with no cost given.',
  });
});

test('marks are where each time falls, as high as its cost, or a month where there are several', () => {
  const all = [
    bought('Tea', '2026-02-01', 500),
    bought('Tea', '2026-02-20', 500),
    bought('Tea', '2026-12-31', null),
    bought('Tea', '2027-01-01', 1000),
  ];
  const marks = (by: SpentBy) =>
    look(all, by).groups[0]?.marks.map(({ at, high }) => [Math.round(at * 100), high]);
  expect(marks('thing')).toEqual([
    [0, 0.5],
    [6, 0.5],
    [100, null],
    [100, 1],
  ]);
  expect(marks('supplier')).toEqual([
    [0, 1],
    [91, null],
    [100, 1],
  ]);
});

const lasted = (
  got: (string | null)[],
  said: [day: string, days: number, hour?: string][] = [],
) => {
  const all = lastedEach(
    got.map((day, at) => ({ id: String(at), day, at: `${day}T12` })),
    // Said before what came that day, unless it says otherwise.
    said.map(([day, days, hour = '09']) => ({ day, days, at: `${day}T${hour}` })),
  );
  return got.map((_, at) => all.get(String(at)));
};

test('one lasts until it was used up, or until the next came if nobody said', () => {
  expect(lasted(['2026-01-01', '2026-02-05', '2026-03-12'])).toEqual([35, 35, undefined]);
  // Said to have a week left on the 25th, so it lasted until the 1st.
  expect(lasted(['2026-01-01', '2026-02-10'], [['2026-01-25', 7]])).toEqual([31, undefined]);
  // The latest thing said counts, and one that hasn't been replaced yet is known too.
  expect(
    lasted(
      ['2026-01-01'],
      [
        ['2026-01-25', 7],
        ['2026-01-30', 7],
      ],
    ),
  ).toEqual([36]);
});

test('what was left of one is used before the next, across a change of clocks and a leap day', () => {
  // The first lasts until the 31st, and the second from then.
  expect(lasted(['2028-01-01', '2028-01-24', '2028-03-01'], [['2028-01-24', 7]])).toEqual([
    30,
    30,
    undefined,
  ]);
});

test('those that came together share the time between them, even the latest', () => {
  expect(lasted(['2026-01-01', '2026-01-01', '2026-03-02', '2026-03-03'])).toEqual([
    30,
    30,
    undefined,
    undefined,
  ]);
  // Not a whole run of them, each a day after the last.
  expect(lasted(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-05'])).toEqual([
    1,
    1,
    2,
    undefined,
  ]);
});

test('the latest anyone said replaces what was thought before', () => {
  // Said to last until the 13th, then only until the 6th, so the third began when it came.
  expect(
    lasted(
      ['2026-01-01', '2026-01-25', '2026-02-10', '2026-04-11'],
      [
        ['2026-01-24', 20],
        ['2026-02-01', 5],
      ],
    )[2],
  ).toBe(60);
});

test('a guess far ahead, or a day nobody was sure of, is not what it lasted', () => {
  expect(lasted(['2026-01-01', '2026-05-01'], [['2026-02-20', 35]])).toEqual([120, undefined]);
  // Soon after it came, that is a guess from how long it usually lasts.
  expect(lasted(['2026-01-01', '2026-03-02'], [['2026-01-08', 14]])).toEqual([60, undefined]);
  // It may have been about the one that came some day nobody was sure of.
  expect(lasted(['2026-01-01', null], [['2026-02-01', 7]])).toEqual([undefined, undefined]);
  expect(lasted(['2026-01-01', null, '2026-03-02', '2026-04-01'])).toEqual([
    undefined,
    undefined,
    30,
    undefined,
  ]);
});

test('on the day the next one came, what was said first was about the last one', () => {
  const both = (hour: string) => lasted(['2026-01-01', '2026-01-15'], [['2026-01-15', 10, hour]]);
  expect(both('09')).toEqual([24, undefined]);
  expect(both('15')).toEqual([14, undefined]);
});

const those = (...all: [days: number | undefined, before?: true][]) =>
  all.map(([days, before], at) =>
    bought('Tea', `2026-${String(12 - at).padStart(2, '0')}-01`, null, { lasted: days, before }),
  );

test('how long one usually lasts takes a few, the latest, of what is bought now', () => {
  expect(usuallyLasts(those([undefined], [35], [36]))).toBeUndefined();
  // Never rounded up, or a little more would seem to be left each time.
  expect(usuallyLasts(those([36], [36], [35]))).toBe(35);
  expect(usuallyLasts(those([75], [75], [75]))).toBe(75);
  expect(usuallyLasts(those([35], [35], [70, true], [70, true]))).toBeUndefined();
  expect(usuallyLasts(those([35], [35], [35], [35], [35], [35], [60]))).toBe(35);
  expect(usuallyLasts(those([0.4], [0.4], [0.4]), 1)).toBe(1);
});

test('a holiday, or one that couldn’t be ordered, is not how long one lasts', () => {
  expect(usuallyLasts(those([210], [35], [36], [34]))).toBeUndefined();
  expect(usuallyLasts(those([35], [36], [34], [210], [35]))).toBe(35);
});

test('buying several close together is not using it faster', () => {
  expect(usuallyLasts(those([67], [3], [67], [3], [67], [3]), 35)).toBeUndefined();
  expect(usuallyLasts(those([85], [5], [5], [5]), 25)).toBeUndefined();
  // Before even one was meant to run out, or in no time at all if nobody has said.
  expect(usuallyLasts(those([5], [5], [5], [25], [25], [25]), 25)).toBeUndefined();
  expect(usuallyLasts(those([5], [5], [5]))).toBeUndefined();
  expect(usuallyLasts(those([9], [9], [9]), 25)).toBe(9);
  // Three got on one day only say it once.
  const once = those([10], [10], [10]).map((one) => ({ ...one, day: '2026-01-01' }));
  expect(usuallyLasts(once, 30)).toBeUndefined();
});

test('once it lasts longer or less than it did, only the latest count', () => {
  expect(usuallyLasts(those([50], [50], [50], [20], [20], [20]), 50)).toBe(50);
  expect(usuallyLasts(those([20], [20], [20], [50], [50], [50]), 50)).toBe(20);
});

test('going by less says that is how it was all along, and going by more doesn’t', () => {
  const all = those([35], [35], [35], [50, true]);
  const now = { orderLasts: 49, lastedFrom: null };
  expect(goBy(all, 35, now, today)).toEqual({
    orderLasts: 35,
    lastedFrom: '2026-10-01 2027-01-01 35',
  });
  expect(goBy(all, 60, now, today)).toEqual({ orderLasts: 60, lastedFrom: null });
  expect(goBy(all, 35, { ...now, orderLasts: null }, today).lastedFrom).toBeNull();
  // What was said before still holds for those.
  const said = { orderLasts: 60, lastedFrom: '2026-01-01 2026-02-01 35' };
  expect(goBy(all, 70, said, today).lastedFrom).toBe(said.lastedFrom);
  expect(goBy(all, 42, said, today).lastedFrom).toBe(
    '2026-01-01 2026-02-01 35,2026-10-01 2027-01-01 42',
  );
  // As often as anyone likes, in what can be kept.
  let often = said;
  for (let days = 59; days > 40; days -= 1) {
    often = { orderLasts: 60, lastedFrom: goBy(all, days, often, today).lastedFrom ?? '' };
  }
  expect(readLasted(often.lastedFrom)).toHaveLength(9);
});

test('how long some lasted is only read as it is written', () => {
  const one = '2026-01-01 2026-02-01 35';
  expect(readLasted(one)).toEqual([{ from: '2026-01-01', to: '2026-02-01', days: 35 }]);
  for (const wrong of [
    '',
    35,
    `${one},`,
    `${one} 1`,
    '2026-01-01 35',
    '2026-02-01 2026-01-01 35',
    '2026-02-30 2026-03-01 35',
    '2026-01-01 2026-02-01 0',
    '2026-01-01 2026-02-01 999',
    Array(10).fill(one).join(','),
  ]) {
    expect(readLasted(wrong)).toBeUndefined();
  }
});

test('it is only said to be off when that is worth minding', () => {
  expect(isOff(35, 42)).toBe(false);
  expect(isOff(35, 49)).toBe(true);
  expect(isOff(5, 6)).toBe(false);
  expect(isOff(35, null)).toBe(true);
  const [group] = look([bought('Tea', '2026-12-01', null)]).groups;
  const words = (days?: number, set?: number | null) =>
    group && partWords(group, 'thing', { days, set }).detail;
  expect(words(35, 49)).toBe('Once. Lasts about five weeks, but is set to seven weeks.');
  // In weeks these would be the same.
  expect(words(17, 14)).toBe('Once. Lasts about 17 days, but is set to two weeks.');
  expect(words(28, 30)).toBe('Once. Lasts about the month it is set to.');
  expect(words(35, null)).toBe('Once.');
  expect(words(undefined, 35)).toBe('Once.');
});

/** Latest first, a month apart: how long each took to arrive. */
const arrived = (took: (number | undefined)[], extra: Partial<Bought> = {}) =>
  took.map((days, n) =>
    bought('Tea', `2026-${String(12 - n).padStart(2, '0')}-01`, null, {
      supplier: 'Example Teas',
      ...(days !== undefined && { took: days }),
      ...extra,
    }),
  );
const told = (all: Bought[], by: SpentBy) => {
  const [group] = look(all, by, null).groups;
  return group && partWords(group, by).detail;
};

test('a Supplier says how long it takes, and how much that goes by', () => {
  const says = (...took: (number | undefined)[]) =>
    told(arrived(took), 'supplier')?.replace(/^.*?1 thing\. ?/, '');
  expect(says(undefined)).toBe('');
  expect(says(3, undefined)).toBe('Took 3 days to arrive, the one time that is known.');
  expect(says(3, 3)).toBe('Takes about 3 days to arrive, going by 2 deliveries.');
  expect(says(0, 0, 0)).toBe('Takes less than a day to arrive, going by 3 deliveries.');
  // One very slow one isn't usual, but is worth knowing.
  expect(says(3, 21, 3, 4)).toBe(
    'Takes about 4 days to arrive, going by 4 deliveries. The longest took three weeks.',
  );
  expect(says(3, 4, 3)).not.toContain('longest');
});

test('things sent together came once, and without a Supplier nothing is said of one', () => {
  const both = [
    ...arrived([3, 9]),
    ...arrived([3], { of: { id: 'Foil', name: 'Foil', service: false, topic: null } }),
  ];
  expect(told(both, 'supplier')).toContain('going by 2 deliveries');
  expect(told(arrived([3, 3], { supplier: null }), 'supplier')).toBe('Twice, 1 thing.');
  expect(told(arrived([3, 3]), 'topic')).toBe('Twice, 1 thing.');
});

test('one thing only says how long it takes to arrive once that has clearly changed', () => {
  const says = (...took: number[]) => told(arrived(took), 'thing') ?? '';
  expect(says(9, 9, 9, 3, 3, 3)).toContain(
    'Slower to arrive lately, about 9 days instead of 3 days.',
  );
  expect(says(2, 1, 2, 6, 7, 6)).toContain(
    'Quicker to arrive lately, about 2 days instead of 6 days.',
  );
  for (const same of [
    [9, 9, 9, 3, 3],
    [9, 3, 3, 3, 3, 3],
    [4, 4, 4, 3, 3, 3],
    [22, 22, 22, 20, 20, 20],
  ]) {
    expect(says(...same)).not.toContain('arrive');
  }
});

test('how often it had run out first is out of the times anyone said', () => {
  const says = (...how: Bought['timing'][]) => {
    const all = arrived(how.map(() => undefined)).map((one, n) => ({ ...one, timing: how[n] }));
    return told(all, 'thing')?.match(/Ran out.*$/)?.[0];
  };
  expect(says('inTime', 'early', undefined)).toBeUndefined();
  expect(says('ranOut', undefined)).toBe('Ran out first the one known time.');
  expect(says('ranOut', 'ranOut')).toBe('Ran out first both times.');
  expect(says('ranOut', 'ranOut', 'ranOut')).toContain('first all 3 times.');
  expect(says('inTime', 'ranOut', undefined, 'early', 'ranOut')).toBe(
    'Ran out first 2 of the 4 known times.',
  );
  // Better lately, going by the latest three that anyone said.
  expect(says('inTime', undefined, 'early', 'inTime', 'ranOut')).toBe(
    'Ran out first 1 of the 4 known times, but not the last 3.',
  );
  expect(says('inTime', 'inTime', 'ranOut')).toBe('Ran out first 1 of 3 times.');
  expect(told(arrived([3], { timing: 'ranOut' }), 'supplier')).not.toContain('Ran out');
});

test('months along the bottom say when, or years once there are many', () => {
  const says = (first: string, on = today) => ticksFrom(first, on).map(({ label }) => label);
  expect(says('2026-02')).toEqual(['Feb', 'May', 'Aug', 'Nov']);
  expect(says('2026-10', '2026-12-31')).toEqual(['Oct', 'Nov', 'Dec']);
  // One that has only just started would be cut off.
  expect(says('2026-11')).toEqual(['Nov', 'Dec']);
  expect(says('2025-08')).toEqual(['Aug 25', 'Feb 26', 'Aug 26']);
  expect(says('2023-06')).toEqual(['2024', '2025', '2026']);
  expect(says('2027-01', '2027-01-20')).toEqual(['Jan']);
  expect(ticksFrom(undefined, today)).toEqual([]);
  expect(ticksFrom('2026-02', today).map(({ at }) => Math.round(at * 100))).toEqual([
    0, 27, 54, 82,
  ]);
});

const clumping = { product: 'Example Clumping' };
const crystals = { product: 'Example Crystals' };

test('a different product is kept apart, and only compared with itself', () => {
  const all = [
    bought('Litter', '2026-12-01', 1200, crystals),
    bought('Litter', '2026-10-01', 3000, clumping),
    bought('Litter', '2026-08-01', 2500, { product: 'example clumping' }),
  ];
  const [group] = look(all).groups;
  const detail = group && partWords(group, 'thing').detail;
  expect(detail).toContain('2 products');
  expect(detail).toContain('lately Example Crystals.');
  expect(detail).not.toContain('Last cost');
  const [first, second] = byProduct(all);
  expect([first?.product, first?.those.length, second?.those.length]).toEqual([
    'Example Crystals',
    1,
    2,
  ]);
  expect(productWords(second?.those ?? [])).toContain('Last cost 30.00');
});

test('a different amount is put next to what that much of the usual costs', () => {
  const all = [
    bought('Litter', '2026-12-01', 1200, { ...clumping, much: '50' }),
    bought('Litter', '2026-10-01', 3000, clumping),
  ];
  const [group] = look(all).groups;
  expect(group && partWords(group, 'thing').detail).toContain(
    'Bought in the usual amount, that much cost about 15.00.',
  );
});

test('how long one lasts goes by the usual product, and by what has been usual since', () => {
  const each = [
    bought('Litter', '2026-12-01', null, { ...clumping, lasted: 30 }),
    bought('Litter', '2026-11-20', null, { ...crystals, lasted: 9 }),
    bought('Litter', '2026-10-01', null, { ...clumping, lasted: 30 }),
    // A smaller bag, which has been the usual since.
    bought('Litter', '2026-09-01', null, { ...clumping, lasted: 30, much: '33 5 kg', kept: true }),
  ];
  expect(usuallyLasts(each, 60, { product: 'Example Clumping' })).toBe(30);
  expect(usuallyLasts(each, 60, { product: 'Example Crystals' })).toBeUndefined();
});

test('one product that nobody called the usual still says how long it lasts', () => {
  const each = ['2026-12-01', '2026-11-01', '2026-10-01'].map((day) =>
    bought('Litter', day, null, { ...crystals, lasted: 40 }),
  );
  expect(usuallyLasts(each, 60, { product: null })).toBe(40);
});
