import { expect, type Locator, type Page, test } from '@playwright/test';
import { ask, line } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const group = (page: Page, name: string) => sheet(page).getByRole('button', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);
async function pick(page: Page, name: string) {
  await wait(page);
  await group(page, name).click();
}
async function add(page: Page, name: string, kind: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  if (kind === 'Set days of the week or month') await pick(page, 'Something that repeats');
  await pick(page, kind);
}
const top = async (it: Locator) => Math.round((await it.boundingBox())?.y ?? -1);
/** The same place, give or take a pixel. */
async function stays(page: Page, it: Locator) {
  await wait(page);
  await it.hover(); // Scrolls to it, as someone would before tapping.
  const before = await top(it);
  await it.click();
  await page.waitForTimeout(100);
  expect(Math.abs((await top(it)) - before)).toBeLessThanOrEqual(1);
}

test('everything that can be said is named, in the same order, known or not', async ({
  page,
}, info) => {
  await page.goto('/');
  await add(page, 'Paper bags', 'Something I buy');
  const groups = sheet(page).locator('.group-name');
  const all = ['About it', 'How long it lasts', 'Buying it', 'Reminders'];
  await expect(groups).toHaveText(all);
  // The next useful question is open by itself, under its own line.
  await expect(group(page, 'How long it lasts')).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet(page).locator('.fact[aria-expanded=true] + .asked')).toBeVisible();
  // A closed one says what is known, and what isn't.
  await expect(group(page, 'About it')).toHaveAccessibleDescription(
    /^This is something I buy\. You can add .*a Note and a Photo\.$/,
  );
  await expect(group(page, 'Buying it')).toHaveAccessibleDescription(
    'You can add how long it takes to arrive, which product you buy, what size you buy and its Barcode.',
  );
  await page.screenshot({ path: info.outputPath('groups.png'), animations: 'disabled' });

  await ask(page, /^How long an order lasts/);
  await pick(page, 'A month');
  // The next one follows, and what was said has a line with its answer.
  await expect(await line(page, /^An order lasts about/)).toContainText('A month');
  await ask(page, /^Note Add/);
  await sheet(page).getByLabel('Anything worth remembering?').fill('The brown ones');
  await pick(page, 'Save');
  await expect(groups).toHaveText(all);
  await expect(await line(page, /^Note/)).not.toContainText('Add');
  await pick(page, 'Close');
});

test('Skip goes on to the next question, and what was skipped can still be added', async ({
  page,
}) => {
  await page.goto('/');
  await add(page, 'Garden twine', 'Something I buy');
  const asked = sheet(page).locator('.fact[aria-expanded=true]');
  const first = await asked.innerText();
  await pick(page, 'Skip');
  await expect(asked).toHaveCount(1);
  await expect(asked).not.toHaveText(first);
  // Where the keyboard and a screen reader carry on from.
  expect(await page.evaluate(() => document.activeElement?.className)).toBe('asked');
  while ((await group(page, 'Skip').count()) > 0) await pick(page, 'Skip');
  await expect(asked).toHaveCount(0);
  await ask(page, /^How long an order lasts Add/);
  await pick(page, 'Leave it as it is');
  await expect(await line(page, /^How long an order lasts/)).toContainText('Add');
  await pick(page, 'Close');
});

test('what is tapped stays under the finger, and the question stays open', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Clothes pegs', 'Something I buy');
  const asked = sheet(page).locator('.asked');
  await expect(asked).toBeVisible();
  const question = await asked.innerText();
  await stays(page, group(page, 'About it'));
  await expect(asked).toHaveText(question, { useInnerText: true });
  await stays(page, group(page, 'About it'));
  await stays(page, group(page, 'How long it lasts'));
  await expect(asked).toHaveCount(0);
  await stays(page, group(page, 'How long it lasts'));
  await expect(asked).toBeVisible();
  // Answered after looking round, the next question still has the keyboard.
  await stays(page, group(page, 'About it'));
  await pick(page, 'Skip');
  await expect(asked).toBeFocused();
  await pick(page, 'Close');
});

test('a card has a line for all that can be said from there, and says what comes next', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await pick(page, 'Garden twine');
  const twine = card(page, 'Garden twine');
  await expect(twine.locator('.fact')).toHaveText([
    /^It will last/,
    /^Usually takes/,
    /^It has run outSay so$/,
    /^Can’t order it yetAdd$/,
    /^NoteAdd$/,
  ]);
  await expect(twine).toContainText('are asked once you say Ordered.');
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await wait(page);
  await twine.getByRole('button', { name: /^Ordered/ }).click();
  await expect(twine).toContainText('Where is it from?');
  await expect(twine).toContainText('Next: what it cost');
  await wait(page);
  await twine.getByLabel('Where is it from?').fill('Example Homewares');
  await twine.getByRole('button', { name: 'Save' }).click();
  await expect(twine).toContainText('What did it cost?');
  await expect(twine).toContainText('Next: how long it usually takes');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.waitForLoadState('networkidle');
});

test('a Service and a Routine each have their own, and fit at large text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const fits = async () => {
    for (const name of await sheet(page).locator('.group-name').allTextContents()) {
      const it = group(page, name);
      if ((await it.getAttribute('aria-expanded')) === 'true') continue;
      await wait(page);
      await it.click();
    }
    expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  };
  await add(page, 'Gutter clean', 'Something that repeats');
  await expect(sheet(page).locator('.group-name')).toHaveText([
    'About it',
    'When it needs doing',
    'Booking it',
  ]);
  await fits();
  await pick(page, 'Close');
  await wait(page);
  await add(page, 'Fern misting', 'Set days of the week or month');
  await expect(sheet(page).locator('.group-name').first()).toHaveText('About it');
  await expect(group(page, 'When it comes round')).toHaveAttribute('aria-expanded', 'true');
  await fits();
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
});
