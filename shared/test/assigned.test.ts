import { expect, test } from 'vitest';
import type { Everything, Item } from '../src/api.ts';
import { assignedTo, justOnce, sayTurn, someoneElse, turnOf } from '../src/assigned.ts';
import { lateReminders, untimely } from '../src/reminders.ts';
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
  // The Routine's counts, so they never disagree.
  const differ = all([tablets], [treatment({ assigned: 'a' })]);
  expect(assignedTo(tablets, differ)?.name).toBe('Alex');
});

test('just this once says who until then, even that it is for anyone', () => {
  const tea = item('tea', { assigned: 's', assignedOnce: 'a' });
  expect(assignedTo(tea, all([tea]))?.name).toBe('Alex');
  const anyone = item('tea', { assigned: 's', assignedOnce: '' });
  expect(assignedTo(anyone, all([anyone]))).toBeUndefined();
  expect(justOnce(anyone)).toBe('');
});

const bins = (more: Partial<Routine> = {}): Routine => ({
  ...newRoutine('bins', 'Bins'),
  parts: [{ id: 'p', name: null, every: 1, unit: 'week', startsOn: '2026-03-05', until: null }],
  remind: { daysBefore: 1, at: '19:00' },
  cutOff: '10:00',
  ...more,
});

test('a Routine just this once is only for that time, wherever it is moved', () => {
  const one = bins({ assigned: 's', turns: [{ on: '2026-03-12', assigned: 'a' }] });
  const on = (day: string, routine = one) => assignedTo(routine, all([], [routine]), day)?.name;
  expect([on('2026-03-05'), on('2026-03-12'), on('2026-03-19')]).toEqual(['Sam', 'Alex', 'Sam']);
  const moved = { ...one, once: [{ on: '2026-03-12', to: '2026-03-13', parts: null }] };
  expect(on('2026-03-13', moved)).toBe('Alex');
  // Moved to a day that has its own, the two are done together, by whoever was asked to.
  const together = { ...one, once: [{ on: '2026-03-12', to: '2026-03-19', parts: null }] };
  expect(on('2026-03-19', together)).toBe('Alex');
  expect(turnOf(together, '2026-03-19')).toBe('2026-03-12');
  expect(on('2026-03-26', together)).toBe('Sam');
  const own = { ...together, turns: [...(one.turns ?? []), { on: '2026-03-19', assigned: '' }] };
  expect(on('2026-03-19', own)).toBeUndefined();
  // As usual is said of both, or the other's would show.
  expect(sayTurn(own, '2026-03-19', null)).toEqual({
    said: [
      { on: '2026-03-19', value: null },
      { on: '2026-03-12', value: null },
    ],
    back: [
      { on: '2026-03-19', value: '' },
      { on: '2026-03-12', value: 'a' },
    ],
  });
  expect(sayTurn(bins(), '2026-03-12', 's')).toEqual({
    said: [{ on: '2026-03-12', value: 's' }],
    back: [{ on: '2026-03-12', value: null }],
  });
});

test('everyone can only be told after its first reminder and before its Cut-off', () => {
  const tell = (daysBefore: number, at: string, routine = bins()) =>
    untimely(routine, { daysBefore, at });
  expect(tell(1, '19:00')).toBe('early');
  expect(tell(1, '19:01')).toBeUndefined();
  expect(tell(0, '09:59')).toBeUndefined();
  expect(tell(0, '10:00')).toBe('late');
  // In the 8am summary, unless someone says otherwise.
  expect(tell(0, '08:00', bins({ remind: null, cutOff: 'never' }))).toBe('early');
  expect(tell(0, '23:00', bins({ remind: null, cutOff: 'never' }))).toBeUndefined();
});

test('that time follows the clocks when they change', () => {
  // Sydney goes back an hour at 3am on 5 April 2026.
  const sunday = bins({
    parts: [{ id: 'p', name: null, every: 1, unit: 'week', startsOn: '2026-04-05', until: null }],
    tellAll: { daysBefore: 0, at: '07:00' },
  });
  const due = (now: string) =>
    lateReminders(sunday, 'Australia/Sydney', new Date(now)).map((one) => one.due.toISOString());
  expect(due('2026-04-04T20:59:00Z')).toEqual([]);
  expect(due('2026-04-04T21:00:00Z')).toEqual(['2026-04-04T21:00:00.000Z']);
});

test('everyone isn’t told before its reminder when the clocks go forward', () => {
  // Sydney skips from 2am to 3am on 4 October 2026, so 2:30 comes at 3:30, after 3:10.
  const routine = bins({
    parts: [{ id: 'p', name: null, every: 1, unit: 'week', startsOn: '2026-09-27', until: null }],
    remind: { daysBefore: 0, at: '02:30' },
    tellAll: { daysBefore: 0, at: '03:10' },
  });
  const days = (now: string) =>
    lateReminders(routine, 'Australia/Sydney', new Date(now)).map(({ on }) => on);
  expect(days('2026-09-26T17:10:00Z')).toEqual(['2026-09-27']);
  expect(days('2026-10-03T16:40:00Z')).toEqual([]);
});
