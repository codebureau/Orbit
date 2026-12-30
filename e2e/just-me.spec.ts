import { randomUUID } from 'node:crypto';
import { type Browser, devices, expect, type Page, type TestInfo, test } from '@playwright/test';
import { ask, line } from './facts.ts';

// They invite the same Person to the same Household.
test.describe.configure({ mode: 'default', timeout: 30_000 });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');
const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * 24 * 60 * 60 * 1000),
  );
/** Two taps in one place are taken as one, so each waits. */
const pause = (page: Page) => page.waitForTimeout(450);
const homeOf = async (page: Page) => {
  const { households } = await (await page.request.get('/api/session')).json();
  return `/api/households/${households[0].id}`;
};
async function send(page: Page, method: string, path: string, data: object) {
  const url = `${await homeOf(page)}${path}`;
  const reply = await page.request.fetch(url, { method, data: { ago: 0, ...data } });
  expect(reply.ok(), await reply.text()).toBe(true);
}
/** The same Household, signed in as Sam. */
async function samsPhone(page: Page, browser: Browser, info: TestInfo): Promise<Page> {
  const invitation = await page.request.post(`${await homeOf(page)}/invitations`, {
    data: { name: 'Sam' },
  });
  const { code } = await invitation.json();
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    baseURL: info.project.use.baseURL,
    timezoneId: 'Australia/Sydney',
    storageState: { cookies: [], origins: [] },
  });
  const phone = await context.newPage();
  await phone.goto(`/#join=${code}`);
  await phone.getByRole('button', { name: 'Join' }).click();
  await expect(phone.getByRole('button', { name: 'Sam', exact: true })).toBeVisible();
  return phone;
}
async function openEverything(page: Page) {
  await page.getByRole('button', { name: /^Everything/ }).click();
  await expect(sheet(page)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  // The other tests are for Alex alone, with nothing to do.
  const home = await homeOf(page);
  const { people } = await (await page.request.get(`${home}/people`)).json();
  for (const { id, name } of people) {
    if (name !== 'Alex') await page.request.delete(`${home}/people/${id}`);
  }
  const headers = { 'orbit-answer': 'everything' };
  const all = await (await page.request.get(`${home}/items`, { headers })).json();
  for (const { id } of all.items) await send(page, 'PUT', `/items/${id}/removed`, {});
  for (const { id } of all.routines) await send(page, 'PUT', `/routines/${id}/removed`, {});
});

test('nobody is asked who sees something while there is only one Person', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet(page).getByLabel('Something to keep track of')).toBeVisible();
  await expect(sheet(page).getByText('Who sees it?')).toHaveCount(0);
});

test('added just for one Person, the other never sees it, until it is for everyone', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  const phone = await samsPhone(page, browser, info);
  await page.reload();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Ribbon');
  await sheet(page).getByRole('button', { name: 'Just me' }).click();
  await page.screenshot({ path: info.outputPath('adding.png'), animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Something I buy' }).click();
  await expect(await line(page, /^Seen by/)).toContainText(/just me/i);
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Close' }).click();

  await openEverything(page);
  await expect(sheet(page).getByRole('button', { name: /^Ribbon/ })).toContainText('Just me');
  await page.screenshot({ path: info.outputPath('everything.png'), animations: 'disabled' });
  await phone.reload();
  await expect(phone.getByRole('button', { name: /^Everything/ })).toContainText('0 things');

  await sheet(page)
    .getByRole('button', { name: /^Ribbon/ })
    .click();
  await ask(page, /^Seen by/);
  await expect(sheet(page).getByText('Everyone would also see what has happened')).toBeVisible();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Everyone', exact: true }).click();
  await expect(await line(page, /^Seen by/)).toContainText(/everyone/i);
  await expect
    .poll(async () => {
      await phone.reload();
      return phone.getByRole('button', { name: /^Everything/ }).textContent();
    })
    .toContain('One thing');
  await phone.context().close();
});

test('marked from its panel and shown again from its card, with what goes with it', async ({
  page,
  browser,
}, info) => {
  const [routine, item, lowId] = [randomUUID(), randomUUID(), randomUUID()];
  await page.goto('/');
  await send(page, 'POST', '/items', { id: item, name: 'Lantern oil', lowId });
  await send(page, 'PUT', `/items/${item}/lead-time`, { days: 7 });
  await send(page, 'POST', '/routines', { id: routine, name: 'Lantern filling' });
  await send(page, 'PUT', `/routines/${routine}/parts/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: '2026-01-01',
  });
  await send(page, 'PUT', `/routines/${routine}/portions/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    itemId: item,
    halves: 2,
  });
  const phone = await samsPhone(page, browser, info);
  await page.reload();
  await page.getByRole('button', { name: 'Edit: Lantern oil' }).click();
  await ask(page, /^Seen by/);
  await expect(sheet(page).getByText('Whoever runs the server')).toBeVisible();
  await expect(sheet(page).getByText('The same goes for Lantern filling.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('asked.png'), animations: 'disabled' });
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Just me', exact: true }).click();
  await expect(await line(page, /^Seen by/)).toContainText(/just me/i);
  // Nobody else can do it, so nobody is asked who does.
  await expect(sheet(page).getByText('Done by')).toHaveCount(0);
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(card(page, 'Lantern oil').locator('.whose')).toHaveText('Just me');
  await phone.reload();
  await expect(phone.getByRole('button', { name: /^Everything/ })).toContainText('0 things');

  await pause(page);
  await card(page, 'Lantern oil').getByRole('button', { name: 'Change: Lantern oil' }).click();
  await pause(page);
  await card(page, 'Lantern oil').getByRole('button', { name: 'Who sees it Just me' }).click();
  await expect(
    card(page, 'Lantern oil').getByText('The same goes for Lantern filling.'),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await pause(page);
  await card(page, 'Lantern oil').getByRole('button', { name: 'Everyone', exact: true }).click();
  await expect(page.getByText('Lantern oil: not just you now')).toBeVisible();
  await pause(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Lantern oil').locator('.whose')).toHaveText('Just me');
  await phone.context().close();
});

test('someone leaving can share what only they saw, and has the rest again if they come back', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  const phone = await samsPhone(page, browser, info);
  for (const name of ['Ribbon', 'Foil']) {
    await send(phone, 'POST', '/tracked', { id: randomUUID(), name, justMe: true });
  }
  await phone.setViewportSize({ width: 320, height: 720 });
  await phone.getByRole('button', { name: 'Sam', exact: true }).click();
  await sheet(phone)
    .getByRole('button', { name: /People in/ })
    .click();
  await sheet(phone).getByRole('button', { name: 'Change yours' }).click();
  await sheet(phone).getByRole('button', { name: 'Leave Sample House' }).click();
  const ribbon = sheet(phone).getByRole('button', { name: 'Ribbon' });
  // Nothing is shared unless they say so.
  await expect(ribbon).toHaveAttribute('aria-pressed', 'false');
  await ribbon.click();
  await expect(ribbon).toHaveAttribute('aria-pressed', 'true');
  await sheet(phone).getByText('for 30 days, then deleted').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: info.outputPath('leaving.png'), animations: 'disabled' });

  // One that can't be is named, where it can be seen, and they are still here.
  const taken = randomUUID();
  await send(page, 'POST', '/tracked', { id: taken, name: 'Foil' });
  await phone.addStyleTag({ content: 'html { font-size: 200% }' });
  const foil = sheet(phone).getByRole('button', { name: 'Foil' });
  await foil.click();
  await sheet(phone).getByRole('button', { name: 'Leave', exact: true }).click();
  const alert = sheet(phone).getByRole('alert');
  await expect(alert).toContainText('something called Foil');
  await expect(alert).toBeInViewport();
  await phone.screenshot({ path: info.outputPath('leaving-large.png'), animations: 'disabled' });
  await send(page, 'PUT', `/items/${taken}/removed`, {});
  await foil.click();
  await sheet(phone).getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(phone.getByRole('heading', { name: 'Sign in this device' })).toBeVisible();

  await page.reload();
  await openEverything(page);
  await expect(sheet(page).getByRole('button', { name: /^Ribbon/ })).toBeVisible();
  await expect(sheet(page).getByText('Foil')).toHaveCount(0);

  const invitation = await page.request.post(`${await homeOf(page)}/invitations`, {
    data: { name: 'Sam' },
  });
  await phone.goto('about:blank');
  await phone.goto(`/#join=${(await invitation.json()).code}`);
  await phone.getByRole('button', { name: 'Join' }).click();
  await openEverything(phone);
  await expect(sheet(phone).getByRole('button', { name: /^Foil/ })).toContainText('Just me');
  await phone.context().close();
});

test('removing someone says what goes with them, whether or not there is any', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  const phone = await samsPhone(page, browser, info);
  await page.getByRole('button', { name: 'Alex', exact: true }).click();
  await sheet(page)
    .getByRole('button', { name: /People in/ })
    .click();
  await sheet(page).getByRole('button', { name: 'Change Sam’s' }).click();
  await sheet(page).getByRole('button', { name: 'Remove from Sample House' }).click();
  await expect(sheet(page).getByText('Anything they marked Just me')).toBeVisible();
  await expect(sheet(page).getByText('Share any of these')).toHaveCount(0);
  await sheet(page).getByText('for 30 days, then deleted').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('removing.png'), animations: 'disabled' });
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  await sheet(page).getByText('for 30 days, then deleted').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('removing-large.png'), animations: 'disabled' });
  await phone.context().close();
});

test('it stays just for one Person, whatever everyone sees of the same name', async ({
  page,
  browser,
}, info) => {
  await page.addInitScript(() => Object.assign(globalThis, { BarcodeDetector: undefined }));
  await page.goto('/');
  const phone = await samsPhone(page, browser, info);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Everything/ })).toContainText('0 things');
  // This phone hasn't heard of what Sam adds.
  await send(phone, 'POST', '/tracked', { id: randomUUID(), name: 'Ribbon' });
  await send(phone, 'POST', '/routines', { id: randomUUID(), name: 'Ribbon' });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Ribbon');
  await sheet(page).getByRole('button', { name: 'Just me' }).click();
  await sheet(page).getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Something I buy' }).click();
  await expect(sheet(page).getByText('Is it for something done on set days?')).toBeVisible();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Something new' }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Always the same' }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Every month' }).click();
  await sheet(page).getByLabel('When is it next?').fill(day(20));
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Close' }).click();

  await openEverything(page);
  const all = sheet(page).getByRole('button', { name: /^Ribbon/ });
  await expect(all).toHaveCount(4);
  await expect(all.filter({ hasText: 'Just me' })).toHaveCount(2);
  await sheet(page).getByRole('button', { name: 'Close' }).click();

  // Said before the barcode is, it still goes for what that turns out to be.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Just me' }).click();
  await sheet(page).getByRole('button', { name: 'Scan a barcode' }).click();
  await sheet(page).getByLabel('The number under the bars').fill('2000000000046');
  await sheet(page).getByRole('button', { name: 'Use it' }).click();
  await sheet(page)
    .getByLabel(/What is it|Something else/)
    .fill('Foil');
  await sheet(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(await line(page, /^Seen by/)).toContainText(/just me/i);

  // Said by its barcode or picked, it is the one just for them that is running low.
  await send(phone, 'POST', '/tracked', { id: randomUUID(), name: 'Foil' });
  await page.reload();
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await expect(sheet(page).getByRole('button', { name: 'Foil', exact: true })).toBeVisible();
  await expect(sheet(page).getByRole('button', { name: 'Foil · Just me' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('low.png'), animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Scan a barcode' }).click();
  await sheet(page).getByLabel('The number under the bars').fill('2000000000046');
  await sheet(page).getByRole('button', { name: 'Use it' }).click();
  await expect(card(page, 'Foil').locator('.whose')).toHaveText('Just me');

  const headers = { 'orbit-answer': 'everything' };
  const seen = await phone.request.get(`${await homeOf(phone)}/items`, { headers });
  const { items, routines } = await seen.json();
  expect(items).toMatchObject([
    { name: 'Foil', low: null },
    { name: 'Ribbon', kind: null },
  ]);
  expect(routines).toMatchObject([{ name: 'Ribbon', parts: [] }]);
  await phone.context().close();
});

test('someone who can only use things can change and remove what only they see', async ({
  page,
  browser,
}, info) => {
  const [lamp, glass] = [randomUUID(), randomUUID()];
  await page.goto('/');
  for (const id of [lamp, glass]) {
    await send(page, 'POST', '/tracked', {
      id,
      name: id === lamp ? 'Lamp wicks' : 'Lantern glass',
    });
    await send(page, 'PUT', `/items/${id}/answers/kind`, { value: 'buy' });
    await send(page, 'POST', `/items/${id}/running-low`, { id: randomUUID() });
  }
  const phone = await samsPhone(page, browser, info);
  await phone.setViewportSize({ width: 320, height: 720 });
  const ribbon = randomUUID();
  await send(phone, 'POST', '/tracked', { id: ribbon, name: 'Ribbon', justMe: true });
  await send(phone, 'PUT', `/items/${ribbon}/answers/kind`, { value: 'buy' });
  await send(phone, 'POST', `/items/${ribbon}/running-low`, { id: randomUUID() });
  const { people } = await (await page.request.get(`${await homeOf(page)}/people`)).json();
  const { id } = people.find(({ name }: { name: string }) => name === 'Sam');
  await send(page, 'PUT', `/people/${id}/can-change`, { value: false });
  await phone.reload();

  // Only on their own is there anything to change.
  await expect(phone.getByRole('button', { name: /^Edit:/ })).toHaveCount(1);
  await expect(card(phone, 'Lamp wicks')).toBeVisible();
  await expect(phone.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await phone.getByRole('button', { name: 'Edit: Ribbon' }).click();
  await ask(phone, /^Seen by/);
  await expect(sheet(phone).getByText('can’t show it to everyone')).toBeVisible();
  await phone.screenshot({ path: info.outputPath('own.png'), animations: 'disabled' });
  await pause(phone);
  await ask(phone, /^It is for|what it is for/i);
  await expect(sheet(phone).getByText('Is it for something done on set days?')).toBeVisible();
  await expect(sheet(phone).getByRole('button', { name: 'Something new' })).toHaveCount(0);
  await pause(phone);
  await sheet(phone).getByRole('button', { name: 'Remove' }).click();
  await expect(card(phone, 'Ribbon')).toHaveCount(0);
  await pause(phone);
  await phone.getByRole('button', { name: 'Undo' }).click();
  await expect(card(phone, 'Ribbon')).toBeVisible();
  const kept = await (await phone.request.get(`${await homeOf(phone)}/items`)).json();
  expect(kept.map(({ name }: { name: string }) => name)).toContain('Ribbon');
  await phone.context().close();
});

test('something someone else has used stays with everyone, and says why', async ({
  page,
  browser,
}, info) => {
  const item = randomUUID();
  await page.goto('/');
  await send(page, 'POST', '/tracked', { id: item, name: 'Lantern glass' });
  await send(page, 'PUT', `/items/${item}/answers/kind`, { value: 'buy' });
  const phone = await samsPhone(page, browser, info);
  await send(phone, 'POST', `/items/${item}/running-low`, { id: randomUUID() });
  await page.reload();
  await page.getByRole('button', { name: 'Edit: Lantern glass' }).click();
  await ask(page, /^Seen by/);
  await expect(sheet(page).getByText('someone else has done or said something')).toBeVisible();
  await page.screenshot({ path: info.outputPath('stays.png'), animations: 'disabled' });
  await expect(sheet(page).getByRole('button', { name: 'Just me', exact: true })).toHaveCount(0);
  await phone.context().close();
});
