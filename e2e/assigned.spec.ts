import { randomUUID } from 'node:crypto';
import { type Browser, devices, expect, type Page, type TestInfo, test } from '@playwright/test';
import { ask, line, unfold } from './facts.ts';

// They invite the same Person to the same Household.
test.describe.configure({ mode: 'default', timeout: 30_000 });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');
/** Two taps in one place are taken as one, so each waits. */
const pause = (page: Page) => page.waitForTimeout(450);
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const homeOf = async (page: Page) => {
  const { households } = await (await page.request.get('/api/session')).json();
  return `/api/households/${households[0].id}`;
};
async function send(page: Page, method: string, path: string, data: object) {
  const url = `${await homeOf(page)}${path}`;
  const reply = await page.request.fetch(url, { method, data: { ago: 0, ...data } });
  expect(reply.ok(), await reply.text()).toBe(true);
  return reply.json();
}
async function low(page: Page, name: string): Promise<string> {
  const id = randomUUID();
  await send(page, 'POST', '/items', { id, name, lowId: randomUUID() });
  await send(page, 'PUT', `/items/${id}/lead-time`, { days: 7 });
  return id;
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
const todayThere = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
/** From its card. */
async function assign(page: Page, name: string, who: string, often = 'Every time') {
  await pause(page);
  // Undo leaves it open, as it was.
  const change = card(page, name).getByRole('button', { name: `Change: ${name}` });
  if (await change.isVisible()) await change.click();
  await pause(page);
  await card(page, name)
    .getByRole('button', { name: /^Who does it/ })
    .click();
  await pause(page);
  await card(page, name)
    .getByRole('group', { name: 'Who does it?' })
    .getByRole('button', { name: who, exact: true })
    .click();
  await pause(page);
  await card(page, name).getByRole('button', { name: often, exact: true }).click();
}

test.afterEach(async ({ page }) => {
  // The other tests are for Alex alone, with nothing to do.
  const home = await homeOf(page);
  const { people } = await (await page.request.get(`${home}/people`)).json();
  for (const { id, name } of people) {
    if (name !== 'Alex') await page.request.delete(`${home}/people/${id}`);
  }
  const headers = { 'orbit-answer': 'everything' };
  const { items, routines } = await (await page.request.get(`${home}/items`, { headers })).json();
  for (const { id } of items) await send(page, 'PUT', `/items/${id}/removed`, {});
  for (const { id } of routines) await send(page, 'PUT', `/routines/${id}/removed`, {});
});

test('nothing about who does it shows while there is only one Person', async ({ page }) => {
  await low(page, 'Rolling pin');
  await page.goto('/');
  await card(page, 'Rolling pin').getByRole('button', { name: 'Change: Rolling pin' }).click();
  await expect(card(page, 'Rolling pin').getByRole('button', { name: /Note|note/ })).toBeVisible();
  await expect(page.getByText('Who does it')).toHaveCount(0);
  await pause(page);
  await page.getByRole('button', { name: 'Alex', exact: true }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Settings' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Dark', exact: true })).toBeVisible();
  await expect(sheet(page).getByRole('button', { name: 'Tell me', exact: true })).toHaveCount(0);
});

test('given to someone, it waits with theirs and stops counting', async ({
  page,
  browser,
}, info) => {
  await low(page, 'Rolling pin');
  await low(page, 'Oven glove');
  const phone = await samsPhone(page, browser, info);
  await page.goto('/');
  await expect(heading(page)).toHaveText('Two things need you');
  await assign(page, 'Rolling pin', 'Sam');
  await expect(page.getByText('Rolling pin: Sam is doing this')).toBeVisible();
  await expect(heading(page)).toHaveText('One thing needs you');
  const theirs = page.getByRole('heading', { name: 'Sam is doing', exact: true });
  await expect(theirs).toBeVisible();
  const top = async (what: ReturnType<typeof card>) => (await what.boundingBox())?.y ?? 0;
  expect(await top(card(page, 'Oven glove'))).toBeLessThan(await top(theirs));
  expect(await top(theirs)).toBeLessThan(await top(card(page, 'Rolling pin')));
  await expect(card(page, 'Rolling pin').locator('.whose')).toHaveText('Sam');
  await page.screenshot({ path: info.outputPath('theirs.png'), animations: 'disabled' });
  // The same among the planets.
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Rolling pin: .*, to buy, Sam$/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('sky.png'), animations: 'disabled' });
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  const who = card(page, 'Rolling pin').locator('.whose');
  await who.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('big.png'), animations: 'disabled' });
  // All of a short name is on one line.
  const lines = await who.evaluate((e) => {
    const all = document.createRange();
    all.selectNodeContents(e);
    return all.getClientRects().length;
  });
  expect(lines).toBe(1);
  // A long one breaks rather than pushing the card off the screen.
  const wide = await who.evaluate((e) => {
    const was = e.textContent;
    e.textContent = 'Samantha-Jane Wolverhampton';
    const width = document.documentElement.scrollWidth;
    e.textContent = was;
    return width;
  });
  expect(wide).toBeLessThanOrEqual(320);
  await page.evaluate(() => document.querySelector('style:last-of-type')?.remove());

  // Sam sees it as theirs, and still has what is for anyone.
  await phone.reload();
  await expect(heading(phone)).toHaveText('Two things need you');
  await expect(card(phone, 'Rolling pin').locator('.whose')).toHaveText('You');
  await expect(card(phone, 'Oven glove').locator('.whose')).toHaveCount(0);

  // Put back, it is where it was.
  await pause(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(heading(page)).toHaveText('Two things need you');
  await expect(theirs).toHaveCount(0);

  // Anyone can still deal with what someone else is doing.
  await assign(page, 'Rolling pin', 'Sam');
  await pause(page);
  await unfold(card(page, 'Rolling pin'));
  await card(page, 'Rolling pin').getByRole('button', { name: 'Got it: Rolling pin' }).click();
  await expect(card(page, 'Rolling pin')).toHaveCount(0);
  await expect(page.getByText('Got Rolling pin')).toBeVisible();
  await phone.context().close();
});

test('said in its panel, with who hears on its last day, even with no connection', async ({
  page,
  browser,
  context,
}, info) => {
  await low(page, 'Rolling pin');
  const phone = await samsPhone(page, browser, info);
  await page.goto('/');
  await expect(card(page, 'Rolling pin')).toBeVisible();
  await context.setOffline(true);
  await pause(page);
  await page.getByRole('button', { name: 'Edit: Rolling pin' }).click();
  await ask(page, /^Who does it/);
  await sheet(page).getByRole('button', { name: 'Sam', exact: true }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Every time', exact: true }).click();
  await expect(await line(page, /^Done by/)).toContainText('Sam');
  await expect(await line(page, /^Told on its last day/)).toContainText('Everyone');
  await ask(page, /^Told on its last day/);
  await page.screenshot({ path: info.outputPath('panel.png'), animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Only Sam', exact: true }).click();
  await expect(await line(page, /^Told on its last day/)).toContainText('Only Sam');
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).click();
  await context.setOffline(false);
  await expect
    .poll(async () => {
      await phone.reload();
      return card(phone, 'Rolling pin').locator('.whose').allTextContents();
    })
    .toEqual(['You']);

  await pause(page);
  await page
    .getByRole('button', { name: /^Everything/ })
    .first()
    .click();
  await expect(sheet(page).getByRole('button', { name: /^Rolling pin/ })).toContainText('Sam');
  await page.screenshot({ path: info.outputPath('everything.png'), animations: 'disabled' });
  await pause(page);
  await sheet(page)
    .getByRole('button', { name: /Compact/ })
    .click();
  await expect(sheet(page).getByRole('button', { name: /^Rolling pin/ })).toContainText('Sam');
  await page.screenshot({ path: info.outputPath('compact.png'), animations: 'disabled' });
  await phone.context().close();
});

test('a Routine is given with what it uses, and Done is still there for anyone', async ({
  page,
  browser,
}, info) => {
  const [routine, itemId] = [randomUUID(), randomUUID()];
  await send(page, 'POST', '/routines', { id: routine, name: 'Fern feeding' });
  const today = todayThere();
  await send(page, 'PUT', `/routines/${routine}/parts/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: today,
  });
  await send(page, 'POST', '/tracked', { id: itemId, name: 'Fern food' });
  await send(page, 'PUT', `/routines/${routine}/portions/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    itemId,
    halves: 2,
  });
  const phone = await samsPhone(page, browser, info);
  await page.goto('/');
  await assign(page, 'Fern feeding', 'Sam');
  await expect(page.getByRole('heading', { name: 'Sam is doing', exact: true })).toBeVisible();
  await expect(heading(page)).toHaveText('Nothing needs you yet');
  // Both halves, from whichever it was said.
  await pause(page);
  await page
    .getByRole('button', { name: /^Everything/ })
    .first()
    .click();
  await expect(sheet(page).getByRole('button', { name: /^Fern feeding/ })).toContainText('Sam');
  await expect(sheet(page).getByRole('button', { name: /^Fern food/ })).toContainText('Sam');
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).click();
  await pause(page);
  await unfold(card(page, 'Fern feeding'));
  await card(page, 'Fern feeding').getByRole('button', { name: 'Done: Fern feeding' }).click();
  await expect(card(page, 'Fern feeding')).toHaveCount(0);
  await phone.context().close();
});

test('each Person chooses what to hear of other people', async ({ page, browser }, info) => {
  const phone = await samsPhone(page, browser, info);
  await page.goto('/');
  await page.getByRole('button', { name: 'Alex', exact: true }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Settings' }).click();
  const choice = (name: string) => sheet(page).getByRole('button', { name, exact: true });
  const [given, dealt, last] = [
    choice('Gives me something to do'),
    choice('Deals with what needed me'),
    choice('Leaves something to its last day'),
  ];
  for (const one of [given, dealt, last]) await expect(one).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 320, height: 720 });
  await pause(page);
  await dealt.click();
  await expect(dealt).toHaveAttribute('aria-pressed', 'false');
  await pause(page);
  await last.click();
  await expect(last).toHaveAttribute('aria-pressed', 'false');
  await expect(given).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: info.outputPath('settings.png'), animations: 'disabled' });
  // Only Alex's.
  const session = await (await phone.request.get('/api/session')).json();
  expect(session.households[0]).toMatchObject({ hearsOthers: true, hearsDealt: true });
  const own = await (await page.request.get('/api/session')).json();
  expect(own.households[0]).toMatchObject({
    hearsGiven: true,
    hearsDealt: false,
    hearsOthers: false,
  });
  await phone.context().close();
});

test('just this once is only for now, and everyone can be told if a Routine isn’t done', async ({
  page,
  browser,
}, info) => {
  await low(page, 'Rolling pin');
  const routine = randomUUID();
  await send(page, 'POST', '/routines', { id: routine, name: 'Fern feeding' });
  await send(page, 'PUT', `/routines/${routine}/parts/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: todayThere(),
  });
  const phone = await samsPhone(page, browser, info);
  await page.goto('/');
  await assign(page, 'Rolling pin', 'Sam', 'Just this once');
  await expect(page.getByText('Rolling pin: Sam, just this once')).toBeVisible();
  await expect(card(page, 'Rolling pin').locator('.whose')).toHaveText('Sam');
  // Back to usual, from the same line.
  await pause(page);
  await unfold(card(page, 'Rolling pin'));
  await card(page, 'Rolling pin').getByRole('button', { name: 'Change: Rolling pin' }).click();
  await pause(page);
  await card(page, 'Rolling pin')
    .getByRole('button', { name: 'Who does it Sam, just this once' })
    .click();
  await page.screenshot({ path: info.outputPath('once.png'), animations: 'disabled' });
  await pause(page);
  await card(page, 'Rolling pin').getByRole('button', { name: 'Back to usual' }).click();
  await expect(card(page, 'Rolling pin').locator('.whose')).toHaveCount(0);

  await pause(page);
  await page.getByRole('button', { name: 'Edit: Fern feeding' }).click();
  await ask(page, /^Who does it/);
  // The second half of a double tap lands on what took its place.
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Sam', exact: true }).dblclick();
  await expect(sheet(page).getByText('Just this once is for today.')).toBeVisible();
  await expect(sheet(page).locator('div:focus')).toContainText('Just this once is for today.');
  await page.screenshot({ path: info.outputPath('how-often.png'), animations: 'disabled' });
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Every time', exact: true }).click();
  await ask(page, /^If it isn’t done, everyone is told/);
  await page.screenshot({ path: info.outputPath('tell.png'), animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Another time' }).click();
  // Before its reminder, which is in the 8am summary.
  await sheet(page).getByLabel('What time?').fill('07:30');
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheet(page).getByText('That is no later than its reminder.')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'The day before' }).click();
  await expect(sheet(page).getByText('That is no later than its reminder.')).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'On the day', exact: true }).click();
  await sheet(page).getByLabel('What time?').fill('20:30');
  await pause(page);
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(await line(page, /^If it isn’t done, everyone is told/)).toContainText(
    '8:30pm on the day',
  );
  await page.screenshot({ path: info.outputPath('told.png'), animations: 'disabled' });
  await phone.context().close();
});
