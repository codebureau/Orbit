import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import { dueDay, nextDue, whichDone } from '../src/nextDue.ts';
import { afterGetting, attention, plan, runsOutOn, standing, supplyFrom } from '../src/supply.ts';

/** Renewed every three months, next on Monday 2 March. */
const card: Item = {
  id: 'card',
  name: 'Library card',
  leadDays: null,
  usualDays: 7,
  kind: 'service',
  nextFrom: 'due',
  orderLasts: 90,
  pack: null,
  packs: null,
  supply: { on: '2026-02-10', left: 20, orders: 0 },
  low: null,
  order: null,
};
const done = (item: Item, on: string): Item => ({
  ...item,
  supply: afterGetting(item, on),
  low: null,
});

test('done early, late or on the day, the next keeps the same day', () => {
  for (const on of ['2026-02-12', '2026-03-02', '2026-03-09', '2026-06-01']) {
    expect(runsOutOn(done(card, on)), on).toBe('2026-06-02');
  }
  // One counted from when it was done, or that nobody has been asked about, still is.
  for (const nextFrom of ['done', undefined, null] as const) {
    expect(runsOutOn(done({ ...card, nextFrom }, '2026-03-09'))).toBe('2026-06-07');
  }
});

test('one missed altogether is left behind, so the next is never already past', () => {
  expect(runsOutOn(done(card, '2026-06-02'))).toBe('2026-09-02');
  expect(runsOutOn(done(card, '2027-01-20'))).toBe('2027-03-02');
});

test('said to be done twice, nothing is skipped', () => {
  const once = done(card, '2026-02-25');
  const twice = done(once, '2026-02-28');
  expect(runsOutOn(twice)).toBe('2026-06-02');
  expect(runsOutOn(done(twice, '2026-03-01'))).toBe('2026-06-02');
  // Early for the next, but after the last, it is the next that was done.
  expect(runsOutOn(done(once, '2026-05-20'))).toBe('2026-09-02');
});

test('months are those of the calendar, and it goes back to the 31st after a short one', () => {
  const ends = ['2026-01-31'];
  let item: Item = { ...card, orderLasts: 30, supply: { on: '2026-01-31', left: 0, orders: 0 } };
  for (let month = 0; month < 5; month += 1) {
    item = done(item, runsOutOn(item) ?? '');
    ends.push(runsOutOn(item) ?? '');
  }
  expect(ends).toEqual([
    '2026-01-31',
    '2026-02-28',
    '2026-03-31',
    '2026-04-30',
    '2026-05-31',
    '2026-06-30',
  ]);
  expect(nextDue(dueDay('2028-02-29'), 365, '2028-02-29').on).toBe('2029-02-28');
  expect(nextDue(nextDue(dueDay('2028-02-29'), 365, '2028-03-01'), 365, '2031-03-01').on).toBe(
    '2032-02-29',
  );
  expect(nextDue(dueDay('2026-08-31'), 180, '2026-08-31').on).toBe('2027-02-28');
  // Weeks are weeks, across clock changes too.
  expect(nextDue(dueDay('2026-03-30'), 84, '2026-03-30').on).toBe('2026-06-22');
  expect(nextDue(dueDay('2026-03-02'), 364, '2026-03-02').on).toBe('2027-03-01');
  expect(whichDone({ on: '2026-02-28', day: 31 }, 30, '2026-01-30')).toEqual({
    on: '2026-01-31',
    day: 31,
  });
});

test('changing how often, or what it is counted from, counts again from the same one', () => {
  const late = done(card, '2026-03-09');
  expect(runsOutOn({ ...late, orderLasts: 180 })).toBe('2026-09-02');
  expect(runsOutOn({ ...late, orderLasts: null })).toBeNull();
  expect(runsOutOn({ ...late, nextFrom: 'done' })).toBe('2026-06-07');
});

test('a day an email gave is the one that was due, but how soon someone thought it was isn’t', () => {
  const low = { id: 'low', noticedOn: '2026-02-12', lastsDays: 7 };
  expect(runsOutOn(done({ ...card, low }, '2026-02-14'))).toBe('2026-06-02');
  const given = { ...low, lastsDays: 20, neededOn: '2026-03-04' };
  expect(runsOutOn(done({ ...card, low: given }, '2026-02-14'))).toBe('2026-06-04');
  // With no day ever given, all there is to count from is when it was done.
  const unsaid = done({ ...card, supply: null, low }, '2026-02-14');
  expect(unsaid.supply).toEqual({ on: '2026-02-14', left: 0, orders: 1 });
  expect(runsOutOn(unsaid)).toBe('2026-05-15');
  expect(standing(unsaid, '2026-02-14')).toBe('due about Fri 15 May');
  expect(runsOutOn(done(unsaid, '2026-05-20'))).toBe('2026-08-15');
});

test('what was recorded says the same as each tap did', () => {
  const low = { kind: 'left', day: '2026-02-12', at: 'b', days: 7, dealtWith: 'c' } as const;
  const said = { kind: 'left', day: '2026-02-10', at: 'a', days: 20 } as const;
  const got = { kind: 'got', day: '2026-02-14', at: 'c' } as const;
  const known = () => card;
  expect(supplyFrom([said, low, got], known)).toEqual(afterGetting(card, '2026-02-14'));
  expect(supplyFrom([said, { ...low, days: 20, neededOn: '2026-03-04' }, got], known)?.due).toEqual(
    { on: '2026-03-04', day: 4 },
  );
  // It wasn't got after all.
  expect(supplyFrom([said, low], known)).toEqual(card.supply);
});

test('it is said to be due that day, not about then', () => {
  expect(standing(card, '2026-02-10')).toBe('due Mon 2 Mar');
  expect(plan(card, '2026-02-10')).toBe(
    'It is due Mon 2 Mar. Orbit will bring it up about Tue 24 Feb.',
  );
  expect(attention(card, '2026-02-27')?.headline).toBe('do it by Monday');
  expect(attention(card, '2026-03-03')?.headline).toBe('was due yesterday');
  expect(attention({ ...card, leadDays: 7 }, '2026-02-20')).toMatchObject({
    headline: 'book by Monday',
    detail: 'It needs doing by Mon 2 Mar. Usually booked about a week ahead.',
  });
});

test('only an answer is kept as one', () => {
  expect(checkAnswer('nextFrom', 'due')).toBe('due');
  expect(checkAnswer('nextFrom', 'done')).toBe('done');
  expect(checkAnswer('nextFrom', null)).toBeNull();
  for (const wrong of ['set', '', 1, true]) expect(checkAnswer('nextFrom', wrong)).toBeUndefined();
});
