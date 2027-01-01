import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { line, unfold } from './facts.ts';

test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** Two taps in one place are taken as one, so each waits. */
async function press(page: Page, name: string, button: string | RegExp) {
  await page.waitForTimeout(450);
  await card(page, name).getByRole('button', { name: button }).click();
}
async function low(page: Page, name: string) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const id = randomUUID();
  const send = async (method: string, path: string, data: object) =>
    expect((await page.request.fetch(`${home}${path}`, { method, data })).ok()).toBe(true);
  await send('POST', '/items', { id, name, lowId: randomUUID(), ago: 0 });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  await send('PUT', `/items/${id}/lead-time`, { days: 3, ago: 0 });
}

test('having run out is one tap, can be undone, and isn’t asked again once it comes', async ({
  page,
}, info) => {
  test.setTimeout(30_000);
  await low(page, 'Lamp shade');
  await page.goto('/');
  const own = card(page, 'Lamp shade');
  await press(page, 'Lamp shade', /^Change/);
  await page.screenshot({ path: info.outputPath('lines.png'), animations: 'disabled' });
  await press(page, 'Lamp shade', /^It has run out/);
  await expect(own).toContainText('Lamp shade: ran out today');
  await page.screenshot({ path: info.outputPath('ran-out.png'), animations: 'disabled' });
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(own).not.toContainText('ran out');

  // Again, and taken back from its own line.
  await press(page, 'Lamp shade', /^It has run out/);
  await expect(own).toContainText('ran out today');
  await press(page, 'Lamp shade', /^It ran out Today/);
  await press(page, 'Lamp shade', 'It hasn’t run out');
  await expect(own).not.toContainText('ran out');

  await press(page, 'Lamp shade', /^It has run out/);
  await press(page, 'Lamp shade', /^Ordered/);
  await expect(own).toContainText('It ran out today.');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await unfold(own);
  await expect(own).toContainText('It ran out today.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await press(page, 'Lamp shade', /^Arrived/);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Did Lamp shade come in time?')).toHaveCount(0);
});

test('said with no connection it is kept, of something already on its way', async ({ page }) => {
  test.setTimeout(30_000);
  await low(page, 'Lamp cord');
  await page.goto('/');
  const own = card(page, 'Lamp cord');
  await press(page, 'Lamp cord', /^Ordered/);
  await page.waitForLoadState('networkidle');
  await page.route('**/api/**', (route) => route.abort());
  await press(page, 'Lamp cord', /^Change/);
  await press(page, 'Lamp cord', /^It has run out/);
  await expect(own).toContainText('It ran out today.');
  await page.reload();
  await unfold(own);
  await expect(own).toContainText('It ran out today.');
  // Taken back, and that undone, still with no connection.
  await press(page, 'Lamp cord', /^Change/);
  await press(page, 'Lamp cord', /^It ran out Today/);
  await press(page, 'Lamp cord', 'It hasn’t run out');
  await expect(own).not.toContainText('It ran out today.');
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(own).toContainText('It ran out today.');
  await page.unroute('**/api/**');
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await unfold(own);
  await expect(own).toContainText('It ran out today.');
});

test('it can be said of something nobody had noticed, from everything about it', async ({
  page,
}) => {
  await low(page, 'Lamp oil');
  await page.goto('/');
  // The logo was once squashed by what something else is called.
  expect((await page.locator('svg.mark').boundingBox())?.width).toBeGreaterThan(40);
  await press(page, 'Lamp oil', /^Got it/);
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: /^Everything/ }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: /^Lamp oil/ }).click();
  const gone = await line(page, /^It has run out Say so/);
  await gone.click();
  const said = sheet.getByRole('button', { name: /^It ran out Today/ });
  await expect(said).toBeVisible();
  await page.waitForTimeout(450);
  await said.click();
  await page.waitForTimeout(450);
  await sheet.getByRole('button', { name: 'It hasn’t run out' }).click();
  await expect(sheet.getByRole('button', { name: /^It has run out Say so/ })).toBeVisible();
  await page.waitForTimeout(450);
  await sheet.getByRole('button', { name: /^It has run out Say so/ }).click();
  await expect(said).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.goto('/');
  await expect(card(page, 'Lamp oil')).toContainText('ran out today');
});
