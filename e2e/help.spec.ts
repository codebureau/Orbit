import { expect, type Page, test } from '@playwright/test';

const sheet = (page: Page) => page.getByRole('dialog');
const tap = async (page: Page, name: string) => {
  await page.waitForTimeout(450);
  await sheet(page).getByRole('button', { name, exact: true }).click();
};
async function openHelp(page: Page) {
  await page.getByRole('button', { name: 'Alex', exact: true }).click();
  await tap(page, 'How to use Orbit');
  await expect(sheet(page)).toHaveAccessibleName('How to use Orbit');
}

test('how to do something is a tap away, and opens in place', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await openHelp(page);
  await page.screenshot({ path: info.outputPath('help.png'), animations: 'disabled' });
  const link = sheet(page).getByRole('button', { name: 'Link two things together' });
  const top = async () => Math.round((await link.boundingBox())?.y ?? 0);
  const before = await top();
  await link.click();
  await expect(sheet(page).getByText('Start with either.')).toBeVisible();
  // It moves only if what opened couldn't be seen otherwise.
  expect(await top()).toBeLessThanOrEqual(before);
  await page.screenshot({ path: info.outputPath('open.png'), animations: 'disabled' });
  // Nothing sticks out sideways.
  expect(await sheet(page).evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
  await page.waitForTimeout(450);
  await link.click();
  await expect(sheet(page).getByText('Start with either.')).toHaveCount(0);
  await tap(page, 'Close');
  await expect(sheet(page)).toHaveAccessibleName('Alex');
});

test('it is there with no connection', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await openHelp(page);
  await sheet(page).getByRole('button', { name: 'Use it without a connection' }).click();
  await expect(sheet(page).getByText('what this phone last knew')).toBeVisible();
  await context.setOffline(false);
});
