import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { addDays, daysFrom, instantOf } from '../src/dates.ts';
import { askArrived } from '../src/onItsWay.ts';
import { dueNow, nudge, ownReminders, routinesInSummary, summary } from '../src/reminders.ts';
import type { Routine } from '../src/routines.ts';

const kinds = (zone: string, at: string) => dueNow(zone, new Date(at)).map(({ kind }) => kind);

test('the summary is due from 8am and the nudge from 6pm, each for four hours', () => {
  const sydney = (time: string) => kinds('Australia/Sydney', `2026-03-02T${time}:00+11:00`);
  expect(sydney('07:59')).toEqual([]);
  expect(sydney('08:00')).toEqual(['summary']);
  expect(sydney('11:59')).toEqual(['summary']);
  expect(sydney('12:00')).toEqual([]);
  expect(sydney('17:59')).toEqual([]);
  expect(sydney('18:00')).toEqual(['nudge']);
  expect(sydney('21:59')).toEqual(['nudge']);
  expect(sydney('22:00')).toEqual([]);
  expect(sydney('00:00')).toEqual([]);
  expect(dueNow('Australia/Sydney', new Date('2026-03-02T09:30:00+11:00'))).toEqual([
    { kind: 'summary', minutesLeft: 150 },
  ]);
});

test('it stays at 8am on the clock when daylight saving starts and ends', () => {
  // Sydney moves from +11 to +10 on 5 April 2026, and back on 4 October.
  expect(kinds('Australia/Sydney', '2026-04-04T08:00:00+11:00')).toEqual(['summary']);
  expect(kinds('Australia/Sydney', '2026-04-05T07:59:00+10:00')).toEqual([]);
  expect(kinds('Australia/Sydney', '2026-04-05T08:00:00+10:00')).toEqual(['summary']);
  expect(kinds('Australia/Sydney', '2026-10-04T07:59:00+11:00')).toEqual([]);
  expect(kinds('Australia/Sydney', '2026-10-04T08:00:00+11:00')).toEqual(['summary']);
});

const today = '2026-03-02'; // Monday
const item = (name: string, lastsDays: number | null, leadDays: number | null = 3): Item => ({
  id: name,
  name,
  leadDays,
  usualDays: 7,
  kind: null,
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: lastsDays === null ? null : { id: `low ${name}`, noticedOn: today, lastsDays },
  order: null,
});

test('the summary says one thing in full, or lists several with the soonest first', () => {
  expect(summary([item('Tea', null)], today)).toBeUndefined();
  expect(summary([item('Cat litter', 7), item('Tea', null)], today)).toEqual({
    title: 'Cat litter: order by Friday',
    body: 'Runs out about Mon 9 Mar. Usually takes about 3 days to arrive.',
    canOrder: { itemId: 'Cat litter', label: 'Ordered' },
  });
  expect(summary([item('Cat litter', 7), item('Tea', 3), item('Soap', 5, null)], today)).toEqual({
    title: '3 things need you',
    body: 'Tea: order today\nCat litter: order by Friday\nSoap: runs out about Saturday',
  });
});

test('a list says which of it is only estimated', () => {
  const estimated = {
    ...item('Bin bags', null),
    orderLasts: 60,
    supply: { on: today, left: 8, orders: 0 },
  };
  expect(summary([estimated, item('Tea', 3)], today)?.body).toBe(
    'Tea: order today\nBin bags: order by Saturday (estimate)',
  );
});

test('a long summary is cut short, so it always fits in one message', () => {
  const many = Array.from({ length: 50 }, (_, i) => item(`${'🐈'.repeat(58)}${10 + i}`, 3));
  const said = summary(many, today);
  expect(said?.title).toBe('50 things need you');
  expect(said?.body.split('\n')).toHaveLength(6);
  expect(said?.body).toMatch(/And 45 more$/);
  expect(new TextEncoder().encode(JSON.stringify(said)).length).toBeLessThan(3000);
  expect(summary(many.slice(0, 5), today)?.body).not.toMatch(/more/);
});

test('one asked for again mentions what has just become overdue, but not what can now wait', () => {
  const tea = item('Tea', 7);
  expect(nudge(tea, '2026-03-05', true)).toBeUndefined();
  expect(nudge(tea, '2026-03-06', true)?.title).toBe('Last day for Tea');
  expect(nudge(tea, '2026-03-07', true)?.title).toBe('Tea: too late to arrive in time');
  expect(summary([tea], '2026-03-07', true)?.title).toBe('Tea: too late to arrive in time');
  expect(summary([tea], '2026-03-08', true)).toBeUndefined();
});

test('the summary leaves out what is over a week away and what is overdue', () => {
  const far = item('Tea', 14);
  expect(summary([far], today)).toBeUndefined();
  expect(summary([far], '2026-03-13')).toBeDefined();
  expect(summary([far], '2026-03-14')).toBeUndefined();
});

test('the nudge is only for the Act by date itself', () => {
  const tea = item('Tea', 7);
  expect(nudge(tea, '2026-03-05')).toBeUndefined();
  expect(nudge(tea, '2026-03-06')).toEqual({
    title: 'Last day for Tea',
    body: 'Order today. Runs out about Monday. Usually takes about 3 days to arrive.',
    canOrder: { itemId: 'Tea', label: 'Ordered' },
  });
  expect(nudge(tea, '2026-03-07')).toBeUndefined();
  expect(nudge(item('Tea', null), today)).toBeUndefined();
  // Without a Lead time there is no Act by date.
  expect(nudge(item('Tea', 0, null), today)).toBeUndefined();
  expect(nudge(item('Milk', 0, 0), today)?.body).toMatch(/^Buy today\./);
  expect(nudge(item('Milk', 0, 0), today)).not.toHaveProperty('canOrder');
});

const onOrder = (name: string, lastsDays: number, leadDays: number | null = 3): Item => ({
  ...item(name, lastsDays, leadDays),
  order: { id: `order ${name}`, orderedOn: today, expectedOn: null },
});

test('something On its way is not mentioned, even on its last day', () => {
  for (const day of ['2026-03-02', '2026-03-05', '2026-03-06']) {
    expect(summary([onOrder('Tea', 3)], day)).toBeUndefined();
    expect(nudge(onOrder('Tea', 3), day)).toBeUndefined();
    expect(nudge(onOrder('Tea', 3), day, true)).toBeUndefined();
  }
});

test('it asks whether something late has arrived only in the summary meant to', () => {
  const tea = onOrder('Tea', 3);
  const asking = new Set(['order Tea']);
  expect(askArrived(tea, '2026-03-06')).toBe(false);
  expect(askArrived(tea, '2026-03-07')).toBe(true);
  expect(askArrived(tea, '2026-03-20')).toBe(true);
  // Without a Lead time nothing was expected.
  expect(askArrived(onOrder('Tea', 3, null), '2026-03-20')).toBe(false);
  expect(askArrived(item('Tea', 3), '2026-03-20')).toBe(false);
  expect(summary([tea], '2026-03-07')).toBeUndefined();
  expect(summary([tea], '2026-03-07', false, asking)).toEqual({
    title: 'Tea: has it arrived?',
    body: 'It was expected about Thu 5 Mar.',
  });
  // Someone has since said it takes longer.
  expect(summary([{ ...tea, leadDays: 14 }], '2026-03-07', false, asking)).toBeUndefined();
});

const bins: Routine = {
  id: 'bins',
  name: 'Bins',
  parts: [
    { id: 'w', name: 'general waste', every: 1, unit: 'week', startsOn: '2026-03-05', until: null },
  ],
  remind: null,
  cutOff: '10:00',
  done: [],
};
const thursday = '2026-03-05';

test('a Routine is in the summary among the Items, on the day it was to be brought up', () => {
  const on = (day: string, routine = bins, hour = 8, askedFor = false) =>
    routinesInSummary([routine], { today: day, minutes: hour * 60 }, askedFor);
  expect(on('2026-03-04')).toEqual([]);
  expect(summary([item('Tea', 3)], thursday, false, new Set(), on(thursday))).toMatchObject({
    title: 'Bins: general waste today',
    body: 'Until about 10am.',
    canDo: { routineId: 'bins', on: thursday },
  });
  expect(summary([item('Tea', 7)], thursday, false, new Set(), on(thursday))).toEqual({
    title: '2 things need you',
    body: 'Bins: general waste today\nTea: order by tomorrow',
  });
  expect(on(thursday, { ...bins, remind: { daysBefore: 0, at: '07:00' } })).toEqual([]);
  expect(on(thursday, { ...bins, done: [thursday] })).toEqual([]);
  const before = { ...bins, remind: { daysBefore: 1, at: null } };
  expect(on('2026-03-04', before)).toHaveLength(1);
  expect(on(thursday, before)).toEqual([]);
  // Every day, it is about tomorrow's, though today's may still be waiting.
  const [part] = bins.parts;
  const daily = { ...before, parts: part ? [{ ...part, unit: 'day' as const }] : [] };
  expect(on('2026-03-09', daily).map(({ occurrence }) => occurrence.on)).toEqual(['2026-03-10']);
  // One asked for again the day before still counts, until the Cut-off.
  expect(on(thursday, before, 9, true)).toHaveLength(1);
  expect(on(thursday, before, 10, true)).toEqual([]);
});

test('a time of its own is by the clock on the wall, whatever the clocks do', () => {
  const routine = {
    ...bins,
    parts: bins.parts.map((part) => ({ ...part, startsOn: '2026-10-04' })),
    remind: { daysBefore: 1, at: '19:00' },
  };
  // Sydney's clocks go forward at 2am on Sunday 4 October 2026.
  const [one] = ownReminders(routine, 'Australia/Sydney', new Date('2026-10-03T19:00:00+10:00'));
  expect(one).toEqual({
    on: '2026-10-04',
    due: new Date('2026-10-03T19:00:00+10:00'),
    expires: new Date('2026-10-04T10:00:00+11:00'),
  });
  const without = { ...routine, cutOff: null };
  const late = (time: string) => ownReminders(without, 'Australia/Sydney', new Date(time)).length;
  expect(late('2026-10-03T18:59:00+10:00')).toBe(0);
  expect(late('2026-10-03T22:59:00+10:00')).toBe(1);
  expect(late('2026-10-03T23:00:00+10:00')).toBe(0);
});

test('one due late in the evening can still be sent after midnight', () => {
  const routine = { ...bins, cutOff: 'never', remind: { daysBefore: 0, at: '23:00' } };
  const now = new Date('2026-03-06T01:00:00+11:00');
  expect(ownReminders(routine, 'Australia/Sydney', now)).toMatchObject([{ on: thursday }]);
});

test('the moment a time on the wall comes, west and east, and when it is skipped', () => {
  const at = (zone: string, day: string, hour: number) =>
    instantOf(zone, day, hour * 60).toISOString();
  expect(at('Australia/Sydney', '2026-03-05', 10)).toBe('2026-03-04T23:00:00.000Z');
  expect(at('America/Los_Angeles', '2026-03-05', 19)).toBe('2026-03-06T03:00:00.000Z');
  expect(at('Australia/Sydney', '2026-10-04', 3)).toBe('2026-10-03T16:00:00.000Z');
  // 2:30 never comes that night.
  expect(['2026-10-03T15:30:00.000Z', '2026-10-03T16:30:00.000Z']).toContain(
    at('Australia/Sydney', '2026-10-04', 2.5),
  );
});

/** The days left to act on which each morning's summary mentions it. */
function mornings(one: Item, from: string, askedFor = false): number[] {
  const actBy = '2026-04-17';
  return Array.from({ length: 70 }, (_, i) => addDays(from, i)).flatMap((day) =>
    summary([one], day, askedFor) ? [daysFrom(day, actBy)] : [],
  );
}

test('with plenty of notice it is mentioned at first, every two weeks, then daily in the last week', () => {
  // Needed by 20 April, 3 days to arrive, so Act by is the 17th. Across the end of daylight saving.
  const low = { id: 'low', noticedOn: '2026-02-20', lastsDays: 59, neededOn: '2026-04-20' };
  const needed = { ...item('Cat treatment', null), low };
  const week = [6, 5, 4, 3, 2, 1, 0];
  const days = (soon?: number) => mornings({ ...needed, ...(soon && { soon }) }, '2026-02-15');
  expect(days()).toEqual(week);
  expect(days(3)).toEqual([2, 1, 0]);
  expect(days(14)).toEqual([13, ...week]);
  expect(days(21)).toEqual([20, ...week]);
  expect(days(30)).toEqual([29, 15, ...week]);
  expect(days(60)).toEqual([59, 45, 31, 17, ...week]);
  // The nudge is as it was.
  expect(nudge({ ...needed, soon: 30 }, '2026-04-17')?.title).toBe('Last day for Cat treatment');
});

test('what isn’t mentioned that morning isn’t counted, unless it was asked for again', () => {
  const plenty = { ...item('Bin bags', 30), soon: 30 };
  expect(summary([plenty, item('Tea', 7)], today)?.title).toBe('Tea: order by Friday');
  expect(summary([plenty], today)).toBeUndefined();
  expect(summary([plenty], today, true)?.title).toMatch(/^Bin bags: order by/);
});
