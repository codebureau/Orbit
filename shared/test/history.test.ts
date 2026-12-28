import { expect, test } from 'vitest';
import { type Happened, historyWords, type Subject } from '../src/history.ts';

const today = '2026-03-20';
const of: Subject = { id: 'i', name: 'Tea', kind: 'buy', unit: 'box', removed: false };
const service: Subject = { ...of, name: 'Window clean', kind: 'service', unit: null };
type Order = Extract<Happened, { kind: 'order' }>;
const order = (changes: Partial<Order> = {}): Order => ({
  id: 'o',
  of,
  kind: 'order',
  day: '2026-03-10',
  by: 'Alex',
  orderedOn: '2026-03-10',
  arrived: true,
  arrivedOn: '2026-03-11',
  arrivedBy: 'Alex',
  fixedBy: null,
  got: false,
  ...changes,
});
const words = (one: Happened) => Object.values(historyWords(one, today));

test('an order reads as one thing, in words that suit the Item', () => {
  expect(words(order())).toEqual(['Arrived', 'Ordered Tue 10 Mar by Alex, a day before.']);
  expect(words(order({ arrivedOn: '2026-03-10' }))[1]).toContain('the same day');
  expect(words(order({ of: service, arrivedOn: '2026-03-19' }))).toEqual([
    'Done',
    'Booked Tue 10 Mar by Alex, 9 days before.',
  ]);
  expect(words(order({ of: service, arrived: false, arrivedOn: null }))).toEqual([
    'Booked',
    'By Alex.',
  ]);
  expect(words(order({ of: service, arrivedOn: null, arrivedBy: 'Sam' }))).toEqual([
    'Done, on a day nobody was sure of',
    'Booked Tue 10 Mar by Alex. Said by Sam.',
  ]);
  expect(words(order({ of: service, got: true }))[0]).toBe('Done');
});

test('what was left is said the way it was said', () => {
  const said = { id: 's', day: today, by: 'Alex' };
  expect(words({ ...said, of, kind: 'count', halves: 5 })).toEqual([
    'About 2½ boxes left',
    'Said by Alex.',
  ]);
  expect(words({ ...said, of, kind: 'count', halves: 0 })[0]).toBe('None left');
  expect(words({ ...said, of: service, kind: 'left', until: '2026-05-01' })[0]).toBe(
    'Said to be due about Fri 1 May',
  );
});
