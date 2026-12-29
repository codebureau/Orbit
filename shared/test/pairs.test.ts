import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import { likelyFor, usedBy } from '../src/pairs.ts';
import type { Routine } from '../src/routines.ts';

const item: Item = {
  id: 'tablets',
  name: 'Cat treatment',
  leadDays: 3,
  usualDays: 7,
  kind: 'buy',
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
};
const part = {
  id: 'part',
  name: null,
  every: 1,
  unit: 'month' as const,
  startsOn: '2026-03-20',
  until: null,
};
const routine: Routine = {
  id: 'giving',
  name: 'cat treatment ',
  parts: [part],
  remind: null,
  cutOff: null,
  done: [],
};
const portion = { id: 'one', name: null, itemId: 'tablets', halves: 2, from: '2026-03-01' };

test('two of the same name are offered to each other, while neither is spoken for', () => {
  expect(likelyFor(item, [routine])).toBe(routine);
  expect(likelyFor({ ...item, kind: null }, [routine])).toBe(routine);
  const not: [Partial<Item>, Partial<Routine>][] = [
    [{ regular: 'no' }, {}],
    [{ kind: 'service' }, {}],
    [{ name: 'Cat tablets' }, {}],
    [{}, { parts: [] }],
    [{}, { parts: [{ ...part, until: '2026-03-01' }] }],
    [{}, { portions: [{ ...portion, until: null }] }],
  ];
  for (const [mine, its] of not) {
    expect(likelyFor({ ...item, ...mine }, [{ ...routine, ...its }])).toBeUndefined();
  }
  // Another Routine already uses it.
  const other = { ...routine, id: 'other', name: 'Other', portions: [{ ...portion, until: null }] };
  expect(likelyFor(item, [routine, other])).toBeUndefined();
  // It uses something else, unless that has since been removed.
  const uses = { ...routine, portions: [{ ...portion, itemId: 'old', until: null }] };
  expect(likelyFor(item, [uses], [item, { id: 'old' }])).toBeUndefined();
  expect(likelyFor(item, [uses], [item])).toBe(uses);
  // It once did, and no longer does.
  const was = { ...routine, portions: [{ ...portion, until: '2026-03-02' }] };
  expect(usedBy('tablets', [was])).toEqual([]);
  expect(likelyFor(item, [was])).toBe(was);
});

test('only no is kept as an answer', () => {
  expect(checkAnswer('regular', 'no')).toBe('no');
  expect(checkAnswer('regular', null)).toBeNull();
  for (const value of ['yes', '', 1, true]) expect(checkAnswer('regular', value)).toBeUndefined();
});
