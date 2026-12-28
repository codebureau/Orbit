import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const open = async (page: Page, name: RegExp) => {
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name }).click();
};
async function track(page: Page, name: string, kind: string) {
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  await pick(page, kind);
}

test('what has happened to one thing, and to everything, is two taps away', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await track(page, 'Hand soap', 'Something I buy');
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Nothing yet.');
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await pick(page, 'Hand soap');
  await page
    .getByRole('region', { name: 'Hand soap' })
    .getByRole('button', { name: 'Got it' })
    .click();
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
  await open(page, /^Hand soap/);
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Running lowSaid by Alex. Got today.');
  await pick(page, 'Close');

  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText('Hand soap: running low');
  await page.screenshot({ path: info.outputPath('all.png'), animations: 'disabled' });
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
});

test('without a connection it says so, and can be tried again', async ({ page }) => {
  await page.goto('/');
  await page.route('**/history*', (route) => route.abort());
  await page.getByRole('button', { name: 'Everything' }).click();
  await pick(page, 'What has happened');
  await expect(sheet(page)).toContainText("Can't reach Orbit");
  await page.unroute('**/history*');
  await pick(page, 'Try again');
  await expect(sheet(page)).toContainText('Hand soap: running low');
});
