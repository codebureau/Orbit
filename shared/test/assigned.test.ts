import { expect, test } from 'vitest';
import type { Everything, Item } from '../src/api.ts';
import { assignedTo, remindedOf, someoneElse } from '../src/assigned.ts';
import { newRoutine, type Routine } from '../src/routines.ts';

const people = [
  { id: 'a', name: 'Alex' },
  { id: 's', name: 'Sam' },
];
const item = (id: string, more: Partial<Item> = {}): Item => ({
  id,
  name: id,
  leadDays: null,
  usualDays: 7,
  kind: 'buy',
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
  ...more,
});
const treatment = (more: Partial<Routine> = {}): Routine => ({
  ...newRoutine('treatment', 'Cat treatment'),
  portions: [
    { id: 'p', name: null, itemId: 'tablets', halves: 2, from: '2026-03-01', until: null },
  ],
  ...more,
});
const all = (items: Item[], routines: Routine[] = [], more: Partial<Everything> = {}) => ({
  items,
  routines,
  people,
  ...more,
});

test('it is for whoever it is Assigned to, and otherwise for anyone', () => {
  const [tea, soap] = [item('tea', { assigned: 's' }), item('soap', { assigned: null })];
  const both = all([tea, soap]);
  expect(assignedTo(tea, both)?.name).toBe('Sam');
  expect(assignedTo(soap, both)).toBeUndefined();
  expect(someoneElse(tea, both, 'a')?.name).toBe('Sam');
  expect(someoneElse(tea, both, 's')).toBeUndefined();
  expect(remindedOf(both, 'a').items).toEqual([soap]);
  expect(remindedOf(both, 's').items).toEqual([tea, soap]);
});

test('nobody, if they have left or this phone doesn’t know who is here', () => {
  const tea = item('tea', { assigned: 'gone' });
  expect(assignedTo(tea, all([tea]))).toBeUndefined();
  expect(assignedTo(item('tea', { assigned: 's' }), all([], [], { people: undefined }))).toBe(
    undefined,
  );
});

test('a Routine and what only it uses are one person’s, whichever it was said of', () => {
  const tablets = item('tablets', { assigned: 's' });
  const said = all([tablets], [treatment()]);
  expect(assignedTo(treatment(), said)?.name).toBe('Sam');
  expect(remindedOf(said, 'a')).toMatchObject({ items: [], routines: [] });
  // The Routine's counts, so they never disagree.
  const differ = all([tablets], [treatment({ assigned: 'a' })]);
  expect(assignedTo(tablets, differ)?.name).toBe('Alex');
});
