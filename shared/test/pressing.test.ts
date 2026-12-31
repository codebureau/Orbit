import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { howPressing, inOrder } from '../src/pressing.ts';
import type { Routine } from '../src/routines.ts';

const today = '2026-03-02';
const at = (minutes = 9 * 60, day = today) => ({ today: day, minutes });
const item = (changes: Partial<Item> = {}): Item => ({
  id: 'litter',
  name: 'Cat litter',
  leadDays: 3,
  usualDays: 7,
  kind: 'buy',
  orderLasts: 35,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
  ...changes,
});
const low = (lastsDays: number) => ({ low: { id: 'low', noticedOn: today, lastsDays } });
const how = (changes: Partial<Item>) => howPressing(item(changes), at());

test('an Item presses more as its day to act comes and goes', () => {
  expect(how({})).toBeUndefined();
  expect(how(low(30))).toBeUndefined();
  expect(how(low(4))).toBe('soon');
  expect(how(low(3))).toBe('now');
  // Not run out, but too late to come in time.
  expect(how(low(2))).toBe('overdue');
  expect(howPressing(item(low(3)), at(0, '2026-03-03'))).toBe('overdue');
});

test('with no Lead time, or bought locally, it is the day it is needed that counts', () => {
  for (const leadDays of [null, 0]) {
    expect(how({ ...low(1), leadDays })).toBe('soon');
    expect(how({ ...low(0), leadDays })).toBe('now');
    expect(howPressing(item({ ...low(0), leadDays }), at(0, '2026-03-03'))).toBe('overdue');
  }
});

test('once it is ordered, or can’t be yet, it needs nobody', () => {
  const order = { id: 'order', orderedOn: today, expectedOn: null };
  expect(how({ ...low(0), order })).toBeUndefined();
  const heldUp = { id: 'held', until: '2026-03-05', lowId: 'low' };
  expect(how({ ...low(0), heldUp })).toBeUndefined();
});

test('a Routine is for now from when it is brought up, and overdue the day after', () => {
  const part = { id: 'p', version: 'v', name: null, every: 1, unit: 'week', until: null } as const;
  const bins = {
    id: 'bins',
    name: 'Bins',
    parts: [{ ...part, startsOn: '2026-03-03', from: '2026-03-03' }],
    remind: { daysBefore: 1, at: null },
    cutOff: null,
    done: [],
  } as unknown as Routine;
  expect(howPressing(bins, at(0, '2026-03-01'))).toBeUndefined();
  expect(howPressing(bins, at())).toBe('now');
  expect(howPressing(bins, at(0, '2026-03-03'))).toBe('now');
  expect(howPressing(bins, at(0, '2026-03-04'))).toBe('overdue');
  expect(howPressing({ ...bins, done: ['2026-03-03'] }, at(0, '2026-03-04'))).toBeUndefined();
});

const routine = (name: string, on: string, changes: Partial<Routine> = {}): Routine => ({
  id: name,
  name,
  parts: [{ id: 'p', name: null, every: 4, unit: 'week', startsOn: on, until: null }],
  remind: null,
  cutOff: null,
  done: [],
  ...changes,
});
const names = (things: (Item | Routine)[], minutes?: number) =>
  inOrder(things, at(minutes)).map(({ name }) => name);

test('there is one order: overdue, now, then soonest, with Routines mixed in', () => {
  const things = [
    routine('Bins', today),
    routine('Plants', '2026-03-01'),
    item({ name: 'Tea', ...low(5) }),
    item({ name: 'Foil', ...low(30) }),
    item({ name: 'Soap', ...low(4) }),
    item({ name: 'Twine', ...low(3) }),
    item({ name: 'Cat litter', ...low(0) }),
  ];
  const order = ['Cat litter', 'Plants', 'Bins', 'Twine', 'Soap', 'Tea', 'Foil'];
  expect(names(things)).toEqual(order);
  // Whatever order they came in, except where two are the same.
  expect(names(things.toReversed()).filter((name) => name !== 'Bins')).toEqual(
    order.filter((name) => name !== 'Bins'),
  );
});

test('within a day, what has a time of its own is first, by that time', () => {
  const things = [
    item({ name: 'Twine', ...low(3) }),
    routine('No time', today),
    routine('Whenever', today, { cutOff: 'never' }),
    routine('At 7pm', today, { remind: { daysBefore: 0, at: '19:00' } }),
    // When it stops mattering counts for more than when it was mentioned.
    routine('By 10am', today, { cutOff: '10:00', remind: { daysBefore: 1, at: '20:00' } }),
  ];
  expect(names(things)).toEqual(['By 10am', 'At 7pm', 'Twine', 'No time', 'Whenever']);
});

test('one brought up the day before is for doing today, not tomorrow', () => {
  const tomorrow = '2026-03-03';
  const evening = { remind: { daysBefore: 1, at: '19:00' }, cutOff: '07:00' };
  const things = [
    item({ name: 'Soap', ...low(4) }),
    routine('Early', tomorrow, { remind: { daysBefore: 1, at: null } }),
    item({ name: 'Twine', ...low(3) }),
    routine('Bins', tomorrow, evening),
    // Its 7am is tomorrow's, so this ends first.
    routine('By noon', today, { cutOff: '12:00' }),
  ];
  expect(names(things)).toEqual(['By noon', 'Bins', 'Twine', 'Early', 'Soap']);
});
