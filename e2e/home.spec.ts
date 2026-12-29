import { expect, test } from '@playwright/test';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the home screen opens, calm and without sideways scroll (${colorScheme})`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'All quiet' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.screenshot({ path: info.outputPath(`home-${colorScheme}.png`) });
  });
}

test('it can be installed', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = await (await request.get(href ?? '')).json();
  expect(manifest.display).toBe('standalone');
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
});

test('it says so when backups have stopped, and says nothing at home while they work', async ({
  page,
}, info) => {
  let late = true;
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    const session = await response.json();
    const at = new Date(Date.now() - (late ? 5 : 0) * 24 * 60 * 60 * 1000).toISOString();
    const backup = { at, late, copy: { at, late } };
    await route.fulfill({ response, json: { ...session, backup } });
  });
  await page.goto('/');
  const said = page.getByText(
    /^Orbit was last backed up .* Check its server\. The newest backup kept/,
  );
  await expect(said).toBeVisible();
  await page.screenshot({ path: info.outputPath('late.png'), animations: 'disabled' });
  late = false;
  await page.reload();
  await expect(page.getByText('last backed up')).toBeHidden();
  await page.getByRole('button', { name: 'Alex' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Settings' }).click();
  await expect(
    page.getByRole('dialog').getByText('Backed up today. Newest copy off the server: today.'),
  ).toBeVisible();
});
