import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { unfold } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** Two taps in one place are taken as one, so each waits. */
async function press(page: Page, name: string, button: string | RegExp) {
  await page.waitForTimeout(450);
  await card(page, name).getByRole('button', { name: button }).click();
}
async function low(page: Page, name: string, more: object = {}) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const id = randomUUID();
  const send = async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${home}${path}`, { method, data: { ago: 0, ...data } });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
  await send('POST', '/items', { id, name, lowId: randomUUID() });
  await send('PUT', `/items/${id}/lead-time`, { days: 7, ...more });
}

test('something that can’t be ordered yet waits, says why, and can be undone', async ({
  page,
}, info) => {
  test.setTimeout(30_000);
  await low(page, 'Rose tea');
  await page.goto('/');
  const own = card(page, 'Rose tea');
  await expect(own).toContainText('order today');
  await press(page, 'Rose tea', /^Change/);
  await press(page, 'Rose tea', /^Can’t order it yet/);
  await expect(own.getByRole('group', { name: 'When can you order it?' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('when.png'), animations: 'disabled' });
  await press(page, 'Rose tea', 'In a few days');
  await expect(own).toContainText('order from');
  await expect(own).toContainText('so you may be without it for about 3 days');
  // Why follows by itself, though the card has moved, and the keyboard goes with it.
  await expect(own.getByRole('group', { name: 'Why?' })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');
  await page.screenshot({ path: info.outputPath('why.png'), animations: 'disabled' });
  await press(page, 'Rose tea', 'Out of stock');
  await expect(own).toContainText('Out of stock. Runs out');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(own.getByRole('button', { name: /^Ordered/ })).toBeVisible();
  await expect(own.getByRole('button', { name: /^Got it/ })).toBeVisible();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(own).toContainText('order today');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(own).toContainText('order today');
});

test('said with no connection it is kept, and it can be ordered after all', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/');
  const own = card(page, 'Rose tea');
  await expect(own).toBeVisible();
  await page.route('**/api/households/**', (route) => route.abort());
  await press(page, 'Rose tea', /^Change/);
  await press(page, 'Rose tea', /^Can’t order it yet/);
  await press(page, 'Rose tea', 'Not sure');
  await expect(own).toContainText('can’t order it yet');
  await expect(own).toContainText('Orbit will ask again');
  await press(page, 'Rose tea', 'Something else');
  await own.getByLabel('Why?').fill('Waiting for the new season');
  await press(page, 'Rose tea', 'Save');
  await expect(own).toContainText('Waiting for the new season.');
  await page.unroute('**/api/households/**');
  await page.reload();
  await unfold(own);
  await expect(own).toContainText('Waiting for the new season.');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await unfold(own);
  await expect(own).toContainText('Waiting for the new season.');
  await press(page, 'Rose tea', /^Change/);
  await press(page, 'Rose tea', /^Can’t order it yet/);
  await press(page, 'Rose tea', 'I can order it now');
  await expect(own).toContainText('order today');
  await expect(own).not.toContainText('Waiting for the new season');
  await press(page, 'Rose tea', /^Got it/);
  await expect(own).toHaveCount(0);
  await page.waitForLoadState('networkidle');
});
