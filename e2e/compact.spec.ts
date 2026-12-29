import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const compact = (page: Page) => sheet(page).getByRole('button', { name: 'Compact' });
const height = async (page: Page, of: string) =>
  (await sheet(page).locator(of).first().boundingBox())?.height ?? 0;

test('Compact takes less space, is remembered, and leads back to the list', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  for (const name of ['Candles', 'Matches']) {
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await sheet(page).getByLabel('Something to keep track of').fill(name);
    await sheet(page).getByRole('button', { name: 'Add' }).click();
    await sheet(page).getByRole('button', { name: 'Something I buy' }).click();
    // Added from home, so closing it goes home.
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await expect(sheet(page)).toHaveCount(0);
  }

  await page.getByRole('button', { name: 'Everything' }).click();
  const roomy = await height(page, '.fact');
  await compact(page).click();
  await expect(compact(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await height(page, '.fact')).toBeLessThan(roomy);
  // Still big enough for a thumb.
  expect(await height(page, '.fact')).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: info.outputPath('things.png'), animations: 'disabled' });
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(compact(page)).toHaveAttribute('aria-pressed', 'true');

  await sheet(page)
    .getByRole('button', { name: /^Matches/ })
    .click();
  await expect(sheet(page)).toHaveAccessibleName('Matches');
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveAccessibleName('Everything');
  await expect(sheet(page).getByRole('button', { name: /^Matches/ })).toBeFocused();
  // Removing one goes home, where it can be undone.
  await sheet(page)
    .getByRole('button', { name: /^Matches/ })
    .click();
  await sheet(page).getByRole('button', { name: 'Remove' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();

  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name: 'What has happened' }).click();
  const entry = sheet(page).getByRole('button', { name: /^Matches: removed/ });
  await expect(sheet(page).getByRole('button', { name: /^Change/ })).toHaveCount(0);
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  await entry.click();
  await page.waitForTimeout(450);
  await sheet(page).getByRole('button', { name: 'Bring it back' }).click();
  await expect(sheet(page)).toContainText('Put right.');
  await page.screenshot({ path: info.outputPath('history.png'), animations: 'disabled' });
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveAccessibleName('Everything');
  await compact(page).click();
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveCount(0);
});

test('the version is at the end of Settings', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Alex' }).click();
  await sheet(page).getByRole('button', { name: 'Settings' }).click();
  await expect(sheet(page)).toContainText(/Orbit v9\.8\.7/);
});

test('at large text the buttons at the bottom fit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const add = page.getByRole('button', { name: 'Add', exact: true });
  const low = page.getByRole('button', { name: 'Running low', exact: true });
  await expect(add).toBeInViewport({ ratio: 1 });
  // Side by side, or they would cover too much.
  expect((await add.boundingBox())?.y).toBe((await low.boundingBox())?.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
