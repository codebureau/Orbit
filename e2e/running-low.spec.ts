import { expect, type Page, test } from '@playwright/test';
import { unfold } from './facts.ts';

// These share one Household on one server, so they run in order.
test.describe.configure({ mode: 'serial' });
// So the tests can interfere with requests. Opening offline has its own file.
test.use({ serviceWorkers: 'block' });

// Phones differ in how wide their font is, so test with a wide one (Windows and Linux names).
const LARGE_WIDE_TEXT =
  "html { font-size: 200% } :root, :root * { font-family: Verdana, 'DejaVu Sans' !important }";

const card = (page: Page, name: string) => page.getByRole('region', { name });
const today = (page: Page, plus: number) =>
  page.evaluate(
    (days) =>
      new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-AU', { weekday: 'long' }),
    plus,
  );

/** Cards slide to their new place, which would blur a screenshot. */
const settled = (page: Page) =>
  page.waitForFunction(() =>
    document.getAnimations().every((it) => it.effect?.getComputedTiming().endTime === Infinity),
  );

async function openSheet(page: Page) {
  await page.getByRole('button', { name: 'Running low' }).click();
  return page.getByRole('dialog');
}

test('something new needs only a name, then one answer to say when to order', async ({
  page,
}, info) => {
  await page.goto('/');
  const sheet = await openSheet(page);
  await sheet.getByLabel('What is it?').fill('Cat litter');
  await sheet.getByRole('button', { name: 'Add' }).click();
  const litter = card(page, 'Cat litter');
  await expect(litter).toContainText('runs out about');

  await litter
    .getByRole('group', { name: /take to arrive/ })
    .getByRole('button', { name: 'A few days' })
    .click();
  await expect(litter).toContainText(`order by ${await today(page, 4)}`);
  await expect(page.getByRole('heading', { name: 'One thing needs you' })).toBeVisible();
  await settled(page);
  await page.screenshot({ path: info.outputPath('card.png') });

  await litter
    .getByRole('group', { name: /will it last/ })
    .getByRole('button', { name: 'Two weeks' })
    .click();
  await expect(page.getByRole('heading', { name: 'Coming up' })).toBeVisible();
});

test('it says plainly when it is too late to arrive in time', async ({ page }, info) => {
  await page.goto('/');
  const litter = card(page, 'Cat litter');
  await unfold(litter);
  await litter.getByRole('button', { name: 'Change' }).click();
  await litter.getByRole('button', { name: /^Usually takes/ }).click();
  await litter
    .getByRole('group', { name: /take to arrive/ })
    .getByRole('button', { name: 'A week' })
    .click();
  await page.waitForTimeout(450); // Any sooner is the second half of a double tap.
  await litter.getByRole('button', { name: /^It will last/ }).click();
  await litter
    .getByRole('group', { name: /will it last/ })
    .getByRole('button', { name: 'A few days' })
    .click();
  await expect(litter).toContainText('too late to arrive in time');
  await expect(litter).toContainText('Buy it locally, or order today.');
  await settled(page);
  await page.screenshot({ path: info.outputPath('too-late.png') });
});

test('Got it and Undo, and a known Item takes one tap with its usual timing', async ({ page }) => {
  await page.goto('/');
  await card(page, 'Cat litter').getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByRole('heading', { name: 'All quiet' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Cat litter')).toBeVisible();
  await card(page, 'Cat litter').getByRole('button', { name: 'Got it' }).click();
  await expect(card(page, 'Cat litter')).toBeHidden();

  await (await openSheet(page)).getByRole('button', { name: 'Cat litter' }).click();
  await expect(
    card(page, 'Cat litter')
      .getByRole('group', { name: /will it last/ })
      .getByRole('button', { name: 'A few days' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(card(page, 'Cat litter')).toContainText('too late');
});

test('undoing something new removes it, and a known name is not added twice', async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  let sheet = await openSheet(page);
  await sheet.getByLabel(/What is it|Something else/).fill('Tee');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(card(page, 'Tee')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Tee')).toBeHidden();

  sheet = await openSheet(page);
  await expect(sheet.getByRole('button', { name: 'Tee' })).toBeHidden();
  await sheet.getByLabel(/What is it|Something else/).fill('cat LITTER');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('region')).toHaveCount(1);
  await settled(page);
  await page.screenshot({ path: info.outputPath('dark.png') });
});

test('a long name at large text does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.addStyleTag({ content: LARGE_WIDE_TEXT });
  const sheet = await openSheet(page);
  await sheet.getByLabel(/What is it|Something else/).fill('W'.repeat(60));
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('region')).toHaveCount(2);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('an answer that never arrives is sent again by itself, and recorded once', async ({
  page,
}) => {
  await page.goto('/');
  await expect(card(page, 'Cat litter')).toBeVisible();
  // The server gets it, but the phone never hears back.
  await page.route('**/items', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    await route.abort();
  });
  const sheet = await openSheet(page);
  await sheet.getByLabel(/What is it|Something else/).fill('Tea');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(card(page, 'Tea')).toContainText('Not sent yet');
  await page.unroute('**/items');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(card(page, 'Tea')).not.toContainText('Not sent yet');
  await expect(card(page, 'Tea')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Tea')).toBeHidden();
});

test('opening for the first time with no connection offers to try again', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.route('**/items', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText("Can't reach Orbit");
  await page.unroute('**/items');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(card(page, 'Cat litter')).toBeVisible();
});

test('advice changes at midnight while the app is open', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await expect(card(page, 'Cat litter')).toContainText('too late');
  await page.clock.fastForward(5 * 24 * 60 * 60 * 1000);
  await expect(card(page, 'Cat litter')).toContainText('probably run out');
});

test('at large text, the end of the page is never covered, and focus is kept', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.addStyleTag({ content: LARGE_WIDE_TEXT });
  const sheet = await openSheet(page);
  await sheet.getByLabel(/What is it|Something else/).fill('Monthly cat treatment tablets');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Running low', exact: true })).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const last = page.getByRole('region').last().getByRole('button').last();
  await last.click({ trial: true, timeout: 2000 });
  await card(page, 'Monthly cat').getByRole('button', { name: 'Got it' }).click();
  // What is asked where the card was.
  await expect(page.locator('.asking .next')).toBeFocused();
});
