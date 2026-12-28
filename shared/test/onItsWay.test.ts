import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { arrivalChoices, arrivalDay, onItsWay } from '../src/onItsWay.ts';

const order = { id: 'order', orderedOn: '2026-03-02', expectedOn: null }; // Monday
const low = (lastsDays: number) => ({ id: 'low', noticedOn: '2026-03-02', lastsDays });
type Order = NonNullable<Item['order']>;
const waiting = (order: Order, low: Item['low'], leadDays: number | null, today: string) =>
  onItsWay({ order, low, leadDays, kind: null }, today);
const words = (...args: Parameters<typeof waiting>) => {
  const { headline, detail } = waiting(...args);
  return `${headline} | ${detail}`;
};

test('it says when it should arrive, counting from the day it was ordered', () => {
  expect(words(order, low(14), 3, '2026-03-02')).toBe(
    'should arrive about Thursday | Ordered today.',
  );
  expect(words(order, low(14), 3, '2026-03-04')).toBe(
    'should arrive tomorrow | Ordered Mon 2 Mar.',
  );
  expect(words(order, null, 3, '2026-03-05')).toBe('should arrive today | Ordered Mon 2 Mar.');
  // Across the end of a month and of daylight saving in Sydney.
  expect(waiting({ ...order, orderedOn: '2026-03-30' }, null, 7, '2026-03-30').expectedOn).toBe(
    '2026-04-06',
  );
});

test('it warns only if it may run out before then', () => {
  expect(words(order, low(3), 3, '2026-03-02')).not.toContain('run out');
  expect(words(order, low(2), 3, '2026-03-02')).toContain('It may run out first, about Wednesday.');
  expect(words(order, low(1), 3, '2026-03-02')).toContain('It may run out first, tomorrow.');
  expect(words(order, low(1), 7, '2026-03-04')).toContain('It has probably run out.');
});

test('once that day has gone it asks, and says nothing it cannot know', () => {
  expect(waiting(order, low(3), 3, '2026-03-05').late).toBe(false);
  expect(waiting(order, low(3), 3, '2026-03-06').late).toBe(true);
  expect(words(order, low(3), 3, '2026-03-06')).toBe(
    'has it arrived? | It was expected yesterday.',
  );
  expect(words(order, low(3), 3, '2026-03-08')).toContain('about Thu 5 Mar');
  expect(words(order, low(14), null, '2026-04-08')).toBe(
    'on its way | Ordered Mon 2 Mar. It has probably run out.',
  );
  expect(waiting(order, null, null, '2026-04-08')).not.toHaveProperty('expectedOn');
});

test('the days offered never go back before it was ordered', () => {
  const labels = (today: string) =>
    arrivalChoices(order, today).map(({ value, label }) => `${value} ${label}`);
  expect(labels('2026-03-02')).toEqual(['0 Today', 'null Not sure']);
  expect(labels('2026-03-03')).toEqual(['0 Today', '1 Yesterday', 'null Not sure']);
  expect(labels('2026-03-20')).toEqual([
    '0 Today',
    '1 Yesterday',
    '2 Wed 18 Mar',
    '3 Tue 17 Mar',
    'null Not sure',
  ]);
  expect(arrivalDay('2026-03-02', '2026-03-03', 5)).toBe('2026-03-02');
  expect(arrivalDay('2026-02-20', '2026-03-01', 1)).toBe('2026-02-28');
  expect(arrivalDay('2026-03-02', '2026-03-03', null)).toBeNull();
});

test('a day given for it beats the Lead time, and is not called a guess', () => {
  const given = { ...order, expectedOn: '2026-03-12' };
  expect(waiting(given, null, 3, '2026-03-06')).toMatchObject({
    expectedOn: '2026-03-12',
    late: false,
    headline: 'should arrive Thursday',
  });
  expect(waiting(given, null, null, '2026-03-13').headline).toBe('has it arrived?');
  const labels = arrivalChoices(given, '2026-03-20').map(({ value, label }) => `${value} ${label}`);
  expect(labels.slice(-2)).toEqual(['8 Thu 12 Mar', 'null Not sure']);
  expect(arrivalChoices(given, '2026-03-13')).toHaveLength(5);
  expect(arrivalChoices(given, '2026-03-03')).toHaveLength(3);
});

test('something booked says so in its own words', () => {
  const low = { id: 'low', noticedOn: '2026-03-02', lastsDays: 1 };
  const say = (expectedOn: string | null, leadDays: number | null, today: string) => {
    const item = { order: { ...order, expectedOn }, low, leadDays, kind: 'service' as const };
    const { headline, detail } = onItsWay(item, today);
    return `${headline} | ${detail}`;
  };
  expect(say(null, null, '2026-03-02')).toBe('booked | Booked today.');
  expect(say('2026-03-05', 14, '2026-03-02')).toBe('booked for Thursday | Booked today.');
  expect(say(null, 14, '2026-03-02')).toBe('should be done about Mon 16 Mar | Booked today.');
  expect(say('2026-03-05', 14, '2026-03-08')).toBe(
    'has it been done? | It was booked for Thu 5 Mar.',
  );
});
