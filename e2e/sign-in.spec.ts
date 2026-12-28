import { devices, expect, test } from '@playwright/test';

test('a signed-in device adds another, which stays signed in', async ({ page, browser }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Alex' }).click();
  await expect(page.getByRole('dialog')).toContainText('Sample House');
  await page.getByRole('button', { name: 'Add a device' }).click();
  const code = await page.getByRole('dialog').locator('.code').innerText();
  await page.screenshot({ path: info.outputPath('add-device.png') });

  const other = await browser.newContext({
    ...devices['Pixel 7'],
    baseURL: info.project.use.baseURL,
    storageState: { cookies: [], origins: [] },
  });
  const phone = await other.newPage();
  await phone.goto('/');
  await phone.getByLabel('Code').fill(code);
  await phone.screenshot({ path: info.outputPath('sign-in.png') });
  // Losing the connection just after the code is accepted must say so, not freeze.
  await phone.route('**/api/session', (route) => route.abort());
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.getByRole('alert')).toContainText("Can't reach Orbit");
  await expect(phone.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await phone.unroute('**/api/session');
  await phone.reload();
  await expect(phone.getByRole('heading', { name: 'All quiet' })).toBeVisible();
  await phone.reload();
  await expect(phone.getByRole('button', { name: 'Alex' })).toBeVisible();

  // Then the first one removes it.
  await page.reload();
  await page.getByRole('button', { name: 'Alex' }).click();
  const mine = page.getByRole('region', { name: 'Your devices' });
  await expect(mine.getByText('This device', { exact: true })).toBeVisible();
  await expect(mine.getByText('Last used today')).toBeVisible();
  await mine.getByRole('button', { name: 'Remove Chrome on Android' }).click();
  await page.screenshot({ path: info.outputPath('devices.png'), fullPage: true });
  await expect(mine.getByRole('button', { name: 'Sign it out' })).toBeFocused();
  await mine.getByRole('button', { name: 'Keep it' }).click();
  await expect(mine.getByRole('button', { name: 'Remove Chrome on Android' })).toBeFocused();
  await mine.getByRole('button', { name: 'Remove Chrome on Android' }).click();
  // The answer is lost, but it worked.
  await page.route('**/api/devices/*', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await mine.getByRole('button', { name: 'Sign it out' }).click();
  await expect(mine.getByRole('status')).toContainText('signed out');
  await expect(mine.getByRole('button')).toHaveCount(0);
  await expect(mine.getByRole('heading')).toBeFocused();
  await phone.reload();
  await expect(phone.getByRole('heading', { name: 'Sign in this device' })).toBeVisible();
  await other.close();

  // A page left open from before someone else signed in shows nothing of theirs.
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: { state: 'signed_in', person: { id: 'sam', name: 'Sam' }, households: [] },
    }),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Sam' }).click();
  await expect(mine.getByRole('status')).toContainText('signed out');
  await expect(mine.getByText('This device', { exact: true })).toHaveCount(0);

  // Narrow, with large text.
  await page.unroute('**/api/session');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  await page.getByRole('button', { name: 'Alex' }).click();
  await expect(mine.getByText('This device', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('narrow.png'), animations: 'disabled' });
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll('main, dialog, dialog *')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline')
      .map((e) => `${e.tagName} ${e.className} ${e.scrollWidth}>${e.clientWidth}`),
  );
  expect(wide).toEqual([]);
});
