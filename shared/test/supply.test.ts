import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import {
  afterGetting,
  arrivedAbout,
  attention,
  plan,
  runsOutOn,
  type SupplyEvent,
  standing,
  supplyFrom,
  usually,
} from '../src/supply.ts';

/** A 15 kg bag that lasts 5 weeks and takes 3 days, bought on Monday 2 March. */
const litter: Item = {
  id: 'litter',
  name: 'Cat litter',
  leadDays: 3,
  usualDays: 7,
  orderLasts: 35,
  pack: '15 kg bag',
  packs: null,
  supply: { on: '2026-03-02', left: 0, orders: 1 },
  low: null,
  order: null,
};

test('an order runs out after as long as it usually lasts, across months and clock changes', () => {
  expect(runsOutOn(litter)).toBe('2026-04-06'); // Sydney's clocks change on 5 April.
  expect(runsOutOn({ ...litter, orderLasts: null })).toBeNull();
  expect(runsOutOn({ ...litter, supply: null })).toBeNull();
  const half = { on: '2026-03-02', left: 17, orders: 0 };
  expect(runsOutOn({ supply: half, orderLasts: null })).toBe('2026-03-19');
});

test('what was left is used before a new order, and never counts as less than nothing', () => {
  expect(afterGetting(litter, '2026-04-02')).toEqual({ on: '2026-04-02', left: 4, orders: 1 });
  expect(afterGetting(litter, '2026-05-01')).toEqual({ on: '2026-05-01', left: 0, orders: 1 });
  const low = { id: 'low', noticedOn: '2026-03-20', lastsDays: 3 };
  expect(afterGetting({ ...litter, low }, '2026-03-21').left).toBe(2);
  expect(afterGetting({ ...litter, supply: null }, '2026-03-21').left).toBe(0);
});

test('the estimate follows what was recorded, in the order it happened', () => {
  const at = (day: string) => `${day}T01:00:00.000Z`;
  const got = (day: string): SupplyEvent => ({ day, at: at(day), kind: 'got' });
  const left = (day: string, days: number): SupplyEvent => ({
    day,
    at: at(day),
    kind: 'left',
    days,
  });
  expect(supplyFrom([], 35)).toBeNull();
  const two = [got('2026-03-30'), got('2026-03-02')];
  expect(supplyFrom(two, 35)).toEqual({ on: '2026-03-30', left: 7, orders: 1 });
  // Someone noticing always beats the estimate.
  expect(supplyFrom([...two, left('2026-04-01', 3)], 35)).toEqual({
    on: '2026-04-01',
    left: 3,
    orders: 0,
  });
  // On one day, the time decides.
  const early: SupplyEvent = {
    day: '2026-03-02',
    at: '2026-03-02T00:00:00.000Z',
    kind: 'left',
    days: 2,
  };
  expect(supplyFrom([got('2026-03-02'), early], 35)).toEqual({
    on: '2026-03-02',
    left: 2,
    orders: 1,
  });
});

test('it is brought up in time to order, and says it is an estimate', () => {
  // Runs out 6 April, so order by 3 April.
  expect(attention(litter, '2026-03-20')).toBeUndefined();
  expect(attention(litter, '2026-03-21')).toMatchObject({ actBy: '2026-04-03', soon: false });
  expect(attention(litter, '2026-03-27')?.soon).toBe(false);
  expect(attention(litter, '2026-03-28')).toMatchObject({
    soon: true,
    headline: 'order by Friday',
    detail: 'Estimated to run out about Mon 6 Apr. Usually takes about 3 days to arrive.',
  });
  expect(attention(litter, '2026-04-10')).toMatchObject({
    headline: 'may have run out',
    detail: 'Estimated to run out Mon 6 Apr. Buy it locally, or order today.',
  });
  expect(attention({ ...litter, leadDays: null }, '2026-04-02')).toMatchObject({
    headline: 'may run out about Monday',
    detail: 'That is an estimate.',
  });
});

test('Running low overrides the estimate, and an order quiets it', () => {
  const low = { id: 'low', noticedOn: '2026-03-10', lastsDays: 7 };
  expect(attention({ ...litter, low }, '2026-03-10')?.headline).toBe('order by Saturday');
  const order = { id: 'order', orderedOn: '2026-04-02' };
  expect(attention({ ...litter, order }, '2026-04-02')).toBeUndefined();
});

test('an arrival nobody was sure of is estimated between ordering and saying so', () => {
  const order = { orderedOn: '2026-03-02' };
  expect(arrivedAbout(order, '2026-03-09', '2026-03-10', 3)).toBe('2026-03-09');
  expect(arrivedAbout(order, null, '2026-03-10', 3)).toBe('2026-03-05');
  expect(arrivedAbout(order, null, '2026-03-03', 3)).toBe('2026-03-03');
  expect(arrivedAbout(order, null, '2026-03-10', null)).toBe('2026-03-02');
  expect(arrivedAbout(order, null, '2026-03-10', 3, '2026-03-06')).toBe('2026-03-06');
});

test('it says what the answers will mean', () => {
  expect(plan({ ...litter, orderLasts: null }, '2026-03-02')).toMatch(/^Say how long an order/);
  expect(plan({ ...litter, supply: null }, '2026-03-02')).toMatch(/^Say how much is left/);
  expect(plan(litter, '2026-03-02')).toBe(
    'It should last until about Mon 6 Apr. Orbit will bring it up about Sat 28 Mar.',
  );
  // The day it says is the first day it is so.
  expect(attention(litter, '2026-03-28')?.soon).toBe(true);
  expect(plan(litter, '2026-04-01')).toBe('Order by Friday.');
  expect(standing(litter, '2026-03-02')).toBe('should last until about Mon 6 Apr');
  expect(standing({ ...litter, supply: null }, '2026-03-02')).toBe('nothing needed');
  expect(usually(litter)).toBe('You buy 15 kg bag.');
  expect(usually({ ...litter, packs: 2 })).toBe('You buy 2 × 15 kg bag.');
  expect(usually({ ...litter, pack: null, packs: 2 })).toBe('');
});

test('only real answers are kept, and any can be taken back', () => {
  expect(checkAnswer('orderLasts', 35)).toBe(35);
  expect(checkAnswer('pack', '  box of 80 ')).toBe('box of 80');
  for (const question of ['orderLasts', 'pack', 'packs']) {
    expect(checkAnswer(question, null)).toBeNull();
    for (const wrong of [0, -1, 1.5, 731, true, {}, ' ', 'x'.repeat(41), undefined]) {
      expect(checkAnswer(question, wrong), `${question} ${wrong}`).toBeUndefined();
    }
  }
  expect(checkAnswer('packs', '2')).toBeUndefined();
  expect(checkAnswer('name', null)).toBeUndefined();
});
