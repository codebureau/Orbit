import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** Two taps in one place are taken as one, so each waits. */
async function press(page: Page, name: string, button: string | RegExp) {
  await page.waitForTimeout(450);
  await card(page, name).getByRole('button', { name: button }).click();
}
async function make(page: Page, name: string, from: object[] = []) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object = {}) => {
    const reply = await page.request.fetch(`${home}${path}`, { method, data: { ago: 0, ...data } });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
  const id = randomUUID();
  await send('POST', '/tracked', { id, name });
  await send('PUT', `/items/${id}/lead-time`, { days: 3 });
  for (const facts of from) {
    const order = randomUUID();
    await send('POST', `/items/${id}/orders`, { id: order });
    for (const [what, value] of Object.entries(facts)) {
      await send('PUT', `/orders/${order}/facts/${what}`, { value });
    }
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0 });
  }
  return { id, low: () => send('POST', `/items/${id}/running-low`, { id: randomUUID() }) };
}

test('ordering asks one thing at a time, and any of it can be skipped for good', async ({
  page,
}, info) => {
  test.setTimeout(30_000);
  await (await make(page, 'Candle snuffer')).low();
  await page.goto('/');
  const own = card(page, 'Candle snuffer');
  await press(page, 'Candle snuffer', /^Ordered/);
  await expect(own).toContainText('Where is it from?');
  await expect(own.locator('.next')).toBeInViewport();
  await expect(own).not.toContainText('What did it cost?');
  await expect(own).not.toContainText('When did it arrive?');
  await page.screenshot({ path: info.outputPath('from.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await press(page, 'Candle snuffer', /^Skip/);
  await expect(own).toContainText('What did it cost?');
  await expect(own).not.toContainText('Where is it from?');
  // The keyboard goes with it.
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  await press(page, 'Candle snuffer', /^Skip/);
  await expect(own.locator('.next')).toBeHidden();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(own).toBeVisible();
  await expect(own.locator('.next')).toBeHidden();

  // It can still be said, and what is known is all there is to read.
  await press(page, 'Candle snuffer', /^Change/);
  for (const fact of [/^Due/, /^From/, /^Web address/, /^Cost/, /^Usually takes/]) {
    await expect(own.getByRole('button', { name: fact })).toBeVisible();
  }
  await expect(own).not.toContainText('When did it arrive?');
  await page.screenshot({ path: info.outputPath('known.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('a pasted address names where it is from, and is the way back next time', async ({ page }) => {
  test.setTimeout(30_000);
  await make(page, 'Door mat', [{ supplier: 'Example Mats' }]);
  const { low } = await make(page, 'Boot tray');
  await low();
  await page.goto('/');
  const own = card(page, 'Boot tray');
  await press(page, 'Boot tray', /^Ordered/);
  await press(page, 'Boot tray', 'Somewhere else');
  await own.getByLabel('Where is it from?').fill('Example Trays https://trays.example.com/boot');
  await press(page, 'Boot tray', 'Save');
  await expect(own).toContainText('from Example Trays');
  await press(page, 'Boot tray', /^Skip/);
  await press(page, 'Boot tray', /^Arrived/);
  await expect(own).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await low();
  await page.reload();
  const back = own.getByRole('link', { name: /Order from Example Trays/ });
  await expect(back).toHaveAttribute('href', 'https://trays.example.com/boot');
  await expect(back).toHaveAttribute('target', '_blank');
  await expect(back).toHaveAttribute('rel', /noreferrer/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('with many suppliers a few are offered, and the rest are found by typing', async ({
  page,
}) => {
  test.setTimeout(30_000);
  const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((n) => `Example Stall ${n}`);
  await make(
    page,
    'Egg timer',
    names.map((supplier) => ({ supplier })),
  );
  const { low } = await make(page, 'Whisk', [{ supplier: 'Example Whisks' }]);
  await low();
  await page.goto('/');
  await press(page, 'Whisk', /^Ordered/);
  const asked = card(page, 'Whisk').getByRole('group', { name: 'Where is it from?' });
  await expect(asked.getByRole('button').first()).toHaveText('Example Whisks');
  // Four used before, Somewhere else, and From the email.
  await expect(asked.getByRole('button')).toHaveCount(6);
  await press(page, 'Whisk', 'Somewhere else');
  await card(page, 'Whisk').getByLabel('Where is it from?').fill('stall t');
  const found = card(page, 'Whisk').getByRole('group', { name: 'Used before' });
  await expect(found.getByRole('button')).toHaveText(['Example Stall Three', 'Example Stall Two'], {
    useInnerText: true,
  });
  await press(page, 'Whisk', 'Example Stall Two');
  await expect(card(page, 'Whisk')).toContainText('from Example Stall Two');
});

test('the email can answer it all, for the thing just ordered', async ({ page }) => {
  test.setTimeout(30_000);
  await (await make(page, 'Tin opener')).low();
  await page.goto('/');
  await press(page, 'Tin opener', /^Ordered/);
  await press(page, 'Tin opener', 'From the email');
  await sheet(page)
    .getByLabel('Paste the words of the email')
    .fill('Thanks for your order with Example Kitchens!\nTotal $14.00');
  await sheet(page).getByRole('button', { name: 'Read it' }).click();
  await page.waitForTimeout(450);
  // Already said, so it isn't asked.
  await expect(sheet(page).getByRole('button', { name: 'Tin opener' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(sheet(page)).not.toContainText('couldn’t tell');
  await expect(sheet(page).getByRole('button', { name: 'Cost 14.00' })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click();
  const own = card(page, 'Tin opener');
  await expect(own).toContainText('from Example Kitchens');
  await expect(own.locator('.next')).toBeHidden();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(own).not.toContainText('from Example Kitchens');
  await expect(own).toContainText('Where is it from?');
});
