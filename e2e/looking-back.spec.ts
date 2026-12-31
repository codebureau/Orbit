import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = async (page: Page, name: string | RegExp) => {
  await sheet(page).getByRole('button', { name, exact: true }).click();
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
};

/** Ordered now, and what each cost. */
async function bought(page: Page, name: string, topic: string, prices: (number | null)[]) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object) =>
    expect((await page.request.fetch(`${home}${path}`, { method, data })).ok()).toBe(true);
  const id = randomUUID();
  await send('POST', '/tracked', { id, name, ago: 0 });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  await send('PUT', `/items/${id}/answers/topic`, { value: topic, ago: 0 });
  for (const price of prices) {
    const order = randomUUID();
    await send('POST', `/items/${id}/orders`, { id: order, ago: 0 });
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: 0 });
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
  await expect(liners).toHaveText('Drawer liners700.00Twice. 1 with no cost given.');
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
  await expect(sheet(page).getByRole('button', { name: /^Linings/ })).toHaveText(
    'Linings1209.503 times, 2 things.',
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
