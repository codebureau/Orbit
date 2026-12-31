import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = async (page: Page, name: string | RegExp) => {
  await sheet(page).getByRole('button', { name, exact: true }).click();
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
};

/** Ordered now, and what each cost. */
async function bought(
  page: Page,
  name: string,
  topic: string,
  prices: (number | null)[],
  /** How many days before the next each came. */
  apart = 0,
) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object) =>
    expect((await page.request.fetch(`${home}${path}`, { method, data })).ok()).toBe(true);
  const id = randomUUID();
  await send('POST', '/tracked', { id, name, ago: 0 });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  await send('PUT', `/items/${id}/answers/topic`, { value: topic, ago: 0 });
  for (const [at, price] of prices.entries()) {
    const order = randomUUID();
    const ago = (prices.length - 1 - at) * apart * 24 * 60 * 60;
    await send('POST', `/items/${id}/orders`, { id: order, ago });
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago });
    if (price !== null) await send('PUT', `/orders/${order}/facts/price`, { value: price, ago: 0 });
  }
}

test('what things cost adds up, and a cost nobody gave can be filled in from there', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await bought(page, 'Drawer liners', 'Linings', [70000, null]);
  await bought(page, 'Shelf paper', 'Linings', [50000]);
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'Looking back');
  const liners = sheet(page).getByRole('button', { name: /^Drawer liners/ });
  await expect(liners).toHaveAccessibleName('Drawer liners 700.00 Twice. 1 with no cost given.');
  await expect(liners).toContainText('Drawer liners700.00');
  await expect(liners.locator('.tick')).toHaveCount(4);
  await expect(sheet(page)).toContainText(
    /things bought or done since .* have a cost, [\d.]+ in all/,
  );
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);

  // Choosing never moves what is chosen from.
  const topic = sheet(page).getByRole('button', { name: 'Topic', exact: true });
  const at = await topic.boundingBox();
  await pick(page, 'Topic');
  expect(await topic.boundingBox()).toEqual(at);
  await pick(page, '3 months');
  expect(await topic.boundingBox()).toEqual(at);
  await pick(page, /^Linings/);
  await expect(sheet(page).locator('.under')).toHaveCount(3);
  await page.screenshot({ path: info.outputPath('looking-back.png'), animations: 'disabled' });

  await sheet(page).locator('.under').filter({ hasText: 'No cost given' }).click();
  await page.waitForTimeout(450);
  await expect(sheet(page)).toContainText('Drawer liners so far');
  const unsaid = sheet(page)
    .locator('.happened')
    .filter({ hasText: 'Arrived' })
    .filter({ hasNotText: '700.00' });
  await unsaid.getByRole('button', { name: /^Change/ }).click();
  await page.waitForTimeout(450);
  await unsaid.getByRole('button', { name: /^Cost/ }).click();
  await page.waitForTimeout(450);
  await unsaid.getByLabel('What did it cost?').fill('9.50');
  await unsaid.getByLabel('What did it cost?').press('Enter');
  await expect(sheet(page)).toContainText('Put right.');
  await pick(page, 'Close');

  // Back where they were, with it counted.
  await expect(topic).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet(page).getByRole('button', { name: /^Linings/ })).toHaveAccessibleName(
    'Linings 1209.50 3 times, 2 things.',
  );
});

test('without a connection it says so, and can be tried again', async ({ page }) => {
  await page.goto('/');
  await page.route('**/bought', (route) => route.abort());
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'Looking back');
  await expect(sheet(page)).toContainText("Can't reach Orbit");
  await page.unroute('**/bought');
  await pick(page, 'Try again');
  await expect(sheet(page)).toContainText('By what?');
});

test('one that doesn’t last as long as was said can be put right there, and undone', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await bought(page, 'Lint rollers', 'Laundry', [400, 400, 400, 400], 35);
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'Looking back');
  const rollers = sheet(page).getByRole('button', { name: /^Lint rollers/ });
  await expect(rollers).not.toContainText('Lasts');
  await rollers.click();
  await page.waitForTimeout(450);
  await expect(sheet(page).locator('.under').nth(1)).toContainText('lasted about five weeks');
  await page.screenshot({ path: info.outputPath('lasts.png'), animations: 'disabled' });
  await pick(page, 'Go by five weeks');
  await expect(sheet(page)).toContainText('Orbit now goes by five weeks.');
  await expect(rollers).toContainText('Lasts about the five weeks it is set to.');
  await pick(page, 'Undo');
  await expect(rollers).not.toContainText('Lasts');
  await expect(sheet(page).getByRole('button', { name: 'Go by five weeks' })).toBeVisible();
});

test('a Supplier says how long it takes to deliver, and each order how long it took', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object) =>
    expect((await page.request.fetch(`${home}${path}`, { method, data })).ok()).toBe(true);
  const id = randomUUID();
  const DAY = 24 * 60 * 60;
  await send('POST', '/tracked', { id, name: 'Picture hooks', ago: 0 });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  for (const [at, took] of [3, 14, 3].entries()) {
    const [order, came] = [randomUUID(), (60 - at * 20) * DAY];
    await send('POST', `/items/${id}/orders`, { id: order, ago: came + took * DAY });
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: came });
    await send('PUT', `/orders/${order}/facts/supplier`, { value: 'Example Hooks', ago: 0 });
    const value = took > 7 ? 'ranOut' : 'inTime';
    await send('PUT', `/orders/${order}/facts/timing`, { value, ago: 0 });
  }
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'Looking back');
  const thing = sheet(page).getByRole('button', { name: /^Picture hooks/ });
  await expect(thing).toContainText('Ran out first 1 of 3 times.');
  await thing.click();
  await page.waitForTimeout(450);
  await expect(sheet(page).locator('.under').nth(1)).toContainText('ran out first');
  await pick(page, 'Supplier');
  const hooks = sheet(page).getByRole('button', { name: /^Example Hooks/ });
  await expect(hooks).toContainText(
    'Takes about 3 days to arrive, going by 3 deliveries. The longest took two weeks.',
  );
  await hooks.click();
  await page.waitForTimeout(450);
  await expect(sheet(page).locator('.under').nth(1)).toContainText('took two weeks');
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await page.screenshot({ path: info.outputPath('deliveries.png'), animations: 'disabled' });
});

test('a Routine says how regularly it is done, and leads to where that can be put right', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object) =>
    expect((await page.request.fetch(`${home}${path}`, { method, data })).ok()).toBe(true);
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const id = randomUUID();
  await send('POST', '/routines', { id, name: 'Wipe the shelves', ago: 0 });
  await send('PUT', `/routines/${id}/parts/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    every: 10,
    unit: 'day',
    startsOn: day(35),
    ago: 0,
  });
  for (const back of [35, 15]) {
    const ago = back * 24 * 60 * 60;
    await send('POST', `/routines/${id}/done`, { id: randomUUID(), on: day(back), ago });
  }
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'Looking back');
  const shelves = sheet(page).getByRole('button', { name: /^Wipe the shelves/ });
  await expect(shelves).toContainText('Done twice, 2 not confirmed.');
  await shelves.scrollIntoViewIfNeeded();
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await page.screenshot({ path: info.outputPath('routines.png'), animations: 'disabled' });
  await shelves.click();
  await page.waitForTimeout(450);
  await expect(sheet(page)).toContainText('Wipe the shelves so far');
  await expect(sheet(page)).toContainText('Not confirmed');
  await pick(page, 'Close');
  // They have no Supplier or cost, so they are only among things.
  await pick(page, 'Supplier');
  await expect(sheet(page).getByRole('heading', { name: 'Routines' })).toHaveCount(0);
});
