import { expect, type Page, test } from '@playwright/test';
import { unfold } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);
const press = (page: Page, name: string | RegExp) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const inDays = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Australia/Sydney',
  });
const email = (days: number, cost: string) => `From: Example Heaters <hello@example.com>
Hi Alex, your yearly heater service is nearly due.
Reference: HS-204
Due date: ${inDays(days)}
Amount due: $${cost}`;

async function paste(page: Page, text: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await press(page, 'From an email');
  await sheet(page).getByLabel('Paste the words of the email').fill(text);
  await press(page, 'Read it');
  await wait(page);
}

/** Only asked straight away if there is no other service it could be. */
async function call(page: Page, name: string) {
  const isNew = sheet(page).getByRole('button', { name: 'Something new' });
  if (await isNew.count()) await isNew.click();
  await sheet(page).getByLabel('What to call it').fill(name);
}

test('something new that is due is checked, then comes up, and can be undone', async ({
  page,
}, info) => {
  test.setTimeout(30_000);
  const sent: string[] = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
  await page.goto('/');
  await paste(page, email(3, '180.00'));
  await expect(sheet(page).getByRole('heading')).toHaveText('Is this right?');
  for (const said of [/^Due /, 'Cost 180.00', 'With Example Heaters']) {
    await expect(sheet(page).getByRole('button', { name: said })).toBeVisible();
  }
  const go = sheet(page).getByRole('button', { name: 'Remind me', exact: true });
  await expect(go).toBeDisabled();
  await call(page, 'Heater service');
  await press(page, /^It comes round every/);
  await wait(page);
  await press(page, 'A year');
  for (const said of ['It comes round every year', 'The next is counted from the day it was due']) {
    await expect(sheet(page).getByRole('button', { name: said })).toBeVisible();
  }
  await wait(page);
  await page.screenshot({ path: info.outputPath('check.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await go.click();
  const heater = card(page, 'Heater service');
  await expect(page.getByText(/^Heater service: due /)).toBeVisible();
  await expect(heater).toContainText('do it by');
  await expect(heater).toContainText('180.00 this time. With Example Heaters.');
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await wait(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(heater).toHaveCount(0);

  await wait(page);
  await paste(page, email(3, '180.00'));
  await call(page, 'Heater service');
  await go.click();
  await expect(heater).toContainText('180.00 this time');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(heater).toContainText('180.00 this time');
  // The words of the email never leave.
  expect(sent.filter((one) => /HS-204|nearly due/.test(one))).toEqual([]);
});

test('done keeps what it cost, and the next email knows what it is for', async ({ page }, info) => {
  test.setTimeout(30_000);
  await page.goto('/');
  const heater = card(page, 'Heater service');
  await page.getByRole('button', { name: 'Done: Heater service' }).click();
  await expect(page.getByText('Done: Heater service')).toBeVisible();
  // Both are known already, so neither is asked.
  await expect(page.getByText('What did Heater service cost?')).toHaveCount(0);
  await expect(page.getByText('Who was Heater service with?')).toHaveCount(0);
  await wait(page);

  // Only who it is from says what it is for.
  await paste(page, email(5, '205.00').replace('heater service', 'visit'));
  await expect(sheet(page).getByRole('button', { name: 'Heater service' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(sheet(page)).toContainText('Last time it cost 180.00.');
  await page.screenshot({ path: info.outputPath('again.png'), animations: 'disabled' });
  await press(page, 'Remind me');
  await expect(heater).toContainText('205.00 this time, 180.00 last time. With Example Heaters.');
  await page.screenshot({ path: info.outputPath('both.png'), animations: 'disabled' });

  // A newer one replaces it, and Undo brings back all that was said.
  await wait(page);
  await paste(page, email(6, '230.00'));
  await press(page, 'Remind me');
  await expect(heater).toContainText('230.00 this time');
  await wait(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(heater).toContainText('205.00 this time, 180.00 last time. With Example Heaters.');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(heater).toContainText('205.00 this time');

  // Booked keeps both too.
  await wait(page);
  await unfold(heater);
  await heater.getByRole('button', { name: 'Change: Heater service' }).click();
  await wait(page);
  await heater.getByRole('button', { name: /^Booked ahead/ }).click();
  await wait(page);
  await heater.getByRole('button', { name: 'A few days' }).click();
  await wait(page);
  await page.getByRole('button', { name: 'Booked: Heater service' }).click();
  await expect(heater).toContainText('with Example Heaters');
  await expect(heater.getByText('What did it cost?')).toHaveCount(0);
  await wait(page);
  await heater.getByRole('button', { name: 'Change: Heater service' }).click();
  await expect(heater.getByRole('button', { name: 'Cost 205.00' })).toBeVisible();
});

test('one taken for the other can be put right, and a name in use is refused', async ({ page }) => {
  await page.goto('/');
  await paste(page, 'Heater filters, see attached');
  await press(page, 'It says something is due');
  await expect(sheet(page).getByLabel('Which day is it due?')).toBeVisible();
  await expect(sheet(page).getByRole('button', { name: 'Remind me', exact: true })).toBeDisabled();
  await press(page, 'It’s an order or a booking');
  await expect(sheet(page)).toContainText('What is it for?');
  await press(page, 'Close');
  await wait(page);

  // Booked already, so it has its day.
  await paste(page, email(9, '90.00'));
  await expect(sheet(page).getByRole('button', { name: 'Heater service' })).toHaveCount(0);
  await call(page, 'heater service');
  await press(page, 'Remind me');
  await expect(sheet(page).getByRole('alert')).toContainText('already here');
});
