import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { howPressing } from '../src/pressing.ts';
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
