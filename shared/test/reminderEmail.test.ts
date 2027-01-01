import { expect, test } from 'vitest';
import { readReminderEmail } from '../src/reminderEmail.ts';

const services = [
  { id: 'rego', name: 'Car rego' },
  { id: 'insurance', name: 'Home insurance' },
  {
    id: 'window',
    name: 'Window clean',
    past: [
      { id: 'a', orderedOn: '2026-01-01', arrivedOn: '2026-01-01', supplier: 'Example Panes' },
    ],
  },
];
const read = (text: string, { today = '2026-03-02', zone = 'Australia/Sydney' } = {}) =>
  readReminderEmail(text, {
    services,
    suppliers: ['Example Panes', 'Example Roads'],
    today,
    timeZone: zone,
  });

test('a renewal says what is due, when, what it costs and who it is with', () => {
  expect(
    read(`
      From: Example Roads <no-reply@example.com>
      Hi Alex,
      Your car rego is due for renewal.
      Rego number: ABC123
      Due date: 14 March 2026
      Amount due: $220.50
      Period: 15 March 2026 to 14 June 2026
      Pay online, or by phone.`),
  ).toEqual({ dueOn: '2026-03-14', price: 22050, supplier: 'Example Roads', found: ['rego'] });
});

test.each([
  ['Your registration expires on 14 March 2026.'],
  ['Your policy will automatically renew on 14 March.'],
  ['It renews 14/03/2026'],
  ['Renewal date\n14 March 2026'],
  ['Please renew by Saturday 14 March.'],
  ['Payment is due on 14 March 2026'],
  ['Payment due date: 2026-03-14'],
  ['Please pay $30.00 by 14 March'],
  ['Payable by 14 March'],
  ['Expires at midnight on 14 March 2026'],
  ['Expires at 11:59pm on 14 March 2026'],
  ['Pay your renewal before 14 March'],
  ['Due date: 14 March 2026\nYour policy expires on 14 March 2026'],
])('the day it is due: %s', (text) => {
  expect(read(text)?.dueOn).toBe('2026-03-14');
});

test.each([
  ['a day gone by', 'Payment was due on 14 March 2026'],
  ['one before today', 'Due date: 1 March 2026'],
  ['two that disagree', 'Due date: 14 March 2026\nRenewal date: 20 March 2026'],
  ['a weekday alone', 'Payment is due on Friday'],
  ['what was paid', 'Thank you. You paid $30.00 on 14 March 2026'],
  ['an offer', 'This offer expires on 14 March 2026'],
  ['a discount', 'Your discount code expires on 14 March'],
  ['a card', 'The card ending 1234 expires 14 March 2026'],
  ['too far ahead', 'Your policy expires on 14 March 2027'],
  ['only a period', 'Cover from 14 March 2026'],
  ['something cancelled', 'Your subscription has been cancelled.\nIt expires on 14 March 2026'],
  ['an order', 'Your order is due on 14 March 2026'],
  ['a delivery', 'Estimated delivery: 14 March 2026\nPayment due 14 March 2026'],
  ['a booking', 'Your booking is confirmed. Balance due 14 March 2026'],
])('nothing is said to be due from %s', (_, text) => {
  expect(read(text)).toBeUndefined();
});

test.each([
  ['Amount due: $220.50', 22050],
  ['Amount due by 14 March 2026: $220.50', 22050],
  ['Your annual premium: $812.40', 81240],
  ['Annual premium $812.40\nMonthly premium $70.10', 81240],
  ['Renewal price is $99', 9900],
  ['Please pay $45.20 by 14 March 2026', 4520],
  ['A payment of $19.99 is due on 14 March 2026', 1999],
  ['Pay by 14 March 2026 to avoid a $40 late fee', undefined],
  ['Premium $812.40\nPremium $790.00', undefined],
  ["Last year's premium: $700.00", undefined],
  ['Save $50.00 if you pay by 14 March 2026', undefined],
])('what it costs: %s', (text, price) => {
  expect(read(`Due date: 14 March 2026\n${text}`)?.price).toBe(price);
});

test('one it doesn’t name is found by who it is with, if that is the only one', () => {
  const email = 'Your next visit from Example Panes is due 14 March 2026';
  expect(read(email)).toMatchObject({ supplier: 'Example Panes', found: ['window'] });
  expect(read('Your policy is due 14 March 2026')?.found).toEqual([]);
});

test('a day written in numbers is read as it is there, and not trusted far ahead', () => {
  expect(read('Due date: 3/4/2026')?.dueOn).toBe('2026-04-03');
  expect(read('Due date: 3/4/2026', { zone: 'America/New_York' })?.dueOn).toBe('2026-03-04');
  expect(read('Due date: 3/6/2026')).toBeUndefined();
});

test('the year is the nearest, across the end of one', () => {
  expect(read('Due 5 January', { today: '2026-12-20' })?.dueOn).toBe('2027-01-05');
});

test('only the newest email in a conversation that says so is read', () => {
  const text = 'Due date: 14 March 2026\nOn 1 Feb Example Roads wrote:\n> Due date: 10 March 2026';
  expect(read(text)?.dueOn).toBe('2026-03-14');
});

test('very long text is read quickly', () => {
  const started = performance.now();
  read(`${'pay your due renew expires $1.00 by '.repeat(3000)} 14 March`);
  expect(performance.now() - started).toBeLessThan(1500);
});
