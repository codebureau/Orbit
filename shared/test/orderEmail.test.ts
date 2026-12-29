import { expect, test } from 'vitest';
import { readOrderEmail } from '../src/orderEmail.ts';

const items = ['Cat litter', 'Cat tablets', 'Tea', 'Tea towels', 'Light bulbs', 'Window clean'].map(
  (name) => ({ id: name, name }),
);
const today = '2026-03-02';
const read = (
  text: string,
  { zone = 'Australia/Sydney', on = today, from = ['Example Pets'] } = {},
) => readOrderEmail(text, { items, suppliers: from, today: on, timeZone: zone });

test('an ordinary order email is read', () => {
  expect(
    read(`
      Hi Alex,
      Thanks for your order with Example Pets!
      Order number 123456
      Order date: 1 March 2026

      Premium Clumping CAT LITTER 15 kg
      Qty 2                         $42.50
      Subtotal                      $85.00
      Delivery                      $9.95
      Total (inc. GST)              $94.95

      Estimated delivery: Thursday 5 March - Friday 6 March
      Deliver to: Sample House

      You may also like
      Loose leaf tea   $12.00`),
  ).toEqual({
    found: [{ itemId: 'Cat litter', line: 'Premium Clumping CAT LITTER 15 kg' }],
    supplier: 'Example Pets',
    price: 9495,
    orderedOn: '2026-03-01',
    expectedOn: '2026-03-06',
  });
});

test('nothing is made up where nothing is said', () => {
  expect(read('')).toEqual({ found: [] });
  expect(read('See you at the picnic. Bring a hat!')).toEqual({ found: [] });
  expect(read('Your parcel arrives Friday. Total items: 3')).toEqual({ found: [] });
});

test('an Item is found by all of its name, in one line', () => {
  const found = (text: string) => read(text).found.map(({ itemId }) => itemId);
  expect(found('LED light bulb, warm white, 4 pack')).toEqual(['Light bulbs']);
  expect(found('Team colours\nSteam iron\nSteak')).toEqual([]);
  expect(found('Cotton tea towels x3')).toEqual(['Tea towels']);
  expect(found('Cotton tea towels x3\nGreen tea, box of 80')).toEqual(['Tea towels', 'Tea']);
  expect(found('Cat toy\nLitter tray')).toEqual([]);
});

test('who it is from is someone known, or whoever it says', () => {
  const from = (text: string, known: string[] = []) => read(text, { from: known }).supplier;
  expect(from('Your EXAMPLE PETS order', ['Example Teas', 'Example Pets'])).toBe('Example Pets');
  expect(from('Thank you for shopping with Example Homewares. It is on its way')).toBe(
    'Example Homewares',
  );
  expect(from('Thanks for your order from Example Teas on 2 March')).toBe('Example Teas');
  expect(from('From: Example Kitchens <orders@example.com>')).toBe('Example Kitchens');
  expect(from('Thank you for your order')).toBeUndefined();
  expect(from('Order with care')).toBeUndefined();
});

test('the cost is all of it, not a part', () => {
  const price = (text: string) => read(text).price;
  expect(price('Subtotal $80.00\nShipping $5.00\nOrder Total: $85.00')).toBe(8500);
  expect(price('Total\n$1,042.50\nTotal savings $10.00')).toBe(104250);
  expect(price('Total GST $3.86\nTotal: 42.50 AUD')).toBe(4250);
  expect(price('Total 2 items €42,50')).toBe(4250);
  expect(price('Sub-total $80.00\nGST total $8.00')).toBeUndefined();
  expect(price('Total\nQuestions about your order? Call 1800 000 000')).toBeUndefined();
});

test('days are read however they are written', () => {
  const due = (text: string, more = {}) => read(`Estimated delivery ${text}`, more).expectedOn;
  for (const text of [
    '6 March',
    'Fri 6 Mar 2026',
    'March 6',
    'Friday, March 6th, 2026',
    '6th of March',
    '4 - 6 March',
    'between 4 and 6 March',
    'Wed 4 Mar – Fri 6 Mar',
    'March 4-6',
    'Mar 4 to Mar 6, 2026',
    '2026-03-06',
    '06/03/2026',
    '6.3.26',
  ]) {
    expect(due(text), text).toBe('2026-03-06');
  }
  // Written the other way round there.
  expect(due('3/6/2026', { zone: 'America/New_York' })).toBe('2026-03-06');
  expect(due('27/3/2026', { zone: 'America/New_York' })).toBe('2026-03-27');
  // The year is whichever is nearest.
  expect(due('3 January', { on: '2025-12-29' })).toBe('2026-01-03');
  expect(due('on Friday')).toBeUndefined();
  expect(due('31 February')).toBeUndefined();
  // Long past, or too far off to be right.
  expect(due('6 February')).toBeUndefined();
  expect(due('6 March 2027')).toBeUndefined();
  expect(due('9:30 - 12:00 to March 6 at 5pm')).toBe('2026-03-06');
});

test('when it was ordered and when it should come are not mixed up', () => {
  expect(read('Ordered on 28 February, arriving 6 March')).toMatchObject({
    orderedOn: '2026-02-28',
    expectedOn: '2026-03-06',
  });
  expect(read('Delivery address\nOrder placed 2 March')).toEqual({
    found: [],
    orderedOn: '2026-03-02',
  });
  expect(read('It will arrive by:\n6 March')).toEqual({ found: [], expectedOn: '2026-03-06' });
  expect(read('Your window clean is booked for 20 March at 9am')).toMatchObject({
    found: [{ itemId: 'Window clean' }],
    expectedOn: '2026-03-20',
  });
  // An order can't have been made tomorrow.
  expect(read('Order date: 3 March')).toEqual({ found: [] });
});

test('something enormous or strange is no trouble', () => {
  const long = `${'total delivery 1 march - '.repeat(20_000)}\n${'9'.repeat(50_000)}`;
  const started = performance.now();
  read(long);
  read(' - '.repeat(20_000));
  read(`Order with ${'A '.repeat(30_000)}`);
  for (const bit of [
    '1 ',
    '$1 ',
    "1'",
    '1,',
    'Total ',
    'due on ',
    'your order ',
    '1 March - ',
    '(',
    'delivery 8-',
    'bulb ',
  ]) {
    read(bit.repeat(60_000 / bit.length));
    read(`${bit.repeat(140 / bit.length)}\n`.repeat(400));
  }
  expect(performance.now() - started).toBeLessThan(3000);
});

// Each of these was once read wrongly. Nothing is always better than something wrong.

test.each([
  ['Total $42.50 (includes GST of $3.86)', 4250],
  ['Total (includes GST of $3.86) $42.50', 4250],
  ['Order total £24.00 (inc £4.00 VAT)', 2400],
  ['Total $42.50 (you saved $7.50)', 4250],
  ['Total $80.00 or 4 payments of $20.00', 8000],
  ['Total 42,50 EUR on 02.03.2026', 4250],
  ['Total before tax: $18.98\nTotal $20.88', 2088],
  ['Total ex GST $100.00\nTotal $110.00', 11000],
  ['Item total $80.00\nTotal $90.00', 9000],
  ['Product total $80.00\nTotal discounts $5.00\nTotal postage $9.00\nTotal $84.00', 8400],
  ['Item Qty Total\nCat litter 2 $85.00\nTotal $94.95', 9495],
  ['Spend a total of $50.00 for free delivery', undefined],
  ['Total 15.50 kg', undefined],
  ['Total: 1.024,85 €', 102485],
  ['Total 1 024,85 €', 102485],
  ["Total CHF 1'024.85", 102485],
  ['Total €1.024,85', 102485],
  ['Amount due: $64.00', 6400],
  ['Thank you for your order. Total $30.00. It is on its way.', 3000],
  ['Total $42.50\nTotal $18.00', undefined],
  ['Total $42.50\nOrder total $52.45', 5245],
])('the cost in %j is %s', (text, price) => expect(read(text).price).toBe(price));

test.each([
  ['Your window clean is booked for 5 March 9am', '2026-03-05'],
  ['Booked for Thu 5 March 8am - 10am', '2026-03-05'],
  ['Delivery 5 March 8-10am', '2026-03-05'],
  ['Delivery March 5 - 10am to 2pm', '2026-03-05'],
  ['Arriving March 5 and 2 more items', '2026-03-05'],
  ['Expected delivery: 5 March. You can cancel until 9 March', '2026-03-05'],
  ['Arrives by 6 March. Order again before 30 March', '2026-03-06'],
  ['Arriving 9 March (previously 12 March)', '2026-03-09'],
  ['Original estimated delivery: 4 March\nNew estimated delivery: 9 March', '2026-03-09'],
  ['Next delivery: 2 April\nThis delivery arrives 5 March', '2026-03-05'],
  ['Delivery address: 12 March Street', undefined],
  ['Delivery 12 March Street', undefined],
  ['Free delivery ends 31 March', undefined],
  ['Returns accepted until 2 April', undefined],
  ['Payment expected by 15 March', undefined],
  ['Estimated delivery: 2-4 business days\nOffer ends 20 March', undefined],
  ['Delivery ref 2026-03-10-1234', undefined],
  ['Delivery ref: 2026-03-10', undefined],
  ['Your order was delivered on 2 March', undefined],
  ['Estimated delivery 5 March\nParcel 2: estimated delivery 9 March', undefined],
  ['Estimated delivery 5 March\nArriving 5 March', '2026-03-05'],
  ['Estimated delivery\nThu 5 March - Fri 6 March', '2026-03-06'],
  ['Estimated delivery 28 February - 3 March', '2026-03-03'],
  ['Arriving 05-Mar-2026', '2026-03-05'],
  ['Arriving 2026/03/05', '2026-03-05'],
  ['Arriving 2026-03-05T09:12', '2026-03-05'],
  // As a shop in the United States means 6 March, but nothing says so.
  ['Arriving 03/06/2026', undefined],
])('it should come, says %j, on %s', (text, on) => expect(read(text).expectedOn).toBe(on));

test('“may” is not May, and other days for ordering are read', () => {
  expect(read('Delivery 2 may be late', { on: '2026-04-20' }).expectedOn).toBeUndefined();
  expect(read('Delivery of 2 may be delayed', { on: '2026-04-20' }).expectedOn).toBeUndefined();
  expect(read('Delivery 2 May', { on: '2026-04-20' }).expectedOn).toBe('2026-05-02');
  for (const text of [
    'Ordered: 1 March',
    'Your order was placed 1 March',
    'Order date 01/03/2026',
  ]) {
    expect(read(text).orderedOn, text).toBe('2026-03-01');
  }
  expect(read('Arriving 3/6/2026', { zone: 'America/Sao_Paulo' }).expectedOn).toBeUndefined();
});

test.each([
  'Your order has been cancelled.\nCat litter\nTotal $42.50',
  'Your booking on 5 March is cancelled',
  'We’ve refunded your order\nCat litter\nTotal $42.50',
  'Your refund of $42.50 for Cat litter',
])('nothing is read from %j', (text) => expect(read(text)).toEqual({ found: [], cancelled: true }));

test('the chance of cancelling or returning something changes nothing', () => {
  const text = 'You can return it if it was refunded. If your order is cancelled we will write.';
  expect(read(`${text}\nCat litter\nTotal $42.50`)).toMatchObject({ price: 4250 });
});

test.each([
  ['From: Sam <sam@example.com>\nFrom: Example Kitchens <hello@example.com>', 'Example Kitchens'],
  ['Your order from Monday has shipped', undefined],
  ['Your order from Example Pets shipped', 'Example Pets'],
  ['Thanks for your order with Example Teas\nSent by Example Couriers', 'Example Teas'],
  ['Paid with Example Bank\nSent by Example Couriers', undefined],
  ['Thanks for ordering from Fern & Moss of Example', 'Fern & Moss of Example'],
])('who %j is from is %s', (text, supplier) =>
  expect(read(text, { from: ['Example Couriers', 'Example Bank'] }).supplier).toBe(supplier),
);

test('a word in the name of something else is not an Item', () => {
  const found = (text: string) =>
    readOrderEmail(text, {
      items: ['Bread', 'Batteries', 'Tea', 'Cat litter'].map((name) => ({ id: name, name })),
      suppliers: [],
      today,
      timeZone: 'Australia/Sydney',
    }).found.map(({ itemId }) => itemId);
  expect(found('Bread knife $12.00')).toEqual([]);
  expect(found('Bread maker $90.00')).toEqual([]);
  expect(found('Torch, batteries not included')).toEqual([]);
  expect(found('Thanks for your order with Example Tea House\nExample Tea House')).toEqual([]);
  expect(found('Related products\nBread')).toEqual([]);
  expect(found('Cat litter\nFrequently bought together\nBread')).toEqual(['Cat litter']);
  expect(found('AA battery 4 pack\nSourdough bread x 2\nGreen tea bags')).toEqual([
    'Batteries',
    'Bread',
    'Tea',
  ]);
  expect(found('People who love cats like us!\nCat litter')).toEqual(['Cat litter']);
  // Pasted without its line breaks.
  expect(found(`${'Hello there. '.repeat(60)} Cat litter 15 kg`)).toEqual(['Cat litter']);
});

test.each(['tray', 'liner'])('the longer of two names is the one meant: %s', (more) => {
  const kept = ['Cat litter', `Cat litter ${more}`].map((name) => ({ id: name, name }));
  const { found } = readOrderEmail(`Cat litter ${more}, large $20.00`, {
    items: kept,
    suppliers: [],
    today,
    timeZone: 'Australia/Sydney',
  });
  expect(found.map(({ itemId }) => itemId)).toEqual([`Cat litter ${more}`]);
});

// From a second round of testing.

test.each([
  'Once your return is received, your refund is processed within 5 days.',
  'A refund is available for 30 days.',
  'The return period is 30 days.',
  'Order cancellation policy',
  'Booking cancellation policy: 24 hours notice',
  'Any item that is returned must be unused.',
  'Your refund is processed within 5 days of a return.',
  'Orders cannot be changed once your order is cancelled.',
])('%j doesn’t make an order cancelled', (line) =>
  expect(read(`Cat litter\nTotal $42.50\n${line}`)).toEqual({
    found: [{ itemId: 'Cat litter', line: 'Cat litter' }],
    price: 4250,
  }),
);

test.each([
  'You cancelled your order',
  'We had to cancel your order',
  'Cancelled: your order 123',
  'Your cancellation is confirmed',
  'We are refunding you $42.50',
  'Refund: $42.50 to your card',
  'Your window clean on 5 March has been cancelled',
  'We’ve cancelled your order. Your refund will arrive within 5 days.',
  'Order cancelled',
])('%j is a cancellation', (line) =>
  expect(read(`${line}\nCat litter\nTotal $42.50`)).toEqual({ found: [], cancelled: true }),
);

test('with only part of it cancelled, the rest is read, without a cost', () => {
  const text = `An item in your order has been cancelled
    Cancelled: Tea
    Still coming: Cat litter
    Total $42.50`;
  expect(read(text)).toEqual({
    found: [{ itemId: 'Cat litter', line: 'Still coming: Cat litter' }],
  });
});

test.each([
  ['Total 2 $85.00', 8500],
  ['Total\t2\t$85.00', 8500],
  ['Order total 3 £24.00', 2400],
  ['Subtotal\nShipping\nTotal\n$38.00\n$4.50\n$42.50', undefined],
  ['Total $85.00 $9.95 $94.95', undefined],
  ['You paid $9.00 for delivery', undefined],
  ['You paid $9.00 for your order', 900],
  ['Total (ex GST) $38.64', undefined],
  ['Total: -$42.50', undefined],
  ['Total GST $3.86', undefined],
  ['Total - $42.50', 4250],
  ['Your total is $42.50', 4250],
  ['Total A$42.50', 4250],
  ['Total AUD $42.50', 4250],
  ['Total 42.50 AUD', 4250],
  ['Total amount payable: $42.50', 4250],
  ['*Total* $42.50', 4250],
  ['> Total $42.50', 4250],
  ['Cat litter $32.55 Delivery $9.95 Total $42.50 Estimated delivery 5 March', 4250],
])('the cost in %j is %s, and nothing else', (text, price) => expect(read(text).price).toBe(price));

test.each([
  ['Window clean\nInvoice total $120.00\nDue date: 13 March 2026', undefined],
  ['Amount due by 13 March', undefined],
  ['Your bill is due 13 March', undefined],
  ['Balance due 13 March', undefined],
  ['Your appointment on 5 March has moved to 9 March', undefined],
  ['Delivery on 2 March failed. We will try again 3 March', undefined],
  ['No delivery on 9 March (public holiday)', undefined],
  ['Estimated delivery: 5 March (express) or 9 March (standard)', undefined],
  ['Booked 2 March', undefined],
  ['Booked for 5 March', '2026-03-05'],
  ['Due to arrive 5 March', '2026-03-05'],
  ['Arriving Thursday the 5th of March', '2026-03-05'],
  ['Arriving tomorrow, 3 March', '2026-03-03'],
  ['We’ll deliver it on Wednesday 4th March', '2026-03-04'],
  ['When: 5 March, 9am', '2026-03-05'],
])('it should come, or not, says %j, on %s', (text, on) => expect(read(text).expectedOn).toBe(on));

test.each(['Your last order was placed on 1 February', 'Orders placed before 1 March ship free'])(
  '%j isn’t when this was ordered',
  (text) => expect(read(text).orderedOn).toBeUndefined(),
);

const OLD = `From: Example Pets <hello@example.com>
Order date: 31 January 2026
Cat litter
Total $42.50`;
test.each([
  `Your order with Example Teas\nTea x 2\n\nOn Sat, 31 Jan 2026, Example Pets wrote:\n${OLD.replace(/^/gm, '> ')}`,
  `Your order with Example Teas\nTea x 2\n-----Original Message-----\n${OLD}`,
])('an older email below isn’t part of a new one', (text) =>
  expect(read(text)).toEqual({
    found: [{ itemId: 'Tea', line: 'Tea x 2' }],
    supplier: 'Example Teas',
  }),
);

test('one that was only passed on is read', () => {
  for (const head of ['For you', 'From: Sam <sam@example.com>\nSee below']) {
    expect(read(`${head}\n---------- Forwarded message ---------\n${OLD}`)).toEqual({
      found: [{ itemId: 'Cat litter', line: 'Cat litter' }],
      supplier: 'Example Pets',
      price: 4250,
      orderedOn: '2026-01-31',
    });
  }
});

test.each([
  ['From: Example Couriers <a@example.com>\nYour parcel from Example Teas', 'Example Teas'],
  ['Order with Confidence', undefined],
  ['Your order from Dec 5', undefined],
  ['Purchase with Visa 4242', undefined],
  ['Order with Order Number 123', undefined],
  ['From: No Reply <a@example.com>', undefined],
  ['From: Customer Service <a@example.com>', undefined],
])('%j is from %s', (text, supplier) => expect(read(text).supplier).toBe(supplier));

test('something named but not ordered is not found', () => {
  const kept = ['Coffee', 'Tea', 'Bread', 'Batteries', 'Cat litter', 'Bin bags', 'Water filter'];
  const found = (text: string) =>
    readOrderEmail(text, {
      items: kept.map((name) => ({ id: name, name })),
      suppliers: [],
      today,
      timeZone: 'Australia/Sydney',
    }).found.map(({ itemId }) => itemId);
  for (const text of [
    'Out of stock: Coffee',
    'Coffee (removed)',
    'Requires 2 AAA batteries',
    'Because you bought Coffee',
    'Shop: Coffee | Tea | Bread | Milk',
    'Cat litter scoop',
    'Bin bag holder',
    'Water filter jug',
    'Tea, Coffee & Sugar canisters',
  ]) {
    expect(found(text), text).toEqual([]);
  }
  expect(found('Coffee beans 1kg\nBatteries AA\nBread loaf')).toEqual([
    'Coffee',
    'Batteries',
    'Bread',
  ]);
});
