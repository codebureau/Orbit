import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const DAY_MS = 24 * 60 * 60 * 1000;
const card = (page: Page, name: string) => page.getByRole('region', { name });
const press = async (page: Page, name: string, button: string) => {
  // Two taps in one place are taken as one.
  await page.waitForTimeout(450);
  await card(page, name).getByRole('button', { name: button }).click();
};
const settled = (page: Page) =>
  page.waitForFunction(() =>
    document.getAnimations().every((it) => it.effect?.getComputedTiming().endTime === Infinity),
  );

test('Ordered moves it to On its way, and Arrived finishes it', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/What is it|Something else/).fill('Light bulbs');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await card(page, 'Light bulbs')
    .getByRole('group', { name: /take to arrive/ })
    .getByRole('button', { name: 'A few days' })
    .click();

  await press(page, 'Light bulbs', 'Ordered');
  await expect(page.getByRole('heading', { name: 'On its way' })).toBeVisible();
  await expect(card(page, 'Light bulbs')).toContainText('should arrive about');
  await settled(page);
  await card(page, 'Light bulbs').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('on-its-way.png') });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: 'On its way' })).toBeHidden();
  await press(page, 'Light bulbs', 'Ordered');
  await press(page, 'Light bulbs', 'Arrived');
  await expect(card(page, 'Light bulbs')).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Light bulbs')).toContainText('should arrive about');
  await page.reload();
  await expect(card(page, 'Light bulbs')).toContainText('should arrive about');
});

test('an order can be taken back, and that can be undone', async ({ page }) => {
  await page.goto('/');
  await press(page, 'Light bulbs', 'Change');
  await press(page, 'Light bulbs', 'Not ordered after all');
  await expect(card(page, 'Light bulbs')).toContainText('order by');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Light bulbs')).toContainText('should arrive about');
});

test('typing the name of something On its way shows where it is', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/What is it|Something else/).fill('light bulbs');
  await sheet.getByRole('button', { name: 'Add' }).click();
  // Opened, but only asked once it is said to have arrived.
  await expect(card(page, 'Light bulbs').getByRole('button', { name: /^Due/ })).toBeVisible();
  await expect(card(page, 'Light bulbs')).not.toContainText('When did it arrive?');
  await press(page, 'Light bulbs', 'Arrived');
  await expect(card(page, 'Light bulbs')).toContainText('When did it arrive?');
  await press(page, 'Light bulbs', 'Arrived');
  await expect(card(page, 'Light bulbs')).not.toContainText('When did it arrive?');
});

test('when it is late to be recorded, Orbit asks which day rather than assuming', async ({
  page,
}, info) => {
  await page.clock.install({ time: Date.now() + 10 * DAY_MS });
  await page.goto('/');
  const bulbs = card(page, 'Light bulbs');
  await expect(bulbs).toContainText('has it arrived?');
  await bulbs.getByRole('button', { name: 'Arrived' }).click();
  await expect(bulbs).toContainText('When did it arrive?');
  await page.clock.runFor(1000);
  await page.screenshot({ path: info.outputPath('when.png') });
  await bulbs.getByRole('button', { name: 'Not sure' }).click();
  await expect(bulbs).toBeHidden();
});

test('it says so if someone else had already ordered it', async ({ page, browser }, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: 'test-results/.signed-in.json',
    serviceWorkers: 'block',
  });
  const other = await context.newPage();
  for (const phone of [page, other]) await phone.goto('/');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  const reported = page.waitForResponse('**/running-low');
  await page.getByRole('dialog').getByRole('button', { name: 'Light bulbs' }).click();
  await reported;
  await other.reload();
  await expect(card(other, 'Light bulbs')).toBeVisible();
  await other.route('**/items', (route) => route.abort()); // It doesn't hear of the first order.
  await page.waitForTimeout(450); // Any sooner, in the same place, is the second half of a double tap.
  await press(page, 'Light bulbs', 'Ordered');
  await expect(card(page, 'Light bulbs')).toContainText('should arrive about');
  await press(other, 'Light bulbs', 'Ordered');
  await expect(other.getByText('Light bulbs was already on its way')).toBeVisible();
  await expect(other.getByRole('button', { name: 'Undo' })).toBeHidden();
  await press(page, 'Light bulbs', 'Arrived');
  await context.close();
});
