import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import {
  amount,
  countedAs,
  countOn,
  lasting,
  leftName,
  leftNow,
  portionNames,
  settle,
  several,
  shortOn,
  type Use,
} from '../src/counting.ts';
import type { Part, Routine } from '../src/routines.ts';
import { adviseRoutine } from '../src/routines.ts';
import {
  afterCounting,
  afterGetting,
  attention,
  plan,
  runsOutOn,
  standing,
} from '../src/supply.ts';

const monthly: Part = {
  id: 'all',
  name: null,
  every: 1,
  unit: 'month',
  startsOn: '2026-03-10',
  until: null,
};
/** 1 tablet for one cat and half for the other, on the 10th of each month. */
const treatment = (changes: Partial<Use> = {}): Use => ({
  parts: [monthly],
  portions: [
    { halves: 2, from: '2026-03-02', until: null },
    { halves: 1, from: '2026-03-02', until: null },
  ],
  done: [],
  ...changes,
});
const today = '2026-03-02';
const tablets = (halves: number, changes: Partial<Item> = {}): Item => ({
  id: 'tablets',
  name: 'Cat tablets',
  leadDays: 3,
  usualDays: 7,
  kind: 'buy',
  orderLasts: null,
  pack: null,
  packs: 1,
  unit: 'tablet',
  holds: 6,
  uses: [treatment()],
  supply: afterCounting(halves, [treatment()], today),
  low: null,
  order: null,
  ...changes,
});

test('it goes down by every Portion on each day the Routine comes round, done or not', () => {
  const count = { on: today, halves: 12 };
  const left = (day: string, use = treatment()) => leftNow(count, [use], day);
  expect(left('2026-03-10')).toBe(12);
  expect(left('2026-03-11')).toBe(9);
  expect(left('2026-04-11')).toBe(6);
  expect(left('2026-07-11')).toBe(0);
  expect(left('2026-12-11')).toBe(0);
  // Done today, or early, it has already gone.
  expect(left('2026-03-10', treatment({ done: ['2026-03-10'] }))).toBe(9);
  expect(left('2026-03-09', treatment({ done: ['2026-03-10'] }))).toBe(9);
  expect(left('2026-03-11', treatment({ done: ['2026-03-10'] }))).toBe(9);
});

test('it runs short on the first day there is not enough for', () => {
  const count = (halves: number) => shortOn({ on: today, halves }, [treatment()]);
  expect(count(12)).toBe('2026-07-10');
  expect(count(11)).toBe('2026-06-10');
  expect(count(0)).toBe('2026-03-10');
  expect(shortOn({ on: today, halves: 2 }, [treatment({ portions: [] })])).toBeNull();
});

test('two parts of a Rotation on one day use it once, and two Routines use it twice', () => {
  const both = treatment({ parts: [monthly, { ...monthly, id: 'other' }] });
  expect(countOn({ on: today, halves: 12 }, [both], '2026-03-11').halves).toBe(9);
  expect(countOn({ on: today, halves: 12 }, [both, treatment()], '2026-03-11').halves).toBe(6);
});

test('changing a Portion or the pattern leaves what came before as it was', () => {
  const changed = treatment({
    portions: [
      { halves: 2, from: '2026-03-02', until: '2026-04-01' },
      { halves: 4, from: '2026-04-01', until: null },
    ],
  });
  expect(countOn({ on: today, halves: 12 }, [changed], '2026-04-11').halves).toBe(6);
  const stopped = treatment({
    parts: [{ ...monthly, until: '2026-03-10' }],
    done: ['2026-03-10'],
  });
  // Done that day, and only then changed.
  expect(countOn({ on: today, halves: 12 }, [stopped], '2026-05-01').halves).toBe(9);
});

test('saying how many are left on the day counts what that day has already used', () => {
  const done = treatment({ done: ['2026-03-10'] });
  const after = countedAs(6, [done], '2026-03-10');
  expect(leftNow(after, [done], '2026-03-10')).toBe(6);
  expect(leftNow(after, [done], '2026-03-11')).toBe(6);
  // However many People said it was done.
  const twice = treatment({ done: ['2026-03-10', '2026-03-10'] });
  expect(countedAs(6, [twice], '2026-03-10')).toEqual(after);
  const before = countedAs(6, [treatment()], '2026-03-10');
  expect(leftNow(before, [treatment()], '2026-03-10')).toBe(6);
  expect(leftNow(before, [treatment()], '2026-03-11')).toBe(3);
});

test('it settles to today, unless there was not enough for a day before that', () => {
  const settled = (halves: number) => settle({ on: today, halves }, [treatment()], '2026-05-01');
  expect(settled(12)).toEqual({ on: '2026-05-01', halves: 6 });
  expect(settled(4)).toEqual({ on: '2026-04-10', halves: 1 });
  expect(shortOn(settled(4), [treatment()])).toBe('2026-04-10');
});

test('days’ worth becomes a number only if something was using it then', () => {
  expect(lasting(60, [treatment()], today)).toEqual({ on: today, halves: 6 });
  expect(lasting(60, [treatment()], '2026-03-01')).toBeUndefined();
  expect(lasting(60, [], today)).toBeUndefined();
});

test('it says what is left, and when to order more', () => {
  expect(standing(tablets(12), today)).toBe('about 6 tablets left');
  expect(plan(tablets(12), today)).toBe(
    'About 6 tablets left, enough until Fri 10 Jul. Orbit will bring it up about Wed 1 Jul.',
  );
  expect(attention(tablets(12), '2026-06-20')).toBeUndefined();
  expect(attention(tablets(12), '2026-07-01')).toMatchObject({
    headline: 'order by Tuesday',
    detail: 'Probably none left, not enough for Fri 10 Jul. Usually takes about 3 days to arrive.',
    soon: true,
  });
  expect(attention(tablets(5), '2026-04-01')?.detail).toMatch(/^About 1 tablet left, not enough/);
  expect(plan(tablets(12, { supply: null }), today)).toMatch(/^Say about how many are left/);
  // Nothing uses it any more, so only how long an order lasts says anything.
  expect(runsOutOn(tablets(12, { uses: [], orderLasts: 30 }))).toBe('2026-04-01');
  expect(runsOutOn(tablets(12, { uses: [], orderLasts: 30, packs: 2 }))).toBe('2026-03-17');
  expect(standing(tablets(12, { uses: [] }), '2026-08-01')).toBe('nothing needed');
});

test('what arrives is added, if it is known how many came', () => {
  const got = (changes: Partial<Item>, day = '2026-04-01') =>
    afterGetting(tablets(5, changes), day).count;
  expect(got({})).toEqual({ on: '2026-04-01', halves: 14 });
  expect(got({ packs: 2 })?.halves).toBe(26);
  expect(got({ packs: null })?.halves).toBe(14);
  expect(got({ holds: null })).toBeUndefined();
  expect(got({ supply: null })).toBeUndefined();
  // Noticing it was low says more than the estimate.
  const low = { id: 'low', noticedOn: '2026-03-20', lastsDays: 7 };
  expect(got({ low })?.halves).toBe(12);
});

test('amounts are said as people say them', () => {
  expect([1, 2, 3, 4, 5].map((halves) => amount(halves, 'tablet'))).toEqual([
    'half a tablet',
    '1 tablet',
    '1½ tablets',
    '2 tablets',
    '2½ tablets',
  ]);
  expect(amount(1, 'egg')).toBe('half an egg');
  expect(amount(2, 'tablets')).toBe('1 tablet');
  expect([1, 2, 3].map((halves) => amount(halves))).toEqual(['half', '1', '1½']);
  expect([several('box'), several('tablets'), several('glass')]).toEqual([
    'boxes',
    'tablets',
    'glasses',
  ]);
  expect([amount(2, 'boxes'), several('boxes'), amount(2, 'doses')]).toEqual([
    '1 box',
    'boxes',
    '1 dose',
  ]);
  expect(leftName(0, 'tablet')).toBe('probably none left');
});

test('a Routine says who has how much', () => {
  const portion = (name: string | null, halves: number, from = today) => ({
    id: String(name),
    name,
    itemId: 'tablets',
    halves,
    from,
    until: null,
  });
  const portions = [portion('Miso', 2), portion('Tofu', 1), portion('Later', 9, '2026-05-01')];
  expect(portionNames({ portions }, today, [{ id: 'tablets', unit: 'tablet' }])).toBe(
    '1 tablet for Miso and half a tablet for Tofu',
  );
  expect(portionNames({ portions: [portion(null, 1)] }, today)).toBe('half');
  // One no longer kept track of isn't mentioned.
  expect(portionNames({ portions: [portion(null, 1)] }, today, [])).toBe('');
  const routine: Routine = {
    id: 'r',
    name: 'Cat treatment',
    parts: [monthly],
    remind: null,
    cutOff: '10:00',
    done: [],
    portions,
  };
  const advice = adviseRoutine(routine, { on: today, parts: [monthly] }, today, [tablets(4)]);
  expect(advice.detail).toBe('1 tablet for Miso and half a tablet for Tofu. Until about 10am.');
});
