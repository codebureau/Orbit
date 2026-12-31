import { expect, type Page, test } from '@playwright/test';
import { unfold } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);
const press = (page: Page, name: string | RegExp) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const inDays = (days: number) => {
  const day = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return day.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Australia/Sydney',
  });
};
const EMAIL = `Thanks for your order with Example Lamps!
Order date: ${inDays(-2)}
Lamp wicks, unscented, 1 litre   $18.00
Total $24.50
Estimated delivery: ${inDays(9)}`;

async function add(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await press(page, 'Add');
  await press(page, 'Something I buy');
  await press(page, 'Close');
  await wait(page);
}
async function paste(page: Page, text: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await press(page, 'From an order email');
  await sheet(page).getByLabel('Paste the words of the email').fill(text);
  await press(page, 'Read it');
  await wait(page);
}

test('a pasted order email is checked, then recorded in one go, and can be undone', async ({
  page,
}, info) => {
  test.setTimeout(40_000);
  const sent: string[] = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
  await page.goto('/');
  await add(page, 'Lamp wicks');
  await add(page, 'Picture hooks');
  await paste(page, EMAIL);
  await expect(sheet(page).getByRole('heading')).toHaveText('Is this right?');
  await expect(sheet(page).getByRole('button', { name: 'Lamp wicks' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(sheet(page)).toContainText('Lamp wicks, unscented, 1 litre');
  for (const said of ['From Example Lamps', 'Cost 24.50', /^Ordered (?!today)/, /^Due /]) {
    await expect(sheet(page).getByRole('button', { name: said })).toBeVisible();
  }
  await page.screenshot({ path: info.outputPath('check.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // Something it got wrong is put right first.
  await press(page, 'Cost 24.50');
  await sheet(page).getByLabel('What did it cost?').fill('23');
  await press(page, 'Save');
  await wait(page);
  await press(page, 'Ordered');
  await expect(page.getByText('Ordered: Lamp wicks')).toBeVisible();
  const oil = card(page, 'Lamp wicks');
  await expect(oil).toContainText('should arrive');
  await unfold(oil);
  await expect(oil).toContainText('from Example Lamps');
  await expect(oil).not.toContainText('Ordered today');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await unfold(oil);
  await expect(oil).toContainText('from Example Lamps');
  await expect(oil).not.toContainText('Ordered today');
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  // The words of the email never leave.
  expect(sent.filter((one) => /unscented|Thanks for/.test(one))).toEqual([]);

  // Again, as when it is sent: it adds to the same order.
  await paste(page, `Your Example Lamps parcel: Lamp wicks\nArriving ${inDays(4)}`);
  await expect(sheet(page)).toContainText('already on the way');
  await press(page, 'Save');
  await expect(page.getByText('Saved: Lamp wicks')).toBeVisible();
  await expect(oil).toHaveCount(1);
  await wait(page);
  const before = await oil.textContent();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(oil).not.toHaveText(before ?? '');
  await expect(oil).toContainText('from Example Lamps');

  // Another email doesn't replace what is known, unless someone does so here.
  await wait(page);
  await paste(page, 'Your order from Example Couriers\nLamp wicks\nTotal $99.00');
  await expect(sheet(page).getByRole('button', { name: 'From Example Lamps' })).toBeVisible();
  await expect(sheet(page).getByRole('button', { name: 'Cost 23.00' })).toBeVisible();
  await press(page, 'Cost 23.00');
  await sheet(page).getByLabel('What did it cost?').fill('21');
  await sheet(page).locator('form').getByRole('button', { name: 'Save' }).click();
  await wait(page);
  await expect(sheet(page).getByRole('button', { name: 'Cost 21.00' })).toBeVisible();
  await press(page, 'Save');
  await expect(sheet(page)).toHaveCount(0);
  await expect(oil).toContainText('from Example Lamps');
  await paste(page, 'Lamp wicks');
  await expect(sheet(page).getByRole('button', { name: 'Cost 21.00' })).toBeVisible();
  await press(page, 'Close');
});

test('undoing a new one takes the order away', async ({ page }) => {
  await page.goto('/');
  await paste(page, EMAIL.replace('Lamp wicks', 'Picture hooks'));
  await press(page, 'Ordered');
  await expect(card(page, 'Picture hooks')).toContainText('should arrive');
  await wait(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Picture hooks')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(card(page, 'Lamp wicks')).toBeVisible();
  await expect(card(page, 'Picture hooks')).toHaveCount(0);
});

test('what it can’t tell is asked, and a cost for several things is left out', async ({
  page,
}, info) => {
  await page.goto('/');
  await paste(page, 'Thank you for your order. Total $30.00');
  await expect(sheet(page)).toContainText('couldn’t tell what this is for');
  await expect(sheet(page).getByRole('button', { name: 'Ordered', exact: true })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('asked.png'), animations: 'disabled' });
  await press(page, 'Picture hooks');
  await expect(sheet(page).getByRole('button', { name: 'Cost 30.00' })).toBeVisible();
  await press(page, 'Lamp wicks');
  await expect(sheet(page).getByRole('button', { name: 'Cost 30.00' })).toHaveCount(0);
  await expect(sheet(page)).toContainText('covers more than one thing');
});

test('a cancelled order is not read, and choosing something else keeps your place', async ({
  page,
}) => {
  await page.goto('/');
  await paste(page, `Your order has been cancelled\n${EMAIL}`);
  await expect(sheet(page)).toContainText('cancelled or refunded');
  await expect(sheet(page).getByRole('button', { name: 'Cost 24.50' })).toHaveCount(0);
  await expect(sheet(page).getByRole('button', { name: 'Ordered', exact: true })).toBeDisabled();
  await press(page, 'Close');
  await wait(page);

  await paste(page, EMAIL);
  await press(page, 'Something else');
  const chosen = sheet(page).getByRole('button', { name: 'Lamp wicks', exact: true });
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  await expect(chosen).not.toBeFocused();
  await expect(sheet(page).locator('.choices button:focus')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('words shared from another app open it, even with no connection', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 20));
  });
  const target = await page.evaluate(
    async () => (await (await fetch('/manifest.webmanifest')).json()).share_target,
  );
  await context.setOffline(true);
  const share = (text: string) =>
    page.evaluate(
      ({ action, method, enctype, params, words }) => {
        const form = Object.assign(document.createElement('form'), { action, method, enctype });
        const field = Object.assign(document.createElement('textarea'), {
          name: params.text,
          value: words,
        });
        form.append(field);
        document.body.append(form);
        form.submit();
      },
      { ...target, words: text },
    );
  await share(EMAIL.replace('Lamp wicks', 'Picture hooks'));
  await expect(sheet(page).getByRole('heading')).toHaveText('Is this right?');
  await expect(sheet(page)).toContainText('Picture hooks, unscented');
  expect(new URL(page.url()).search).toBe('');
  expect(await page.evaluate(() => caches.has('orbit-shared'))).toBe(false);
  await press(page, 'Ordered');
  await expect(card(page, 'Picture hooks')).toContainText('Not sent yet');
  await page.reload();
  await expect(card(page, 'Picture hooks')).toContainText('should arrive');
  await expect(sheet(page)).toHaveCount(0);
  await context.setOffline(false);
  await expect(card(page, 'Picture hooks')).not.toContainText('Not sent yet', { timeout: 8000 });
});

test('words shared when nobody is signed in are not kept', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/');
  await page.evaluate(async (words) => {
    const cache = await caches.open('orbit-shared');
    await cache.put('/shared', new Response(words));
  }, EMAIL);
  await page.goto('/?shared');
  await expect.poll(() => page.evaluate(() => caches.has('orbit-shared'))).toBe(false);
  await context.close();
});
