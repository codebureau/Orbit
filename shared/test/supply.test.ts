import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import { nudge, summary } from '../src/reminders.ts';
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
  kind: null,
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
  expect(runsOutOn({ kind: null, supply: half, orderLasts: null })).toBe('2026-03-19');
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
  const bag = { orderLasts: 35, kind: null };
  expect(supplyFrom([], () => bag)).toBeNull();
  const two = [got('2026-03-30'), got('2026-03-02')];
  expect(supplyFrom(two, () => bag)).toEqual({ on: '2026-03-30', left: 7, orders: 1 });
  // Someone noticing always beats the estimate.
  expect(supplyFrom([...two, left('2026-04-01', 3)], () => bag)).toEqual({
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
  expect(supplyFrom([got('2026-03-02'), early], () => bag)).toEqual({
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
  const order = { id: 'order', orderedOn: '2026-04-02', expectedOn: null };
  expect(attention({ ...litter, order }, '2026-04-02')).toBeUndefined();
});

test('an arrival nobody was sure of is estimated between ordering and saying so', () => {
  const order = { orderedOn: '2026-03-02', expectedOn: null };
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
  expect(plan(litter, '2026-04-01')).toBe('Order by Friday (estimate).');
  expect(standing(litter, '2026-03-02')).toBe('should last until about Mon 6 Apr');
  expect(standing({ ...litter, supply: null }, '2026-03-02')).toBe('nothing needed');
  expect(usually(litter)).toBe('You buy 15 kg bag.');
  expect(usually({ ...litter, packs: 2 })).toBe('You buy 2 × 15 kg bag.');
  expect(usually({ ...litter, pack: null, packs: 2 })).toBe('');
});

test('only real answers are kept, and any can be taken back', () => {
  expect(checkAnswer('orderLasts', 35)).toBe(35);
  expect(checkAnswer('pack', '  box of 80 ')).toBe('box of 80');
  expect(checkAnswer('soon', 14)).toBe(14);
  expect(checkAnswer('soon', 61)).toBeUndefined();
  expect(checkAnswer('soonAsked', '2026-02-30')).toBeUndefined();
  expect(checkAnswer('soonAsked', '2026-02-28')).toBe('2026-02-28');
  expect(checkAnswer('leadKept', 1.5)).toBeUndefined();
  expect(checkAnswer('kind', 'service')).toBe('service');
  for (const question of ['kind', 'orderLasts', 'pack', 'packs']) {
    expect(checkAnswer(question, null)).toBeNull();
    for (const wrong of [0, -1, 1.5, 731, true, {}, ' ', 'x'.repeat(41), undefined]) {
      expect(checkAnswer(question, wrong), `${question} ${wrong}`).toBeUndefined();
    }
  }
  expect(checkAnswer('packs', '2')).toBeUndefined();
  expect(checkAnswer('name', null)).toBeUndefined();
});

/** Every 12 weeks, booked two weeks ahead, last done on Monday 2 March. */
const windows: Item = {
  ...litter,
  id: 'windows',
  name: 'Window clean',
  kind: 'service',
  leadDays: 14,
  orderLasts: 84,
  pack: null,
};

test('a service comes up a set time after it was last done, in its own words', () => {
  // Due 25 May, so book by 11 May.
  expect(attention(windows, '2026-04-27')).toBeUndefined();
  expect(attention(windows, '2026-05-05')).toMatchObject({
    actBy: '2026-05-11',
    soon: true,
    headline: 'book by Monday',
    detail: 'Due about Mon 25 May. Usually booked about two weeks ahead.',
  });
  expect(attention(windows, '2026-05-11')?.headline).toBe('book today');
  expect(attention(windows, '2026-05-11')?.detail).not.toContain('may not be done in time');
  expect(attention(windows, '2026-05-12')?.detail).toContain('may not be done in time');
  expect(attention(windows, '2026-05-26')).toMatchObject({
    headline: 'was due yesterday',
    detail: 'Book it today.',
  });
  expect(attention({ ...windows, leadDays: 0 }, '2026-05-24')).toMatchObject({
    headline: 'due tomorrow',
    detail: '',
  });
  expect(plan(windows, '2026-03-02')).toBe(
    'It is due about Mon 25 May. Orbit will bring it up about Tue 5 May.',
  );
  expect(standing(windows, '2026-03-02')).toBe('due about Mon 25 May');
});

test('until someone says it needs booking, it is to be done by the day it is due', () => {
  for (const leadDays of [null, 0]) {
    const card = { ...windows, name: 'Library card', leadDays };
    expect(attention(card, '2026-05-24')).toMatchObject({ actBy: '2026-05-25', detail: '' });
    expect(attention(card, '2026-05-26')).toMatchObject({
      headline: 'was due yesterday',
      detail: '',
    });
    expect(nudge(card, '2026-05-24')).toBeUndefined();
    expect(nudge(card, '2026-05-25')).toEqual({
      title: 'Last day for Library card',
      body: 'Due today.',
    });
    expect(summary([card], '2026-05-25')).not.toHaveProperty('canOrder');
    const low = { id: 'low', noticedOn: '2026-05-01', lastsDays: 9, neededOn: '2026-05-10' };
    expect(nudge({ ...card, low }, '2026-05-10')?.body).toBe('Do it today.');
  }
  expect(nudge(windows, '2026-05-11')).toMatchObject({ canOrder: { label: 'Booked' } });
});

test('done early, the next is due a full time later, with nothing left over', () => {
  expect(afterGetting(windows, '2026-05-11')).toEqual({ on: '2026-05-11', left: 0, orders: 1 });
});

test('a date that is coming up needs no repeat', () => {
  const once: Item = {
    ...windows,
    orderLasts: null,
    supply: { on: '2026-03-02', left: 84, orders: 0 },
  };
  expect(attention(once, '2026-05-05')?.headline).toBe('book by Monday');
  expect(plan(once, '2026-03-02')).toContain('It is due about Mon 25 May.');
  // Done once, there is nothing more to expect.
  expect(
    attention({ ...once, supply: afterGetting(once, '2026-05-20') }, '2026-09-01'),
  ).toBeUndefined();
  expect(plan({ ...once, supply: null }, '2026-03-02')).toMatch(/^Say how often/);
  expect(plan({ ...windows, supply: null }, '2026-03-02')).toMatch(/^Say when it is next due/);
});

test('noticing that a service is needed uses its own words too', () => {
  const low = { id: 'low', noticedOn: '2026-03-10', lastsDays: 21 };
  expect(attention({ ...windows, low }, '2026-03-12')?.headline).toBe('book by Tuesday');
  expect(usually({ ...windows, pack: 'bag' })).toBe('');
});

test('an estimate says so even without its detail', () => {
  expect(standing(litter, '2026-03-28')).toBe('order by Friday (estimate)');
  expect(standing(litter, '2026-04-05')).toBe('too late to arrive in time (estimate)');
  expect(standing(litter, '2026-04-10')).toBe('may have run out');
  expect(plan(litter, '2026-03-28')).toBe('Order by Friday (estimate).');
  const low = { id: 'low', noticedOn: '2026-03-10', lastsDays: 7 };
  expect(standing({ ...litter, low }, '2026-03-10')).toBe('order by Saturday');
  const order = { id: 'order', orderedOn: '2026-03-02', expectedOn: null };
  expect(plan({ ...litter, order }, '2026-03-20')).toBe('Has it arrived?');
});

test('a day far off has its year', () => {
  expect(standing({ ...litter, orderLasts: 730 }, '2026-03-02')).toBe(
    'should last until about Wed 1 Mar 2028',
  );
});

test('it is brought up as long before as someone chose, or a week', () => {
  // Order by 3 April.
  const on = (day: string, more: Partial<Item> = {}) => attention({ ...litter, ...more }, day);
  expect(on('2026-03-27')?.soon).toBe(false);
  expect(on('2026-03-28')?.soon).toBe(true);
  expect(on('2026-03-20')).toBeUndefined();
  expect(on('2026-03-20', { soon: 14 })?.soon).toBe(false);
  expect(on('2026-03-21', { soon: 14 })?.soon).toBe(true);
  expect(on('2026-03-31', { soon: 3 })?.soon).toBe(false);
  expect(on('2026-04-01', { soon: 3 })?.soon).toBe(true);
  expect(plan({ ...litter, soon: 14 }, '2026-03-03')).toContain('bring it up about Sat 21 Mar');
  const low = { id: 'low', noticedOn: '2026-03-20', lastsDays: 14 };
  expect(on('2026-03-20', { low })?.soon).toBe(false);
  expect(on('2026-03-20', { low, soon: 14 })?.soon).toBe(true);
  // Something that needs doing has no such answer, even if it was once thought to be bought.
  expect(on('2026-03-21', { kind: 'service', soon: 14 })?.soon).toBe(false);
  expect(on('2026-03-20', { kind: 'service', soon: 14 })).toBeUndefined();
});
