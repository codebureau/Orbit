import { expect, test } from '@playwright/test';

test('a new Orbit is set up once, with the code from the server', async ({ page }, info) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Alex');
  await page.getByLabel('What do you call your home?').fill('Sample House');
  await page.getByLabel('Setup code').fill('WXYZ-2345');
  await page.screenshot({ path: info.outputPath('welcome.png') });
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('alert')).toContainText("didn't work");
  await page.getByLabel('Setup code').fill('abcd2345');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'All quiet' })).toBeVisible();
  await page.context().storageState({ path: info.project.metadata.signedIn });
});
