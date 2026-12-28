import { expect, type Page, test } from '@playwright/test';

test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });
test.setTimeout(20_000);

const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * 864e5),
  );
const happened = (page: Page, words: string) =>
  sheet(page).locator('.happened').filter({ hasText: words });
const change = (page: Page, words: string) =>
  happened(page, words)
    .getByRole('button', { name: /^Change/ })
    .first()
    .click();

/** As another phone would, without this page knowing. */
async function api(page: Page) {
  const session = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${session.households[0].id}`;
  return async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${home}${path}`, { method, data });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
}
async function track(page: Page, name: string) {
  const send = await api(page);
  const id = crypto.randomUUID();
  await send('POST', '/tracked', { id, name, ago: 0 });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  await send('PUT', `/items/${id}/answers/orderLasts`, { value: 35, ago: 0 });
  return { id, send };
}
async function history(page: Page, name?: string) {
  await page.getByRole('button', { name: 'Everything' }).click();
  if (name)
    await sheet(page)
      .getByRole('button', { name: new RegExp(`^${name}`) })
      .click();
  await pick(page, 'What has happened');
  await expect(sheet(page)).not.toContainText('Looking');
}

test('correcting the day it was ordered keeps an arrival said on another phone meanwhile', async ({
  page,
}) => {
  const { id, send } = await track(page, 'Tea A');
  const order = crypto.randomUUID();
  await send('POST', `/items/${id}/orders`, { id: order, ago: 3 * 86400 });
  await page.goto('/');
  await history(page, 'Tea A');
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 1, ago: 0 });
  await change(page, 'Ordered');
  await sheet(page)
    .getByRole('button', { name: /^Ordered / })
    .click();
  await sheet(page).getByLabel('When was it ordered?').fill(day(-4));
  await pick(page, 'Save');
  await expect(sheet(page)).toContainText('Corrected by Alex.');
  await page.waitForTimeout(500);
  await expect(sheet(page)).not.toContainText('nobody was sure');
});

test('a refused correction says so where it can be seen, not Put right', async ({ page }, info) => {
  const { id, send } = await track(page, 'Tea B');
  await send('PUT', `/items/${id}/removed`, { ago: 0 });
  await page.goto('/');
  await history(page);
  await track(page, 'tea b');
  await change(page, 'Tea B: removed');
  await pick(page, 'Bring it back');
  await page.screenshot({ path: info.outputPath('refused.png') });
  await expect(sheet(page)).not.toContainText('Put right.');
  await expect(sheet(page)).toContainText('Something else already has that name');
});

test('a correction made without a connection doesn’t say it is done, and is sent later', async ({
  page,
}, info) => {
  const { id, send } = await track(page, 'Tea C');
  await send('POST', `/items/${id}/running-low`, { id: crypto.randomUUID(), ago: 0 });
  await page.goto('/');
  await history(page, 'Tea C');
  await page.route('**/api/households/**', (route) => route.abort());
  await change(page, 'Running low');
  await pick(page, 'This didn’t happen');
  await expect(sheet(page)).toContainText("Can't reach Orbit");
  await page.screenshot({ path: info.outputPath('offline.png') });
  await expect(sheet(page)).toContainText('This will be sent');
  await page.unroute('**/api/households/**');
  await pick(page, 'Try again');
  await page.waitForTimeout(500);
  await expect(happened(page, 'Running low')).toHaveCount(0);
});

test('by keyboard, the place isn’t lost after putting something right', async ({ page }) => {
  const { id, send } = await track(page, 'Tea D');
  await send('POST', `/items/${id}/running-low`, { id: crypto.randomUUID(), ago: 0 });
  await page.goto('/');
  await history(page, 'Tea D');
  const button = happened(page, 'Running low').getByRole('button', { name: /^Change/ });
  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toContainText('Put right.');
  const active = () =>
    page.evaluate(
      () =>
        `${document.activeElement?.tagName} ${document.activeElement?.textContent?.slice(0, 20)}`,
    );
  expect(await active()).not.toContain('BODY');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
});

test('a double tap does one thing', async ({ page }) => {
  const { id, send } = await track(page, 'Tea E');
  for (let n = 0; n < 4; n += 1)
    await send('POST', `/items/${id}/supply`, { id: crypto.randomUUID(), days: 10 + n, ago: 0 });
  await page.goto('/');
  await history(page, 'Tea E');
  await change(page, 'Said to last');
  const button = sheet(page).getByRole('button', { name: 'This didn’t happen' });
  await button.dblclick();
  await page.waitForTimeout(600);
  await expect(happened(page, 'Said to last')).toHaveCount(3);
  const undo = sheet(page).getByRole('button', { name: 'Undo' });
  await undo.dblclick();
  await page.waitForTimeout(600);
  await expect(happened(page, 'Said to last')).toHaveCount(4);
});

for (const scale of [100, 200]) {
  test(`it fits at 320 px with ${scale}% text`, async ({ page }, info) => {
    const { id, send } = await track(page, `Extraordinarily absorbent litter ${scale}`);
    const order = crypto.randomUUID();
    await send('POST', `/items/${id}/orders`, { id: order, ago: 3 * 86400 });
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 1, ago: 0 });
    await page.goto('/');
    // Wide letters, as some phones have.
    await page.addStyleTag({
      content: `html { font-size: ${scale}% !important } :root, :root * { font-family: Verdana, 'DejaVu Sans' !important }`,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await history(page, `Extraordinarily absorbent litter ${scale}`);
    await change(page, 'Arrived');
    await page.screenshot({ path: info.outputPath('fits.png') });
    for (const box of await sheet(page).locator('input, button').all()) {
      const { x = 0, width = 0 } = (await box.boundingBox()) ?? {};
      expect(x + width, await box.innerText()).toBeLessThanOrEqual(320);
    }
    expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  });
}

test('a slow answer from before a correction doesn’t replace the one after it', async ({
  page,
}) => {
  const { id, send } = await track(page, 'Tea G');
  await send('POST', `/items/${id}/running-low`, { id: crypto.randomUUID(), ago: 0 });
  await page.goto('/');
  await history(page, 'Tea G');
  let first = true;
  await page.route('**/history*', async (route) => {
    const slow = first;
    first = false;
    const response = await route.fetch();
    if (slow) await new Promise((done) => setTimeout(done, 1500));
    await route.fulfill({ response });
  });
  // The phone asks as soon as it is tapped, before the server has the correction.
  await page.route('**/fixes/*', async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.continue();
  });
  await change(page, 'Running low');
  await pick(page, 'This didn’t happen');
  await expect(happened(page, 'Running low')).toHaveCount(0);
  await page.waitForTimeout(2000);
  await expect(happened(page, 'Running low')).toHaveCount(0);
});

test('a rename refused after all says so where it can be seen', async ({ page }) => {
  await track(page, 'Tea J');
  await page.goto('/');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Tea J/ })
    .click();
  await track(page, 'Green tea J');
  await sheet(page)
    .getByRole('button', { name: /^Called/ })
    .click();
  await sheet(page)
    .getByLabel(/called/i)
    .fill('Green tea J');
  await pick(page, 'Save');
  await page.waitForTimeout(600);
  await expect(sheet(page)).toContainText('already has that name');
});

test('an undo that could not be done doesn’t say Undone', async ({ page }) => {
  const { id, send } = await track(page, 'Tea K');
  const order = crypto.randomUUID();
  await send('POST', `/items/${id}/orders`, { id: order, ago: 3 * 86400 });
  await page.goto('/');
  await history(page, 'Tea K');
  await change(page, 'Ordered');
  await sheet(page)
    .getByRole('button', { name: /^Ordered / })
    .click();
  await sheet(page).getByLabel('When was it ordered?').fill(day(-6));
  await pick(page, 'Save');
  await expect(sheet(page)).toContainText('Put right.');
  await send('PUT', `/orders/${order}/arrived`, { daysAgo: 5, ago: 0 });
  await page.waitForTimeout(450);
  await pick(page, 'Undo');
  await expect(sheet(page)).toContainText('That can’t be undone');
  await expect(sheet(page)).toContainText('Corrected by Alex.');
});
