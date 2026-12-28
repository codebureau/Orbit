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
  await expect(mine.getByText('This device')).toBeVisible();
  await expect(mine.getByText('Last used today')).toBeVisible();
  await mine.getByRole('button', { name: 'Remove Chrome on Android' }).click();
  await page.screenshot({ path: info.outputPath('devices.png'), fullPage: true });
  await mine.getByRole('button', { name: 'Keep it' }).click();
  await mine.getByRole('button', { name: 'Remove Chrome on Android' }).click();
  await mine.getByRole('button', { name: 'Sign it out' }).click();
  await expect(mine.getByRole('status')).toContainText('signed out');
  await expect(mine.getByRole('button')).toHaveCount(0);
  await phone.reload();
  await expect(phone.getByRole('heading', { name: 'Sign in this device' })).toBeVisible();
  await other.close();
});
