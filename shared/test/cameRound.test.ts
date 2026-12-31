import { expect, test } from 'vitest';
import { type CameRound, oldestOf, regularity } from '../src/cameRound.ts';
import { addDays } from '../src/dates.ts';
import { type Span, spent } from '../src/lookingBack.ts';

const today = '2027-01-01';
/** A week apart, the latest first: 'y' was done, and 'n' nobody said. */
const routine = (days: string, apart = 7, name = 'Bins'): CameRound => ({
  of: { id: name, name },
  days: [...days].map((one, n) => ({ day: addDays(today, -1 - apart * n), done: one === 'y' })),
});
const look = (all: CameRound[], span: Span = 12) =>
  regularity(all, { span, today, oldest: oldestOf(all) });
const says = (days: string) => look([routine(days)])[0]?.words;

test('what is Not confirmed is said to be that, never missed', () => {
  expect(says('y')).toBe('Done once.');
  expect(says('yy')).toBe('Done both times.');
  expect(says('yyyyy')).toBe('Done all 5 times.');
  expect(says('n')).toBe('Not confirmed, the one time.');
  expect(says('nn')).toBe('Not confirmed, both times.');
  expect(says('nnn')).toBe('Not confirmed, all 3 times.');
  expect(says('ny')).toBe('Done once, 1 not confirmed.');
  expect(says('nyyn')).toBe('Done twice, 2 not confirmed.');
});

test('a change is only said once there is enough of one', () => {
  expect(says('yyyynnyy')).toBe('Done 6 times, 2 not confirmed. More often confirmed lately.');
  expect(says('nnyyyyyy')).toBe('Done 6 times, 2 not confirmed. Less often confirmed lately.');
  expect(says('yyyynyyy')).toBe('Done 7 times, 1 not confirmed.');
  // Too few to be sure.
  expect(says('yyynnn')).toBe('Done 3 times, 3 not confirmed.');
});

test('only the months looked at count, by name, and one with nothing in them isn’t there', () => {
  const all = [
    routine('y'.repeat(20), 14, 'Tray'),
    routine('yn', 100),
    { ...routine(''), of: { id: 'x', name: 'New' } },
  ];
  expect(look(all, 3).map(({ name, words }) => [name, words])).toEqual([
    ['Bins', 'Done once.'],
    ['Tray', 'Done all 5 times.'],
  ]);
  expect(look(all, null).map(({ words }) => words)).toEqual([
    'Done once, 1 not confirmed.',
    'Done all 20 times.',
  ]);
  expect(look([routine('')], null)).toEqual([]);
});

test('each time is a mark, or each month where those would touch', () => {
  const [few] = look([routine('yn', 14)]);
  expect(few?.marks.map(({ high }) => high)).toEqual([null, 1]);
  // Weekly fits in three months, but not in a year.
  expect(look([routine('y'.repeat(9))], 3)[0]?.marks).toHaveLength(9);
  expect(look([routine('y'.repeat(9))])[0]?.marks).toHaveLength(2);
  const [many] = look([routine('n'.repeat(31) + 'yn'.repeat(15), 1)], 3);
  // None of December, and half of what there is of November.
  expect(many?.marks).toHaveLength(3 - 1);
  expect(many?.marks.map(({ high }) => high)).toEqual([0.5, null]);
  for (const { at } of many?.marks ?? []) expect(at >= 0 && at <= 1).toBe(true);
});

test('the same place is the same time for things and Routines, however long each has been there', () => {
  const day = '2026-10-15';
  const of = { id: 'Tea', name: 'Tea', service: false, topic: null };
  const tea = [{ id: '1', of, day, price: null, supplier: null }];
  const bins = [
    { ...routine(''), days: [day, '2026-06-20'].map((one) => ({ day: one, done: true })) },
  ];
  const oldest = oldestOf(bins);
  const things = spent(tea, { by: 'thing', span: null, today, topicFor: () => undefined, oldest });
  const [routines] = regularity(bins, { span: null, today, oldest });
  expect(things.ticks).toEqual(routines?.ticks);
  expect(things.ticks[0]?.label).toBe('Jun');
  expect(things.groups[0]?.marks[0]?.at).toBe(routines?.marks.at(-1)?.at);
  // Nothing was bought before then.
  expect(things.since).toBe('October 2026');
});
