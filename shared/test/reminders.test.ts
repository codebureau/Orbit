import { expect, test } from 'vitest';
import type { Item } from '../src/api.ts';
import { askArrived } from '../src/onItsWay.ts';
import { dueNow, nudge, summary } from '../src/reminders.ts';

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
