import { expect, type Page, test } from '@playwright/test';
import { ask, line } from './facts.ts';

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
  await page.getByRole('button', { name: 'Everything' }).click();
  // However few there are.
  await expect(sheet(page).getByRole('searchbox')).toBeVisible();
  await sheet(page).getByRole('button', { name }).click();
}

test('setting up asks one thing at a time, keeps each answer and says what it means', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Printer ink');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await expect(sheet(page).getByRole('status')).toContainText('Say how long an order lasts');
  await pick(page, 'Something I buy');
  await pick(page, 'No'); // Not for anything done on set days.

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
  await sheet(page).getByLabel('Which Printer ink do you usually buy?').fill('Example Black');
  await pick(page, 'Save');
  await sheet(page).getByLabel('What size or pack do you usually buy?').fill('twin pack');
  await pick(page, 'Save');
  await pick(page, '2');
  await expect(await line(page, /An order lasts about/)).toContainText('Five weeks');
  await page.screenshot({ path: info.outputPath('all-known.png'), animations: 'disabled' });

  await ask(page, /An order lasts about/);
  await pick(page, 'A month');
  await expect(await line(page, /An order lasts about/)).toContainText('A month');
});

test('it comes up in time without anyone noticing, and Got it starts it again', async ({
  page,
}, info) => {
  await page.clock.install({ time: Date.now() + 28 * DAY_MS });
  await page.goto('/');
  const ink = card(page, 'Printer ink');
  await expect(ink).toContainText('order by');
  await expect(ink).toContainText('Estimated to run out');
  await expect(ink).toContainText('You buy Example Black, 2 × twin pack.');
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
  await pick(page, 'Remove');
  await expect(sheet(page)).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await openItem(page, 'Printer ink');
  await pick(page, 'Remove');
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Printer ink' })).toHaveCount(0);
});

test('at large text nothing scrolls sideways, and focus moves to the next question', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.addStyleTag({ content: LARGE_WIDE_TEXT });
  await openItem(page, 'Light bulbs');
  await pick(page, 'Something I buy');
  await pick(page, 'No'); // Not for anything done on set days.
  await pick(page, 'Two months');
  expect(
    await page.evaluate(() => document.querySelector('dialog')?.contains(document.activeElement)),
  ).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.className)).toBe('asked');
  const wide = await sheet(page).evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(wide).toBe(0);
  await page.screenshot({ path: info.outputPath('large.png'), animations: 'disabled' });
});

test('something that needs doing is booked for a day, then done', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Window clean');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await pick(page, 'Something that repeats');
  await pick(page, 'When it was last done');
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
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
  await windows.getByRole('button', { name: 'Save' }).click();
  await expect(windows).toContainText('booked for tomorrow');
  await page.waitForFunction(() =>
    document.getAnimations().every((it) => it.effect?.getComputedTiming().endTime === Infinity),
  );
  await windows.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('booked.png') });
  await windows.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Done: Window clean')).toBeVisible();
  await openItem(page, 'Window clean');
  await expect(sheet(page).getByRole('status')).toContainText('It is due about');
});

test('something due now and then is just done, unless someone says it needs booking', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Library card');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await pick(page, 'Something that repeats');
  await pick(page, 'When it was last done');
  await pick(page, 'A year');
  const due = await page.evaluate(() =>
    new Date(Date.now() + 3 * 86_400_000).toLocaleDateString('en-CA'),
  );
  await sheet(page).getByLabel('When is it next due?').fill(due);
  await pick(page, 'Save');
  await expect(sheet(page).getByText('Does it need booking ahead?')).toBeVisible();
  await page.screenshot({ path: info.outputPath('asked.png'), animations: 'disabled' });
  await pick(page, 'Close');

  const library = card(page, 'Library card');
  const button = (name: string) => library.getByRole('button', { name: `${name}: Library card` });
  await expect(library).toContainText('Repeats every year');
  await expect(library).not.toContainText(/service|book it/i);
  await expect(button('Done')).toHaveClass('primary');
  await expect(button('Booked')).toHaveClass('chip');
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
  await library.screenshot({ path: info.outputPath('unsaid.png'), animations: 'disabled' });
  // Scrolled down a little, which it stays.
  await page.setViewportSize({ width: 320, height: 480 });
  await library.evaluate((it) => it.scrollIntoView({ block: 'start' }));
  const top = () => library.evaluate((it) => Math.round(it.getBoundingClientRect().top));
  const was = await top();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await library.getByRole('button', { name: 'No', exact: true }).click();
  await expect(button('Booked')).toHaveCount(0);
  const { scrolled, most } = await page.evaluate(() => ({
    scrolled: scrollY,
    most: document.documentElement.scrollHeight - innerHeight,
  }));
  // It can be lower only if there is no longer enough below to stay scrolled as far.
  if (scrolled < Math.floor(most)) expect(await top()).toBe(was);
  expect(scrolled).toBeGreaterThan(0);
  await library.screenshot({ path: info.outputPath('said.png'), animations: 'disabled' });
  await page.waitForTimeout(450);
  await button('Done').click();
  await expect(page.getByText('Done: Library card')).toBeVisible();
  await expect(page.getByText('Who was Library card with?')).toBeVisible();
  await page.waitForLoadState('networkidle');
});

test('something that keeps its day is next due the same day, though it was done early', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Garden bed rent');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await page.screenshot({ path: info.outputPath('what.png'), animations: 'disabled' });
  await pick(page, 'Something that repeats');
  await expect(sheet(page).getByText('What is the next one counted from?')).toBeVisible();
  await page.screenshot({ path: info.outputPath('from.png'), animations: 'disabled' });
  await pick(page, 'The day it was due');
  await pick(page, 'Three months');
  // A day every month has, so this is the same whenever it runs.
  const days = await page.evaluate(() => {
    const on = new Date(Date.now() + 3 * 86_400_000);
    if (on.getDate() > 28) on.setDate(33);
    const due = on.toLocaleDateString('en-CA');
    on.setMonth(on.getMonth() + 3);
    const month = on.toLocaleDateString('en-AU', { month: 'short' });
    return { due, next: `${on.getDate()} ${month.slice(0, 3)}` };
  });
  await sheet(page).getByLabel('When is it next due?').fill(days.due);
  await pick(page, 'Save');
  // Most of these need no booking, so that isn't asked.
  await expect(sheet(page).getByText('Does it need booking ahead?')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('asked.png'), animations: 'disabled' });
  await pick(page, 'Close');

  const rent = card(page, 'Garden bed rent');
  await expect(rent).toContainText('Repeats every three months');
  await expect(rent).toContainText('do it by');
  await expect(rent.getByRole('button', { name: 'Booked: Garden bed rent' })).toHaveCount(0);
  await rent.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await page.waitForTimeout(450); // Any sooner may be the second half of a double tap.
  await rent.getByRole('button', { name: 'Done: Garden bed rent' }).click();
  await expect(page.getByText('Done: Garden bed rent')).toBeVisible();
  await openItem(page, 'Garden bed rent');
  await expect(sheet(page).getByRole('status')).toContainText(
    new RegExp(`It is due \\w+ ${days.next}`),
  );
  await page.waitForLoadState('networkidle');
});

test('a long name fits the sheet, in large text too', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const list = page.getByRole('dialog');
  await list.getByLabel('Something to keep track of').fill('Multivitamins'.repeat(4));
  await list.getByRole('button', { name: 'Add' }).click();
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const sheet = page.getByRole('dialog', { name: /Multivitamins/ });
  await expect(sheet).toBeVisible();
  expect(await sheet.evaluate((it) => it.scrollWidth - it.clientWidth)).toBeLessThanOrEqual(0);
  await sheet.getByRole('button', { name: 'Remove' }).click();
});

test('naming something another phone has just added opens theirs, and it never opens by itself', async ({
  page,
  browser,
}, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: info.project.use.storageState,
    serviceWorkers: 'block',
  });
  const other = await context.newPage();
  for (const phone of [page, other]) {
    await phone.goto('/');
    await phone.getByRole('button', { name: 'Add', exact: true }).click();
  }
  for (const phone of [other, page]) {
    const list = phone.getByRole('dialog');
    await list.getByLabel('Something to keep track of').fill('Light globes');
    const added = phone.waitForResponse('**/tracked');
    await list.getByRole('button', { name: 'Add' }).click();
    await added;
    await expect(phone.getByRole('dialog', { name: 'Light globes' })).toBeVisible();
  }
  const sync = async () => {
    const heard = page.waitForResponse('**/items');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await heard;
  };
  const removed = other.waitForResponse('**/removed');
  await other.getByRole('button', { name: 'Remove' }).click();
  await removed;
  await sync();
  await expect(page.getByRole('dialog')).toBeHidden();
  const back = other.waitForResponse('**/removed');
  await other.getByRole('button', { name: 'Undo' }).click();
  await back;
  await sync();
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: /Light globes/ }),
  ).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Light globes' })).toBeHidden();
  await context.close();
});
