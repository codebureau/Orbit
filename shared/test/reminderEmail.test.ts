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
  ['Your plan is nearly up. It renews 14/03/2026'],
  ['Renewal date\n14 March 2026'],
  ['Please renew by Saturday 14 March.'],
  ['Payment is due on 14 March 2026'],
  ['Payment due date: 2026-03-14'],
  ['Please pay $30.00 by 14 March'],
  ['Payable by 14 March'],
  ['Please pay no later than 14 March 2026'],
  ['Amount due: $182.10 by 14 March 2026'],
  ['Your policy is due to end on 14 March 2026'],
  ['Payment must be received by 14 March 2026'],
  ['Your policy expires at midnight on 14 March 2026'],
  ['Your policy expires at 11:59pm on 14 March 2026'],
  ['Pay your renewal before 14 March'],
  ['Due date: 14 March 2026\nYour policy expires on 14 March 2026'],
  ['REGO RENEWAL NOTICE\nPlate: ABC123\nExpiry date: 14 March 2026'],
  [
    'Hello Alex\nFor 14 Sample Road\nYour usage was lower\nAmount due: $211.90\nDue by: 14 March 2026',
  ],
  ['Your subscription renews automatically on 14 March 2026'],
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
  ['one with a name in it', 'Your Example Teas order is due 14 March 2026.'],
  ['a parcel', 'Your shipment is due 6 March 2026.'],
  ['something booked', 'You’re booked in for 6 March 2026. Balance due 13 March 2026.'],
  ['points', 'Your points expire on 31 March 2026'],
  ['a deal on the line before', '20% off everything.\nExpires 14 March 2026.'],
  ['store credit', 'Your store credit of $15.00 expires 14 March 2026'],
  ['something paid', 'Your invoice due 14 March 2026 has been paid.'],
  ['nothing left to pay', 'Due date: 14 March 2026\nBalance due: $0.00'],
  ['a day that was put off', 'Your payment due 14 March 2026 has been extended to 28 March 2026.'],
  ['a reply above it', 'I paid this last night\nOn 1 March Alex wrote:\n> Due date: 14 March 2026'],
  ['two days in a table', 'Issue date\nDue date\n2 March 2026\n16 March 2026'],
  ['a row of them', 'Issue date | Due date\n2 March 2026 | 16 March 2026'],
  ['a perk in no usual words', 'Coffee on us\nShow this in store.\nExpires 14 March 2026'],
  ['a sign-in', 'This request expires 14 March 2026'],
  ['a visit', 'Your technician is due on 14 March 2026 from 8am.'],
  ['an item', 'Your item is due 14 March 2026'],
  ['a visit to pay for', 'Your plumber is due 14 March 2026. Payment on the day by card.'],
  ['credits', 'You have credits on your class pass. Credits expire 14 March 2026.'],
  ['an upgrade', 'Upgrade your plan for two months on the house.\nExpires 14 March 2026'],
  ['a payment confirmed', 'Payment confirmation\nInvoice 88213, due 14 March 2026'],
  ['a receipt', 'Receipt\nPremium $482.00\nPayment due date 14 March 2026'],
  ['a payment received', 'Payment received $94.00\nDue date: 14 March 2026'],
  [
    'a correction to what was paid',
    'Payments made before 14 March 2026 may not appear on this bill.',
  ],
  [
    'days with headings after them',
    'Payment due\n2 March 2026 Statement date\n20 March 2026 Last day',
  ],
  ['a booking', 'Your booking is confirmed. Balance due 14 March 2026'],
])('nothing is said to be due from %s', (_, text) => {
  expect(read(text)).toBeUndefined();
});

test.each([
  ['Amount due: $220.50', 22050],
  ['Amount due by 14 March 2026: $220.50', 22050],
  ['Your annual premium: $812.40', 81240],
  ['Annual premium $812.40\nMonthly premium $70.10', 81240],
  ['This year’s premium: $912.40\nLast year’s premium: $812.40', 91240],
  ['Annual premium (last year): $812.40', undefined],
  ['You paid $289.10 last year.', undefined],
  ['Registration fee: $150.00\nInsurance: $190.50\nYou need to pay: $340.50', 34050],
  ['Total amount: $2,104.00\nThis instalment: $526.00', undefined],
  ['Deposit of $100.00 to hold it\nTotal cost: $640.00', undefined],
  ['Your $20,000 contents cover is renewed each year', undefined],
  ['Renewal price: $69.00 $49.00', undefined],
  ['Amount due: $35.20 CR', undefined],
  ['Fee: $0.50 per day after that', undefined],
  ['Amount due\n$220.50', 22050],
  ['Your premium has gone up by $44.00.', undefined],
  ['Average yearly cost for a home like yours: $1,850.00', undefined],
  ['Paper bills cost $2.50 a bill.', undefined],
  ['Your premium $148.50\n12 instalments', undefined],
  ['Amount due: $220.50\nTotal due: $210.00', undefined],
  ['Opening balance $80.00\nPayment received $80.00\nAmount due $90.00', 9000],
  ['Amount due\n$220.50\n$30.00', undefined],
  ['Your plan renews then for $18.99.', 1899],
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
  const email = 'Your next service from Example Panes is due 14 March 2026';
  expect(read(email)).toMatchObject({ supplier: 'Example Panes', found: ['window'] });
  expect(read('Your policy is due 14 March 2026')?.found).toEqual([]);
});

test('one that names several times what it is for, or only what else they do, isn’t sure', () => {
  const two = { ...services[2], id: 'gutter', name: 'Gutter clean' } as (typeof services)[number];
  const known = { suppliers: ['Example Panes'], today: '2026-03-02', timeZone: 'Australia/Sydney' };
  const email = 'Example Panes\nYour next service is due 14 March 2026';
  expect(readReminderEmail(email, { ...known, services: [...services, two] })?.found).toEqual([]);
  const ad = 'Your pet policy is due 14 March 2026\nDid you know we do home insurance?';
  expect(read(ad)?.found).toEqual([]);
});

test('who it is with is a name, not a day or where it can be paid', () => {
  for (const line of [
    'From: 20 March 2026',
    'From: $45.00',
    'From: 9am',
    'Pay at any Example Roads',
  ]) {
    expect(read(`Due date: 14 March 2026\n${line}`), line).not.toHaveProperty('supplier');
  }
});

test('one that was set from an email before is known by who that was with', () => {
  const low = {
    id: 'low',
    noticedOn: '2026-03-01',
    lastsDays: 9,
    says: { supplier: 'Example Roads' },
  };
  const known = { suppliers: [], today: '2026-03-02', timeZone: 'Australia/Sydney' };
  const email = 'From: Example Roads <a@example.com>\nDue date: 14 March 2026';
  const service = { id: 'car', name: 'Car', low };
  expect(readReminderEmail(email, { ...known, services: [service] })?.found).toEqual(['car']);
});

test('a longer name is not someone known by a shorter one', () => {
  const text = 'From: Example Pane Repairs <a@example.com>\nInvoice due 14 March 2026';
  expect(read(text)?.supplier).toBe('Example Pane Repairs');
});

test('what comes after the day is often about something else they do', () => {
  const text = 'Your car policy renews 14 March 2026.\nCombine it with home insurance.';
  expect(read(text)?.found).toEqual([]);
});

test('due today still counts', () => {
  expect(read('Due date: 2 March 2026')?.dueOn).toBe('2026-03-02');
});

test('a day written in numbers is read as it is there, and not trusted far ahead', () => {
  expect(read('Due date: 3/4/2026')?.dueOn).toBe('2026-04-03');
  expect(read('Due date: 3/4/2026', { zone: 'America/New_York' })?.dueOn).toBe('2026-03-04');
  expect(read('Due date: 3/6/2026')).toBeUndefined();
});

test('the year is the nearest, across the end of one', () => {
  expect(read('Invoice due 5 January', { today: '2026-12-20' })?.dueOn).toBe('2027-01-05');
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
