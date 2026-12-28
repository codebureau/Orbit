import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const DAY_MS = 24 * 60 * 60 * 1000;
const LARGE_WIDE_TEXT =
  "html { font-size: 200% } :root, :root * { font-family: Verdana, 'DejaVu Sans' !important }";
const card = (page: Page, name: string) => page.getByRole('region', { name });
const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();

async function openItem(page: Page, name: string) {
  await page.getByRole('button', { name: 'All Items' }).click();
  await sheet(page).getByRole('button', { name }).click();
}

test('setting up asks one thing at a time, keeps each answer and says what it means', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'All Items' }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Printer ink');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await expect(sheet(page).getByRole('status')).toContainText('Say how long an order lasts');
  await pick(page, 'Something I buy');

  await pick(page, 'Something else');
  await sheet(page).getByLabel('About how many?').fill('5');
  await pick(page, 'Save');
  await expect(sheet(page).getByRole('group', { name: 'How much is left?' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('one-question.png'), animations: 'disabled' });

  // Left half-way, and picked up where it was.
  await pick(page, 'Close');
  await openItem(page, 'Printer ink');
  await pick(page, 'Nearly all of it');
  await expect(sheet(page).getByRole('status')).toContainText('Orbit will bring it up about');
  await pick(page, 'A few days');
  await sheet(page).getByLabel('What do you usually buy?').fill('twin pack');
  await pick(page, 'Save');
  await pick(page, '2');
  await expect(sheet(page).getByRole('button', { name: /An order lasts about/ })).toContainText(
    'Five weeks',
  );
  await page.screenshot({ path: info.outputPath('all-known.png'), animations: 'disabled' });

  await sheet(page)
    .getByRole('button', { name: /An order lasts about/ })
    .click();
  await pick(page, 'A month');
  await expect(sheet(page).getByRole('button', { name: /An order lasts about/ })).toContainText(
    'A month',
  );
});

test('it comes up in time without anyone noticing, and Got it starts it again', async ({
  page,
}, info) => {
  await page.clock.install({ time: Date.now() + 28 * DAY_MS });
  await page.goto('/');
  const ink = card(page, 'Printer ink');
  await expect(ink).toContainText('order by');
  await expect(ink).toContainText('Estimated to run out');
  await expect(ink).toContainText('You buy 2 × twin pack.');
  await page.clock.runFor(1000);
  await ink.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('estimated.png') });
  await ink.getByRole('button', { name: 'Got it' }).click();
  await expect(ink).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(ink).toContainText('Estimated to run out');
});

test('something can stop being kept track of, and that can be undone', async ({ page }) => {
  await page.goto('/');
  await openItem(page, 'Printer ink');
  await pick(page, 'Stop keeping track of this');
  await expect(sheet(page)).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await openItem(page, 'Printer ink');
  await pick(page, 'Stop keeping track of this');
  await page.getByRole('button', { name: 'All Items' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Printer ink' })).toHaveCount(0);
});

test('at large text nothing scrolls sideways, and focus moves to the next question', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.addStyleTag({ content: LARGE_WIDE_TEXT });
  await openItem(page, 'Cat litter');
  await pick(page, 'Something I buy');
  await pick(page, 'Two months');
  expect(
    await page.evaluate(() => document.querySelector('dialog')?.contains(document.activeElement)),
  ).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.className)).toBe('panel');
  const wide = await sheet(page).evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(wide).toBe(0);
  await page.screenshot({ path: info.outputPath('large.png'), animations: 'disabled' });
});

test('something that needs doing is booked for a day, then done', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'All Items' }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Window clean');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await pick(page, 'Something that needs doing');
  await pick(page, 'Something else');
  await sheet(page).getByLabel('About how many?').fill('12');
  await pick(page, 'Save');
  const day = (plus: number) =>
    page.evaluate(
      (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA'),
      plus,
    );
  await sheet(page)
    .getByLabel('When is it next due?')
    .fill(await day(18));
  await page.screenshot({ path: info.outputPath('due.png'), animations: 'disabled' });
  await pick(page, 'Save');
  await pick(page, 'Two weeks');
  await expect(sheet(page).getByRole('status')).toContainText('Book by');
  await page.screenshot({ path: info.outputPath('service.png'), animations: 'disabled' });
  await pick(page, 'Close');

  const windows = card(page, 'Window clean');
  await expect(windows).toContainText('Usually booked about two weeks ahead.');
  await windows.getByRole('button', { name: 'Booked' }).click();
  await expect(page.getByRole('heading', { name: 'Booked', exact: true })).toBeVisible();
  await windows.getByLabel('When is it booked for?').fill(await day(1));
  await windows.getByRole('button', { name: 'Save' }).click();
  await expect(windows).toContainText('booked for tomorrow');
  await page.waitForFunction(() => document.getAnimations().length === 0);
  await windows.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('booked.png') });
  await windows.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Done: Window clean')).toBeVisible();
  await openItem(page, 'Window clean');
  await expect(sheet(page).getByRole('status')).toContainText('It is due about');
});
