import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { ask, line } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string | RegExp) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const open = async (page: Page, name: RegExp) => {
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name }).click();
};
async function track(page: Page, name: string, kind: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  await pick(page, kind);
}

test('what has happened to one thing, and to everything, is two taps away', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await track(page, 'Hand soap', 'Something I buy');
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Nothing yet.');
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await pick(page, 'Hand soap');
  await page
    .getByRole('region', { name: 'Hand soap' })
    .getByRole('button', { name: 'Got it' })
    .click();
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
  await open(page, /^Hand soap/);
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Got itSaid by Alex.');
  await expect(sheet(page)).toContainText('Running lowSaid by Alex.');
  await pick(page, 'Close');

  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Hand soap: running low');
  await page.screenshot({ path: info.outputPath('all.png'), animations: 'disabled' });
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
});

test('without a connection it says so, and can be tried again', async ({ page }) => {
  await page.goto('/');
  await page.route('**/history*', (route) => route.abort());
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText("Can't reach Orbit");
  await page.unroute('**/history*');
  await pick(page, 'Try again');
  await expect(sheet(page)).toContainText('Hand soap: running low');
});

const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * 24 * 60 * 60 * 1000),
  );
const happened = (page: Page, words: string) =>
  sheet(page).locator('.happened').filter({ hasText: words });
const change = (page: Page, words: string) =>
  happened(page, words)
    .getByRole('button', { name: /^Change/ })
    .click();
const undo = async (page: Page) => {
  await page.waitForTimeout(450);
  await sheet(page).getByRole('status').getByRole('button', { name: 'Undo' }).click();
};

test('the days of an order, and one that didn’t happen, can be put right and undone', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await track(page, 'Sponges', 'Something I buy');
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await pick(page, 'Sponges');
  const card = page.getByRole('region', { name: 'Sponges' });
  await card.getByRole('button', { name: 'Ordered' }).click();
  await page.waitForTimeout(450);
  await open(page, /^Sponges/);
  await pick(page, 'What has happened');
  await change(page, 'Ordered');
  await sheet(page)
    .getByRole('button', { name: /^Ordered / })
    .click();
  await sheet(page).getByLabel('When was it ordered?').fill(day(-3));
  await page.screenshot({ path: info.outputPath('order.png'), animations: 'disabled' });
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await pick(page, 'Save');
  await expect(happened(page, 'Ordered')).toContainText('Corrected by Alex.');
  await undo(page);
  await expect(happened(page, 'Ordered')).not.toContainText('Corrected');

  await change(page, 'Ordered');
  await pick(page, 'This didn’t happen');
  await expect(happened(page, 'Ordered')).toHaveCount(0);
  await expect(happened(page, 'Running low')).toBeVisible();
  await undo(page);
  await expect(happened(page, 'Ordered')).toHaveCount(1);
  await pick(page, 'Close');
});

test('something is renamed, but not to a name in use', async ({ page }) => {
  await page.goto('/');
  await open(page, /^Sponges/);
  await ask(page, /^Called/);
  const name = sheet(page).getByLabel(/called/i);
  await name.fill('hand SOAP');
  await pick(page, 'Save');
  await expect(sheet(page)).toContainText('Something else already has that name.');
  await name.fill('Kitchen sponges');
  await pick(page, 'Save');
  await expect(page.getByRole('dialog', { name: 'Kitchen sponges' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Kitchen sponges' })).toBeVisible();
});

test('something removed is brought back from what has happened', async ({ page }) => {
  await page.goto('/');
  await open(page, /^Hand soap/);
  await sheet(page)
    .getByRole('button', { name: /^(Remove|Stop)/ })
    .click();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'What has happened');
  await change(page, 'Hand soap: removed');
  await pick(page, 'Bring it back');
  await expect(happened(page, 'Hand soap: removed')).toHaveCount(0);
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(sheet(page).getByRole('button', { name: /^Hand soap/ })).toBeVisible();
});

test('a Routine’s past day can be said to be done after all, and not done', async ({ page }) => {
  await page.goto('/');
  const session = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${session.households[0].id}`;
  const id = crypto.randomUUID();
  const routine = { id, name: 'Water filter check', ago: 0 };
  expect((await page.request.post(`${home}/routines`, { data: routine })).ok()).toBe(true);
  const part = { version: crypto.randomUUID(), name: null, every: 4, unit: 'week', ago: 0 };
  const url = `${home}/routines/${id}/parts/${crypto.randomUUID()}`;
  const put = await page.request.put(url, { data: { ...part, startsOn: day(-10) } });
  expect(put.ok()).toBe(true);
  await page.reload();
  await open(page, /^Water filter check/);
  await pick(page, 'What has happened');
  await change(page, 'Not confirmed');
  await pick(page, 'It was done');
  await expect(sheet(page)).toContainText('DoneSaid by Alex.');
  await page.waitForTimeout(450);
  await change(page, 'Done');
  await pick(page, 'It wasn’t done');
  await expect(happened(page, 'Not confirmed')).toBeVisible();
  await undo(page);
  await expect(sheet(page)).toContainText('DoneSaid by Alex.');
});

test('who an order is from and what it cost: said, remembered and changed', async ({
  page,
}, info) => {
  // Many steps, each waiting out the pause after a tap.
  test.setTimeout(20_000);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const [other, order] = [randomUUID(), randomUUID()];
  const data = { ago: 0 };
  await page.request.post(`${home}/tracked`, { data: { ...data, id: other, name: 'Dusters' } });
  await page.request.post(`${home}/items/${other}/orders`, { data: { ...data, id: order } });
  await page.request.put(`${home}/orders/${order}/arrived`, { data: { ...data, daysAgo: 0 } });
  await page.reload();
  await track(page, 'Scouring pads', 'Something I buy');
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await pick(page, 'Scouring pads');
  const card = page.getByRole('region', { name: 'Scouring pads' });
  await card.getByRole('button', { name: 'A few days' }).last().click();
  await page.waitForTimeout(450);
  await card.getByRole('button', { name: /^Ordered/ }).click();
  await page.waitForTimeout(450);
  // Asked once, on the card, while it is fresh.
  await card.getByLabel('Where is it from?').fill('Example Homewares');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('Ordered today from Example Homewares.');
  // The next question follows by itself.
  await expect(card).not.toContainText('Where is it from?');
  await card.getByLabel('What did it cost?').fill('lots');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('doesn’t look like a price');
  await card.getByLabel('What did it cost?').fill('12.5');
  await page.waitForTimeout(450);
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).not.toContainText('What did it cost?');
  await page.waitForTimeout(450);
  await card.getByRole('button', { name: /^Change/ }).click();
  await expect(card.getByRole('button', { name: 'Cost 12.50' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('open.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await card.getByRole('button', { name: /^Arrived/ }).click();
  await page.waitForTimeout(450);
  await card.getByRole('button', { name: 'Today' }).click();
  await expect(card).toHaveCount(0);
  // Asked once, about this one even if something else came today, and it can be taken back.
  const timing = page.getByRole('group', { name: 'Did Scouring pads come in time?' });
  await page.screenshot({ path: info.outputPath('timing.png'), animations: 'disabled' });
  await page.waitForTimeout(450);
  await timing.getByRole('button', { name: 'Too early' }).click();
  await expect(timing).toHaveCount(0);
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(450);
  await timing.getByRole('button', { name: 'We’d run out' }).click();
  await expect(timing).toHaveCount(0);

  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await pick(page, 'Scouring pads');
  await expect(card.getByRole('button', { name: 'Last from Example Homewares' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Last cost 12.50' })).toBeVisible();
  await open(page, /^Scouring pads/);
  await pick(page, 'What has happened');
  await change(page, 'Arrived');
  await pick(page, 'Cost 12.50');
  await sheet(page).getByLabel('What did it cost?').fill('');
  await pick(page, 'Save');
  await expect(happened(page, 'Arrived')).not.toContainText('12.50');
  await undo(page);
  await expect(happened(page, 'Arrived')).toContainText('From Example Homewares, 12.50.');
  await expect(happened(page, 'Arrived')).toContainText('It had run out by then.');
  await page.waitForTimeout(450);
  await change(page, 'Arrived');
  await sheet(page)
    .getByRole('button', { name: /^Did it come in time\?/ })
    .click();
  await page.waitForTimeout(450);
  await pick(page, 'In time');
  await expect(happened(page, 'Arrived')).toContainText('It came in time.');
});

test('Orbit offers to change the timing, and changes nothing unless told to', async ({ page }) => {
  // Many steps, each waiting out the pause after a tap.
  test.setTimeout(20_000);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const { households } = await (await page.request.get('/api/session')).json();
  const send = async (method: string, path: string, data: object) => {
    const url = `/api/households/${households[0].id}${path}`;
    const reply = await page.request.fetch(url, { method, data: { ago: 0, ...data } });
    expect(reply.status(), await reply.text()).toBe(200);
  };
  const DAY = 24 * 60 * 60;
  const id = randomUUID();
  await send('POST', '/tracked', { id, name: 'Lamp oil' });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy' });
  await send('PUT', `/items/${id}/lead-time`, { days: 3 });
  for (const [ordered, timing] of [
    [90, 'inTime'],
    [60, 'ranOut'],
    [30, 'ranOut'],
  ] as const) {
    const order = randomUUID();
    await send('POST', `/items/${id}/orders`, { id: order, ago: ordered * DAY });
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: (ordered - 6) * DAY });
    await send('PUT', `/orders/${order}/facts/timing`, { value: timing });
    await send('PUT', `/orders/${order}/facts/supplier`, { value: 'Example Homewares' });
  }
  await page.reload();
  // One thing at a time: whatever has just arrived comes first.
  const timing = page.getByRole('group', { name: /come in time/ });
  await expect(page.locator('.asking')).toBeVisible();
  while (await timing.isVisible()) {
    await timing.getByRole('button', { name: 'Not sure' }).click();
    await page.waitForTimeout(450);
  }
  const lead = page.getByRole('group', { name: /^Lamp oil usually takes about 6 days/ });
  await lead.getByRole('button', { name: 'Keep 3 days' }).click();
  await expect(lead).toHaveCount(0);
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(450);
  await lead.getByRole('button', { name: 'Allow 6 days' }).click();
  // Those were slow, which this has just allowed for, so nothing more is offered.
  await expect(page.getByRole('group', { name: /^Lamp oil/ })).toHaveCount(0);

  await page.waitForTimeout(450);
  await open(page, /^Lamp oil/);
  await expect(await line(page, /^It arrives in about/)).toContainText('6 days');
  await ask(page, /^Orbit brings it up/);
  await pick(page, 'Two weeks');
  await expect(page.getByRole('dialog')).toContainText('Two weeks ahead');
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Lately it has taken about 6 days to arrive.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
