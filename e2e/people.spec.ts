import { type Browser, devices, expect, type Page, type TestInfo, test } from '@playwright/test';

// They invite the same Person to the same Household.
// Each uses two phones, with a pause before every tap.
test.describe.configure({ mode: 'default', timeout: 20_000 });

const sheet = (page: Page) => page.getByRole('dialog');
const tap = async (page: Page, name: string) => {
  // Two taps in one place are taken as one.
  await page.waitForTimeout(450);
  await sheet(page).getByRole('button', { name, exact: true }).click();
};
const person = (page: Page, name: string) => sheet(page).getByRole('region', { name, exact: true });

async function openPeople(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click();
  await tap(page, 'People in Sample House');
  await expect(sheet(page)).toHaveAccessibleName('People in Sample House');
}

async function otherPhone(browser: Browser, info: TestInfo): Promise<Page> {
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    baseURL: info.project.use.baseURL,
    timezoneId: 'Australia/Sydney',
    storageState: { cookies: [], origins: [] },
  });
  return context.newPage();
}

async function invite(page: Page, name: string): Promise<string> {
  await tap(page, 'Invite someone');
  await sheet(page).getByLabel('What are they called?').fill(name);
  await tap(page, 'Invite');
  await expect(sheet(page)).toHaveAccessibleName(`${name}’s invitation`);
  return sheet(page).locator('.code').innerText();
}

/** Joins with nothing going wrong. */
async function joined(phone: Page, code: string) {
  await phone.goto(`/#join=${code}`);
  await phone.getByRole('button', { name: 'Join' }).click();
  await expect(phone.getByRole('button', { name: 'Sam', exact: true })).toBeVisible();
}

/** Nothing is wider than the screen, with large text. */
const tooWide = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main, dialog, dialog *')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline')
      .map((e) => `${e.tagName} ${e.className} ${e.scrollWidth}>${e.clientWidth}`),
  );

test.afterEach(async ({ page }) => {
  // The other tests are for Alex alone.
  const { households } = await (await page.request.get('/api/session')).json();
  const base = `/api/households/${households[0].id}`;
  const { people, invited } = await (await page.request.get(`${base}/people`)).json();
  for (const { id, name } of people) {
    if (name !== 'Alex') await page.request.delete(`${base}/people/${id}`);
  }
  for (const { id } of invited) await page.request.delete(`${base}/invitations/${id}`);
});

test('someone invited joins, even if the first answer is lost', async ({ page, browser }, info) => {
  await page.goto('/');
  await openPeople(page, 'Alex');
  await expect(person(page, 'Alex')).toContainText('You. Can invite people');
  const code = await invite(page, 'Sam');
  await expect(sheet(page).getByRole('img', { name: 'Invitation for Sam' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('invitation.png'), animations: 'disabled' });
  await tap(page, 'Close');
  await expect(person(page, 'Sam, invited')).toContainText('Invited, until');

  const phone = await otherPhone(browser, info);
  await phone.goto(`/#join=${code}`);
  await expect(phone.getByRole('heading', { name: 'You’re invited to Orbit' })).toBeVisible();
  await expect(phone.getByLabel('Code')).toHaveValue(code);
  await phone.screenshot({ path: info.outputPath('join.png') });
  // The answer is lost on the way back, though it worked. Trying again is all it takes.
  await phone.route('**/api/devices', async (route) => {
    // Not through the browser, which would keep the cookie.
    await fetch(route.request().url(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: route.request().postData(),
    });
    await route.abort();
  });
  await phone.getByRole('button', { name: 'Join' }).click();
  await expect(phone.getByRole('alert')).toContainText("Can't reach Orbit");
  await phone.unroute('**/api/devices');
  await expect(phone.getByRole('button', { name: 'Join' })).toBeEnabled();
  await phone.waitForTimeout(450);
  await phone.getByRole('button', { name: 'Join' }).click();
  await expect(phone.getByRole('button', { name: 'Sam', exact: true })).toBeVisible();
  await expect(phone.getByRole('dialog')).toHaveCount(0);
  expect(new URL(phone.url()).hash).toBe('');

  await phone.context().close();
});

test('both see what either adds, until one is removed', async ({ page, browser }, info) => {
  await page.goto('/');
  await openPeople(page, 'Alex');
  const phone = await otherPhone(browser, info);
  await joined(phone, await invite(page, 'Sam'));

  // What Sam adds is there for Alex.
  await phone.getByRole('button', { name: 'Running low' }).click();
  await sheet(phone).getByRole('textbox').first().fill('Pepper refill');
  await sheet(phone).getByRole('button', { name: 'Add' }).click();
  await expect(phone.getByText('Pepper refill').first()).toBeVisible();
  await expect
    .poll(() => phone.evaluate(() => JSON.stringify(localStorage).includes('"lowId'))) // Sent.
    .toBe(false);
  await page.reload();
  await expect(page.getByText('Pepper refill').first()).toBeVisible();

  // Sam can't decide who is here, only leave.
  await openPeople(phone, 'Sam');
  await expect(sheet(phone).getByRole('button', { name: 'Invite someone' })).toHaveCount(0);
  await expect(sheet(phone).getByRole('button', { name: 'Change Alex’s' })).toHaveCount(0);
  await tap(phone, 'Change yours');
  await expect(sheet(phone).getByRole('button', { name: 'Leave Sample House' })).toBeVisible();
  await phone.screenshot({ path: info.outputPath('sam.png'), animations: 'disabled' });

  await openPeople(page, 'Alex');
  await tap(page, 'Change Sam’s');
  await tap(page, 'Remove from Sample House');
  await page.screenshot({ path: info.outputPath('remove.png'), animations: 'disabled' });
  await tap(page, 'Keep them');
  await tap(page, 'Remove from Sample House');
  await tap(page, 'Remove Sam');
  await expect(sheet(page).getByRole('status')).toContainText('Sam has been removed');
  await expect(person(page, 'Sam')).toHaveCount(0);

  await phone.reload();
  await expect(phone.getByRole('heading', { name: 'Sign in this device' })).toBeVisible();
  // Nothing of the Household is left on that phone.
  await expect
    .poll(() => phone.evaluate(() => JSON.stringify(localStorage)))
    .not.toContain('Pepper refill');
  await phone.context().close();
});

test('someone else can be left in charge, and then anyone can leave', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  await openPeople(page, 'Alex');
  await tap(page, 'Change yours');
  await tap(page, 'Leave Sample House');
  await tap(page, 'Leave');
  await expect(sheet(page).getByRole('alert')).toContainText('Someone else has to be able to');

  const code = await invite(page, 'Sam');
  const phone = await otherPhone(browser, info);
  // Typed, as when it can't be scanned.
  await phone.goto('/');
  await phone.getByLabel('Code').fill(code.toLowerCase());
  // It worked, but this phone is told otherwise, as when an earlier try's answer was cut off.
  await phone.route('**/api/devices', async (route) => {
    const cookie = (await route.fetch()).headers()['set-cookie'] ?? '';
    await route.fulfill({
      status: 403,
      headers: { 'set-cookie': cookie },
      json: { error: 'wrong_code' },
    });
  });
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.getByRole('button', { name: 'Sam', exact: true })).toBeVisible();

  await tap(page, 'Close');
  await tap(page, 'Change Sam’s');
  await tap(page, 'Yes');
  await expect(person(page, 'Sam')).toContainText('Can invite people');
  await openPeople(phone, 'Sam');
  await expect(sheet(phone).getByRole('button', { name: 'Invite someone' })).toBeVisible();
  await tap(phone, 'Change yours');
  await tap(phone, 'Leave Sample House');
  await tap(phone, 'Leave');
  await expect(phone.getByRole('heading', { name: 'Sign in this device' })).toBeVisible();
  await phone.context().close();
});

test('an invitation can be replaced or cancelled, and is not for a phone in use', async ({
  page,
}, info) => {
  await page.goto('/');
  await openPeople(page, 'Alex');
  await tap(page, 'Invite someone');
  await sheet(page).getByLabel('What are they called?').fill('alex');
  await tap(page, 'Invite');
  await expect(sheet(page).getByRole('alert')).toContainText('already has that name');
  await tap(page, 'Close');
  const first = await invite(page, 'Sam');
  await tap(page, 'Close');
  await tap(page, 'New code for Sam');
  await expect(sheet(page)).toHaveAccessibleName('Sam’s invitation');
  const second = await sheet(page).locator('.code').innerText();
  expect(second).not.toBe(first);

  // Narrow, with large text.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  expect(await tooWide(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath('narrow.png'), animations: 'disabled' });
  await tap(page, 'Close');
  await expect(person(page, 'Sam, invited')).toBeVisible();
  await tap(page, 'Change yours');
  expect(await tooWide(page)).toEqual([]);
  await tap(page, 'Cancel Sam’s invitation');
  await expect(person(page, 'Sam, invited')).toHaveCount(0);

  // Alex opens the invitation meant for Sam.
  await page.goto('about:blank');
  await page.goto(`/#join=${second}`);
  await expect(sheet(page)).toHaveAccessibleName('Already signed in');
  await tap(page, 'Close');
  await expect(sheet(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Alex', exact: true })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test('what was never sent is not lost without a word when someone starts again', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  await openPeople(page, 'Alex');
  const phone = await otherPhone(browser, info);
  await joined(phone, await invite(page, 'Sam'));
  await tap(page, 'Close');
  await phone.route('**/api/households/**', (route) => route.abort());
  await phone.getByRole('button', { name: 'Running low' }).click();
  await sheet(phone).getByRole('textbox').first().fill('Star anise');
  await sheet(phone).getByRole('button', { name: 'Add' }).click();
  await expect(phone.getByText('Star anise').first()).toBeVisible();

  await tap(page, 'Change Sam’s');
  await tap(page, 'Remove from Sample House');
  await tap(page, 'Remove Sam');
  await expect(person(page, 'Sam')).toHaveCount(0);
  const code = await invite(page, 'Sam');
  await phone.unroute('**/api/households/**');
  await phone.goto('about:blank');
  await joined(phone, code);
  await expect(sheet(phone)).toHaveAccessibleName('Not everything was sent');
  await expect(sheet(phone)).toContainText('One thing recorded on this phone');
  await phone.screenshot({ path: info.outputPath('unsent.png'), animations: 'disabled' });
  await tap(phone, 'Close');
  expect(await phone.evaluate(() => JSON.stringify(localStorage))).not.toContain('Star anise');
  await phone.context().close();
});

test('leaving works though its answer is lost, and nothing that arrives later is kept', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  await openPeople(page, 'Alex');
  const phone = await otherPhone(browser, info);
  await joined(phone, await invite(page, 'Sam'));
  await openPeople(phone, 'Sam');
  await tap(phone, 'Change yours');
  await tap(phone, 'Leave Sample House');

  // Everything is asked for just before leaving, and answered after.
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const asked = phone.waitForRequest('**/items');
  await phone.route('**/items', async (route) => {
    const reply = await route.fetch();
    await held;
    await route.fulfill({ response: reply });
  });
  await phone.evaluate(() => dispatchEvent(new Event('online')));
  await asked;
  await phone.route('**/people/*', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await tap(phone, 'Leave');
  await expect(sheet(phone).getByRole('alert')).toContainText("Can't reach Orbit");
  await phone.unroute('**/people/*');
  await tap(phone, 'Leave');
  await expect(phone.getByRole('heading', { name: 'Sign in this device' })).toBeVisible();
  const arrived = phone.waitForResponse('**/items');
  answer();
  await (await arrived).finished();
  await phone.waitForTimeout(200);
  expect(await phone.evaluate(() => JSON.stringify(localStorage))).not.toContain('orbit:1:items');
  await phone.context().close();
});
