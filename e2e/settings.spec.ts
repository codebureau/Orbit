import { expect, type Page, test } from '@playwright/test';

const LIGHT = { page: 'rgb(247, 243, 236)', bars: ['#f7f3ec', '#f7f3ec'] };
const DARK = { page: 'rgb(22, 27, 44)', bars: ['#161b2c', '#161b2c'] };
/** What is drawn, and the browser's own bar. */
const looks = (page: Page) =>
  page.evaluate(() => ({
    page: getComputedStyle(document.documentElement).backgroundColor,
    bars: [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
      ({ content }) => content,
    ),
  }));
const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Alex' }).click();
  await pick(page, 'Settings');
  await expect(sheet(page)).toHaveAccessibleName('Settings');
}

test('light or dark can be chosen, whatever the device is set to', async ({ page }, info) => {
  const both = ['#f7f3ec', '#161b2c'];
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  expect(await looks(page)).toEqual({ page: LIGHT.page, bars: both });
  await openSettings(page);
  await expect(sheet(page).getByRole('button', { name: 'Same as this device' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.screenshot({ path: info.outputPath('light.png'), animations: 'disabled' });
  await pick(page, 'Dark');
  expect(await looks(page)).toEqual(DARK);
  await page.screenshot({ path: info.outputPath('dark.png'), animations: 'disabled' });
  await page.waitForTimeout(450);
  await pick(page, 'Close');
  // Back where it was opened from.
  await expect(sheet(page)).toHaveAccessibleName('Alex');
  await page.screenshot({ path: info.outputPath('person.png'), animations: 'disabled' });

  await page.reload();
  expect(await looks(page)).toEqual(DARK);
  await openSettings(page);
  await page.waitForTimeout(450);
  await pick(page, 'Light');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await looks(page)).toEqual(LIGHT);
  await page.waitForTimeout(450);
  await pick(page, 'Same as this device');
  expect(await looks(page)).toEqual({ page: DARK.page, bars: both });
  await page.reload();
  expect(await looks(page)).toEqual({ page: DARK.page, bars: both });
});

test.describe('without the copy kept for when there is no connection', () => {
  test.use({ serviceWorkers: 'block' });
  test('it is settled before the app is there, and in every tab', async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const other = await context.newPage();
    await other.emulateMedia({ colorScheme: 'light' });
    await other.goto('/');
    await openSettings(page);
    await pick(page, 'Dark');
    await expect.poll(() => looks(other)).toEqual(DARK);
    await other.route('**/assets/*.js', (route) => route.abort());
    await other.reload();
    await expect(other.locator('#root')).toBeEmpty();
    expect(await looks(other)).toEqual(DARK);
  });
});

test('it holds with no connection', async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await openSettings(page);
  await pick(page, 'Dark');
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Alex' })).toBeVisible();
  expect(await looks(page)).toEqual(DARK);
});
