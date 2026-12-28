import { expect, type Page, test } from '@playwright/test';

const card = (page: Page, name: string) => page.getByRole('region', { name });

async function report(page: Page, name: string) {
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/What is it|Something else/).fill(name);
  await sheet.getByRole('button', { name: 'Add' }).click();
}

test('it opens, records and undoes with no connection, then sends everything once', async ({
  page,
  context,
  browser,
}, info) => {
  await page.goto('/');
  await expect(card(page, 'Cat litter')).toBeVisible();
  // Wait until the phone has its own copy.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 20));
  });

  await context.setOffline(true);
  await page.reload();
  await expect(card(page, 'Cat litter')).toBeVisible();
  await expect(page.getByText('This is what this phone last knew')).toBeVisible();

  await report(page, 'Tea');
  await expect(card(page, 'Tea')).toContainText('Not sent yet');
  await report(page, 'Tee');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Tee')).toBeHidden();

  // Closed and opened again, still with no connection.
  await page.reload();
  await expect(card(page, 'Tea')).toContainText('Not sent yet');
  await card(page, 'Tea')
    .getByRole('group', { name: /take to arrive/ })
    .getByRole('button', { name: 'A few days' })
    .click();
  await expect(card(page, 'Tea')).toContainText('order by');
  await expect(page.getByText('4 changes will be sent')).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForFunction(() =>
    document.getAnimations().every((it) => it.effect?.getComputedTiming().endTime === Infinity),
  );
  await page.screenshot({ path: info.outputPath('offline.png') });

  await context.setOffline(false);
  await expect(page.getByText('Can’t reach Orbit')).toBeHidden();
  await expect(card(page, 'Tea')).not.toContainText('Not sent yet');

  const other = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: 'test-results/.signed-in.json',
  });
  const laptop = await other.newPage();
  await laptop.goto('/');
  await expect(card(laptop, 'Tea')).toContainText('order by');
  await expect(card(laptop, 'Tee')).toHaveCount(0);
  await other.close();
});
