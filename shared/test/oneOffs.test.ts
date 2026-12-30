import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import { applyChange, type ItemChange } from '../src/changes.ts';
import { orbit } from '../src/orbit.ts';
import { nudge, summary } from '../src/reminders.ts';
import { attention, isWhenever, plan, standing } from '../src/supply.ts';

const latch: Item = {
  id: 'latch',
  name: 'Fix the gate latch',
  leadDays: null,
  usualDays: 7,
  kind: 'service',
  oneOff: 1,
  by: '2026-04-10',
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
};
const booked = { ...latch, leadDays: 14 };
const whenever: Item = { ...latch, by: 'any' };

test('a One-off comes up two weeks before the day it needs doing by, and reminds from a week', () => {
  expect(attention(latch, '2026-03-27')).toBeUndefined();
  expect(standing(latch, '2026-03-27')).toBe('to do by Fri 10 Apr');
  expect(plan(latch, '2026-03-20')).toBe(
    'It needs doing by Fri 10 Apr. Orbit will bring it up about Sat 4 Apr.',
  );
  // Sydney's clocks change on 5 April.
  expect(attention(latch, '2026-03-28')).toMatchObject({ soon: false });
  expect(attention(latch, '2026-04-04')).toMatchObject({ soon: true, actBy: '2026-04-10' });
  expect(attention(latch, '2026-04-06')?.headline).toBe('do it by Friday');
  expect(attention(latch, '2026-04-09')?.headline).toBe('do it by tomorrow');
  expect(attention(latch, '2026-04-10')?.headline).toBe('do it today');
  expect(attention(latch, '2026-04-11')).toMatchObject({
    headline: 'was due yesterday',
    detail: '',
  });
});

test('one that has to be booked counts back from its day', () => {
  expect(attention(booked, '2026-03-24')).toMatchObject({
    headline: 'book by Friday',
    detail: 'It needs doing by Fri 10 Apr. Usually booked about two weeks ahead.',
  });
  expect(attention(booked, '2026-04-06')).toMatchObject({
    headline: 'book today',
    detail: 'It needs doing by Friday. It may not be done in time.',
  });
});

test('with no day it is never brought up, and that is not the same as not being asked', () => {
  for (const item of [whenever, { ...latch, by: null }]) {
    expect(isWhenever(item)).toBe(true);
    expect(attention(item, '2036-01-01')).toBeUndefined();
    expect(standing(item, '2026-04-10')).toBe('for when you have time');
    expect(summary([item], '2026-04-10')).toBeUndefined();
    expect(nudge(item, '2026-04-10')).toBeUndefined();
  }
  expect(plan(whenever, '2026-04-10')).toContain('won’t remind you');
  expect(plan({ ...latch, by: null }, '2026-04-10')).toContain('Say when');
});

test('one reported Running low before it was known to be a One-off keeps that day until told another', () => {
  const low = { id: 'low', noticedOn: '2026-04-01', lastsDays: 7 };
  expect(attention({ ...latch, by: null, low }, '2026-04-06')?.neededBy).toBe('2026-04-08');
  expect(attention({ ...latch, low }, '2026-04-06')?.neededBy).toBe('2026-04-10');
  expect(isWhenever({ ...whenever, low })).toBe(true);
});

test('a reminder about one offers Done, or Booked if it has to be', () => {
  expect(summary([latch], '2026-04-06')).toMatchObject({
    title: 'Fix the gate latch: do it by Friday',
    canFinish: { itemId: 'latch', on: '2026-04-06' },
  });
  expect(nudge(latch, '2026-04-10')).toMatchObject({
    title: 'Last day for Fix the gate latch',
    canFinish: { itemId: 'latch' },
  });
  expect(nudge(latch, '2026-04-11')).toBeUndefined();
  expect(nudge(latch, '2026-04-10')?.body).not.toMatch(/ $/);
  const ask = summary([booked], '2026-03-25');
  expect(ask).toMatchObject({ canOrder: { label: 'Booked' } });
  expect(ask).not.toHaveProperty('canFinish');
});

test('in Orbit it comes closer as its day does', () => {
  const ring = (item: Item, today: string) =>
    orbit({ items: [item], routines: [] }, { today, minutes: 600 }, item.id).planets[0]?.ring;
  expect(ring(latch, '2026-03-01')).toBe(2);
  expect(ring(latch, '2026-04-06')).toBe(1);
  expect(ring(latch, '2026-04-10')).toBe(0);
  expect(ring(whenever, '2026-04-10')).toBe(2);
});

test('Done takes it away at once on the phone, and undoing puts it back as it was', () => {
  const kept = { id: 'x', at: Date.parse('2026-04-06T01:00:00Z'), itemId: 'latch' };
  const after = (items: Item[], change: ItemChange) =>
    applyChange(items, change, 'Australia/Sydney');
  const done = { ...kept, orderId: 'done' };
  const got: ItemChange = { ...done, kind: 'got', since: '2026-04-06', orders: 0 };
  expect(after([latch], got)).toEqual([]);
  // One that needs doing every so often stays.
  expect(after([{ ...latch, oneOff: null }], got)).toHaveLength(1);
  const undo: ItemChange = { ...done, kind: 'undoGot', supply: null, item: latch };
  expect(after([], undo)).toEqual([latch]);
  expect(after([latch], undo)).toEqual([latch]);
  const order = { id: 'done', orderedOn: '2026-04-01', expectedOn: null };
  const was = { ...latch, order };
  expect(after([was], { ...done, kind: 'arrived', daysAgo: 0 })).toEqual([]);
  const back: ItemChange = { ...done, kind: 'undoArrived', order, low: null, item: was };
  expect(after([], back)).toEqual([was]);
});

test('only an answer is kept', () => {
  expect(checkAnswer('oneOff', 1)).toBe(1);
  expect(checkAnswer('oneOff', null)).toBeNull();
  for (const value of [0, 2, true, 'yes']) expect(checkAnswer('oneOff', value)).toBeUndefined();
  expect(checkAnswer('by', '2028-02-29')).toBe('2028-02-29');
  expect(checkAnswer('by', 'any')).toBe('any');
  for (const value of ['2026-02-29', 'soon', '', 5])
    expect(checkAnswer('by', value)).toBeUndefined();
});
