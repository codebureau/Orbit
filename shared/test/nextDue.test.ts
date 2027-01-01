import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import type { Item } from '../src/api.ts';
import { dueDay, dueOnDay, nextDue } from '../src/nextDue.ts';
import { nudge } from '../src/reminders.ts';
import {
  afterGetting,
  afterSaying,
  attention,
  dueShown,
  plan,
  runsOutOn,
  standing,
  supplyFrom,
} from '../src/supply.ts';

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
const done = (item: Item, on: string, dueOn = dueShown(item)): Item => ({
  ...item,
  supply: afterGetting(item, on, dueOn),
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

test('two People who each say the same one is done skip nothing, however far apart', () => {
  const monthly = { ...card, orderLasts: 30, supply: { on: '2026-03-01', left: 9, orders: 0 } };
  for (const [first, second] of [
    ['2026-03-07', '2026-03-12'],
    ['2026-03-08', '2026-03-20'],
    ['2026-03-12', '2026-03-26'],
    ['2026-03-28', '2026-03-30'],
    ['2026-03-12', '2026-03-12'],
  ] as const) {
    // Whoever was second had not heard, so theirs still showed the same day.
    const twice = done(done(monthly, first), second, '2026-03-10');
    expect(runsOutOn(twice), second).toBe('2026-04-10');
    expect(runsOutOn(done(twice, '2026-04-09'))).toBe('2026-05-10');
  }
});

test('a day given since the last was done stands, when someone who hadn’t heard says it is done', () => {
  const monthly = { ...card, orderLasts: 30, supply: { on: '2026-03-01', left: 9, orders: 0 } };
  const moved = done(monthly, '2026-03-12');
  const supply = afterSaying(32, [], '2026-03-13', moved.supply?.due);
  expect(runsOutOn({ ...moved, supply })).toBe('2026-04-14');
  expect(runsOutOn(done({ ...moved, supply }, '2026-03-15', '2026-03-10'))).toBe('2026-04-14');
  expect(runsOutOn(done({ ...moved, supply }, '2026-04-10'))).toBe('2026-05-14');
  // Brought forward to before the last one, it can still be done.
  const sooner = { ...moved, supply: afterSaying(2, [], '2026-03-05', moved.supply?.due) };
  expect(runsOutOn(sooner)).toBe('2026-03-07');
  expect(runsOutOn(done(sooner, '2026-03-06'))).toBe('2026-04-07');
  const low = { id: 'low', noticedOn: '2026-03-13', lastsDays: 0, neededOn: '2026-03-10' };
  expect(runsOutOn(done({ ...moved, low }, '2026-03-13'))).toBe('2026-04-10');
  // Put off before it was done at all, it is that one that was done.
  const off = { ...monthly, supply: { on: '2026-03-05', left: 15, orders: 0 } };
  expect(runsOutOn(done(off, '2026-03-06', '2026-03-10'))).toBe('2026-04-20');
});

test('Done always moves on from the one that was showing, however early', () => {
  const weekly = { ...card, orderLasts: 7, supply: { on: '2026-03-02', left: 5, orders: 0 } };
  const first = done(weekly, '2026-03-02');
  expect(runsOutOn(first)).toBe('2026-03-14');
  expect(runsOutOn(done(first, '2026-03-02'))).toBe('2026-03-21');
  expect(runsOutOn(done({ ...card, orderLasts: 365 }, '2025-06-01'))).toBe('2027-03-02');
  // A phone that doesn't say which means the next.
  expect(runsOutOn({ ...card, supply: afterGetting(card, '2026-02-20') })).toBe('2026-06-02');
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
  // Said by a phone as only a day, it still belongs to the 31st.
  expect(dueOnDay('2026-02-28', { on: '2026-01-31', day: 31 })).toEqual({
    on: '2026-02-28',
    day: 31,
  });
  expect(dueOnDay('2026-02-28')).toEqual({ on: '2026-02-28', day: 28 });
  expect(dueOnDay('2026-03-28', { on: '2026-01-31', day: 31 }).day).toBe(28);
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
  expect(runsOutOn(unsaid)).toBe('2026-05-14');
  expect(standing(unsaid, '2026-02-14')).toBe('due about Thu 14 May');
  expect(runsOutOn(done(unsaid, '2026-05-20'))).toBe('2026-08-14');
});

test('what was recorded says the same as each tap did', () => {
  const low = { kind: 'left', day: '2026-02-12', at: 'b', days: 7, dealtWith: 'c' } as const;
  const said = { kind: 'left', day: '2026-02-10', at: 'a', days: 20 } as const;
  const got = { kind: 'got', day: '2026-02-14', at: 'c', dueOn: '2026-03-02' } as const;
  const known = () => card;
  expect(supplyFrom([said, low, got], known)).toEqual(afterGetting(card, '2026-02-14'));
  const given = { ...low, days: 20, neededOn: '2026-03-04' };
  expect(supplyFrom([said, given, { ...got, dueOn: '2026-03-04' }], known)?.due).toEqual({
    on: '2026-03-04',
    day: 4,
  });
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

test('a day given a whole time away is the one that was done', () => {
  const low = { id: 'low', noticedOn: '2026-02-01', lastsDays: 120, neededOn: '2026-06-01' };
  const phone = afterGetting({ ...card, supply: null, low }, '2026-02-03');
  expect(runsOutOn({ ...card, supply: phone })).toBe('2026-09-01');
  const events = [
    { kind: 'left', day: '2026-02-01', at: 'a', days: 120, dealtWith: 'b', neededOn: '2026-06-01' },
    { kind: 'got', day: '2026-02-03', at: 'b', dueOn: '2026-06-01' },
  ] as const;
  expect(supplyFrom([...events], () => card)).toEqual(phone);
});

test('noticing it leaves the day it is due as it was, so its last day is still that one', () => {
  const low = { id: 'low', noticedOn: '2026-02-12', lastsDays: 7 };
  const noticed = { ...card, low };
  expect(attention(noticed, '2026-02-12')).toMatchObject({ neededBy: '2026-03-02', soon: false });
  expect(nudge(noticed, '2026-02-19')).toBeUndefined();
  expect(nudge(noticed, '2026-03-02')?.body).toBe('Do it today.');
  // Nor is it forgotten if how often is no longer known.
  const unsaid = { ...done(card, '2026-02-01'), low, orderLasts: null };
  expect(attention(unsaid, '2026-02-12')?.neededBy).toBe('2026-02-19');
  // With no day to go by, how soon someone thought is all there is.
  expect(attention({ ...noticed, supply: null }, '2026-02-12')?.neededBy).toBe('2026-02-19');
});

test('only an answer is kept as one', () => {
  expect(checkAnswer('nextFrom', 'due')).toBe('due');
  expect(checkAnswer('nextFrom', 'done')).toBe('done');
  expect(checkAnswer('nextFrom', null)).toBeNull();
  for (const wrong of ['set', '', 1, true]) expect(checkAnswer('nextFrom', wrong)).toBeUndefined();
});
