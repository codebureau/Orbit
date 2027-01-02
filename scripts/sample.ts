// Sets up a new Orbit as the invented sample household (AGENTS.md), for trying things out.
// Usage: node scripts/sample.ts <address> <setup code> [--session]
// With --session it says how to carry on as Alex, for a script that takes pictures.
import { randomUUID } from 'node:crypto';

const [address, code, also] = process.argv.slice(2);
let cookie = '';

async function send(method: string, path: string, body: object): Promise<Response> {
  const reply = await fetch(`${address}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
  if (!reply.ok) throw new Error(`${method} ${path} answered ${reply.status}`);
  return reply;
}

const made = await send('POST', '/setup', {
  code,
  personName: 'Alex',
  householdName: 'Sample House',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});
cookie = made.headers.getSetCookie()[0]?.split(';')[0] ?? '';
const session = await (await fetch(`${address}/api/session`, { headers: { cookie } })).json();
const home = `/households/${session.households[0].id}`;

const fact = (order: string, what: string, value: string | number) =>
  send('PUT', `${home}/orders/${order}/facts/${what}`, { value, ago: 0 });

/** Lasts and leads are in days. */
const DAY = 24 * 60 * 60;
async function item(
  name: string,
  lasts: number,
  leads: number,
  then?: 'got it' | 'ordered' | 'had before',
) {
  const [id, lowId] = [randomUUID(), randomUUID()];
  await send('POST', `${home}/items`, { id, name, lowId, ago: 0 });
  await send('PUT', `${home}/items/${id}/lead-time`, { days: leads, ago: 0 });
  await send('PUT', `${home}/running-low/${lowId}/lasts`, { days: lasts, ago: 0 });
  if (then === 'got it') await send('PUT', `${home}/running-low/${lowId}/got-it`, { ago: 0 });
  if (then === 'had before') {
    const orderId = randomUUID();
    await send('POST', `${home}/items/${id}/orders`, { id: orderId, ago: 36 * DAY });
    await send('PUT', `${home}/orders/${orderId}/arrived`, { daysAgo: 1, ago: 32 * DAY });
    await fact(orderId, 'supplier', 'Example Pets');
    await fact(orderId, 'price', 4250);
  }
  if (then === 'ordered') {
    // Four days ago, so it is late and Orbit asks whether it has arrived.
    const ago = 4 * DAY;
    await send('POST', `${home}/items/${id}/orders`, { id: randomUUID(), ago });
  }
  return id;
}
const litter = await item('Cat litter', 3, 3, 'had before'); // Order today.
await item('Printer ink', 7, 3); // Order within the week.
await item('Tea', 21, 7); // Coming up.
await item('Dish soap', 7, 0, 'got it'); // Known, but not low.

/** Nobody has noticed this one: Orbit estimates it. */
async function estimated(
  name: string,
  orderLasts: number,
  left: number,
  leads: number,
  kind = 'buy',
) {
  const id = randomUUID();
  await send('POST', `${home}/tracked`, { id, name, ago: 0 });
  await send('PUT', `${home}/items/${id}/lead-time`, { days: leads, ago: 0 });
  await send('PUT', `${home}/items/${id}/answers/kind`, { value: kind, ago: 0 });
  await send('PUT', `${home}/items/${id}/answers/orderLasts`, { value: orderLasts, ago: 0 });
  await send('POST', `${home}/items/${id}/supply`, { id: randomUUID(), days: left, ago: 0 });
  return id;
}
await estimated('Bin bags', 60, 8, 3); // Order within the week.
const windows = await estimated('Window clean', 84, 18, 14, 'service'); // Book within the week.
await item('Light bulbs', 14, 2, 'ordered'); // On its way, and late.
for (const [id, value] of [
  [litter, 'The unscented one, from https://example.com/cat-litter.'],
  [
    windows,
    'The side gate must be unlocked the night before.\nAsk for the skylight too: it is not part of the usual clean, and costs a little more.\nThey take cards.',
  ],
]) {
  await send('PUT', `${home}/items/${id}/answers/note`, { value, ago: 0 });
}

/** Two of them, so there is something to choose between. The rest are for trying what Orbit suggests. */
for (const [id, value] of [
  [litter, 'Pets'],
  [windows, 'Home'],
]) {
  await send('PUT', `${home}/items/${id}/answers/topic`, { value, ago: 0 });
}

// So what comes can be compared with the usual.
for (const [question, value] of Object.entries({
  orderLasts: 35,
  product: 'Example Clumping',
  pack: '15 kg bag',
})) {
  await send('PUT', `${home}/items/${litter}/answers/${question}`, { value, ago: 0 });
}

// Invented: numbers starting with 2 are never given to a real product.
await send('PUT', `${home}/items/${litter}/answers/barcode`, { value: '2000000000015', ago: 0 });

/** To be done once: one by a day, and one whenever there is time. */
for (const [name, by] of [
  ['Fix the gate latch', inDays(4)],
  ['Oil the shed door', 'any'],
] as const) {
  const id = randomUUID();
  await send('POST', `${home}/tracked`, { id, name, ago: 0 });
  for (const [question, value] of [
    ['kind', 'service'],
    ['oneOff', 1],
    ['by', by],
  ] as const) {
    await send('PUT', `${home}/items/${id}/answers/${question}`, { value, ago: 0 });
  }
}

/** Ordered every couple of months, so Orbit has something to suggest. Newest first. */
async function regular(
  name: string,
  orders: [took: number, supplier: string, timing: string, price?: number, product?: string][],
) {
  const id = randomUUID();
  await send('POST', `${home}/tracked`, { id, name, ago: 0 });
  await send('PUT', `${home}/items/${id}/lead-time`, { days: 3, ago: 0 });
  await send('PUT', `${home}/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  for (const [n, [took, supplier, timing, price, product]] of [...orders.entries()].reverse()) {
    const [orderId, since] = [randomUUID(), 20 + 60 * n];
    await send('POST', `${home}/items/${id}/orders`, { id: orderId, ago: (since + took) * DAY });
    await send('PUT', `${home}/orders/${orderId}/arrived`, { daysAgo: 0, ago: since * DAY });
    await fact(orderId, 'supplier', supplier);
    await fact(orderId, 'timing', timing);
    if (price) await fact(orderId, 'price', price);
    if (product) await fact(orderId, 'product', product);
  }
  return id;
}
// Always slower than its Lead time, and not always the same one.
await regular('Water filter', [
  [6, 'Example Homewares', 'inTime', 1850, 'Example Jug Filter'],
  [6, 'Example Homewares', 'ranOut', 1700, 'Example Jug Filter'],
  [9, 'Example Kitchens', 'ranOut', 2400, 'Example Slim Filter'],
]);
// Quick enough, but ordered too late.
const soap = await regular('Hand soap', [
  [3, 'Example Homewares', 'ranOut', 620],
  [2, 'Example Homewares', 'inTime', 620],
  [3, 'Example Homewares', 'ranOut', 580],
  [3, 'Example Homewares', 'inTime', 580],
]);
// It has really lasted about two months each time.
await send('PUT', `${home}/items/${soap}/answers/orderLasts`, { value: 90, ago: 0 });

/** Whatever day it is, collected tomorrow and for the last two weeks. */
const bins = randomUUID();
function inDays(days: number) {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}
await send('POST', `${home}/routines`, { id: bins, name: 'Bins', ago: 0 });
for (const [name, every, startsOn] of [
  ['general waste', 1, inDays(-13)],
  ['recycling', 2, inDays(-13)],
  ['garden waste', 2, inDays(-6)],
] as const) {
  const part = { version: randomUUID(), name, every, unit: 'week', startsOn, ago: 0 };
  await send('PUT', `${home}/routines/${bins}/parts/${randomUUID()}`, part);
}
await send('PUT', `${home}/routines/${bins}/reminder`, { daysBefore: 1, at: '19:00', ago: 0 });
await send('PUT', `${home}/routines/${bins}/cut-off`, { value: '10:00', ago: 0 });
await send('PUT', `${home}/routines/${bins}/note`, { value: 'Lids shut, handles out.', ago: 0 });
// Last week's was done. Nobody said about the one before.
const done = { id: randomUUID(), on: inDays(-6), ago: 7 * DAY };
await send('POST', `${home}/routines/${bins}/done`, done);

/** Monthly for most of a year, so there is something to look back at. Not every time was confirmed. */
const kettle = randomUUID();
await send('POST', `${home}/routines`, { id: kettle, name: 'Descale the kettle', ago: 0 });
await send('PUT', `${home}/routines/${kettle}/parts/${randomUUID()}`, {
  version: randomUUID(),
  name: null,
  every: 4,
  unit: 'week',
  startsOn: inDays(-28 * 8 - 8),
  ago: 0,
});
for (const turn of [0, 2, 5, 6, 7, 8]) {
  const back = 28 * (8 - turn) + 8;
  const one = { id: randomUUID(), on: inDays(-back), ago: back * DAY };
  await send('POST', `${home}/routines/${kettle}/done`, one);
}

/** Monthly, in three days, for two cats. There is enough for that one but not the next. */
const [treatment, tablets] = [randomUUID(), randomUUID()];
await send('POST', `${home}/routines`, { id: treatment, name: 'Cat treatment', ago: 0 });
await send('PUT', `${home}/routines/${treatment}/parts/${randomUUID()}`, {
  version: randomUUID(),
  name: null,
  every: 1,
  unit: 'month',
  startsOn: inDays(3),
  ago: 0,
});
await send('POST', `${home}/tracked`, { id: tablets, name: 'Cat tablets', ago: 0 });
for (const [question, value] of [
  ['kind', 'buy'],
  ['unit', 'tablet'],
  ['holds', 6],
] as const) {
  await send('PUT', `${home}/items/${tablets}/answers/${question}`, { value, ago: 0 });
}
await send('PUT', `${home}/items/${tablets}/lead-time`, { days: 3, ago: 0 });
for (const [name, halves] of [
  ['Miso', 2],
  ['Tofu', 1],
] as const) {
  const portion = { version: randomUUID(), itemId: tablets, name, halves, ago: 0 };
  await send('PUT', `${home}/routines/${treatment}/portions/${randomUUID()}`, portion);
}
await send('POST', `${home}/items/${tablets}/count`, { id: randomUUID(), halves: 4, ago: 0 });

if (also === '--session') console.log(cookie);
