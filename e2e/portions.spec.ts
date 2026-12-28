import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const DAY_MS = 24 * 60 * 60 * 1000;
const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const card = (page: Page, name: string) => page.getByRole('region', { name });
const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * DAY_MS),
  );
async function say(page: Page, label: string, value: string, button = 'Save') {
  await sheet(page).getByLabel(label).fill(value);
  await pick(page, button);
}

test('a treatment for two cats counts down its own tablets', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Cat treatment');
  await pick(page, 'Add');
  await pick(page, 'Something done on set days');
  await pick(page, 'Always the same');
  await pick(page, 'Every week');
  await say(page, 'When is it next?', day(0));
  await pick(page, 'In the 8am summary that day');
  await pick(page, 'No, keep it for a few days');
  await pick(page, 'Something new');
  await say(page, 'What is it?', 'Cat tablets', 'Next');
  await say(page, 'What is one of them called?', 'tablet');
  await pick(page, 'More than one');
  await say(page, 'Who is it for?', 'Miso', 'Next');
  await page.screenshot({ path: info.outputPath('amount.png'), animations: 'disabled' });
  await pick(page, '1 tablet');
  await say(page, 'Who is it for?', 'Tofu', 'Next');
  await pick(page, 'Half a tablet');
  await say(page, 'How many tablets are in one pack?', '6');
  await say(page, 'About how many tablets are left?', '4.5');
  await expect(sheet(page).getByRole('button', { name: /^You have/ })).toContainText(
    'About 4½ tablets left',
  );
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await page.screenshot({
    path: info.outputPath('all-known.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await pick(page, 'Close');

  const treatment = card(page, 'Cat treatment');
  await expect(treatment).toContainText('1 tablet for Miso and half a tablet for Tofu.');
  await page.screenshot({ path: info.outputPath('home.png'), animations: 'disabled' });
  await treatment.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(sheet(page).getByRole('button', { name: /^Cat tablets/ })).toContainText(
    'About 3 tablets left',
  );
});

test('it says when to order more, and the number can be put right', async ({ page }, info) => {
  await page.clock.install({ time: Date.now() + 9 * DAY_MS });
  await page.goto('/');
  const tablets = card(page, 'Cat tablets');
  await expect(tablets).toContainText('About 1½ tablets left, not enough for');
  await tablets.getByRole('button', { name: 'Change' }).click();
  await page.screenshot({ path: info.outputPath('short.png'), animations: 'disabled' });
  await tablets.getByLabel('About how many tablets are left?').fill('30');
  await tablets.getByRole('button', { name: 'Save' }).click();
  await expect(tablets).toBeHidden();
});

test('what it uses can be taken away again, then said differently', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Cat treatment/ })
    .click();
  await sheet(page)
    .getByRole('button', { name: /^It uses/ })
    .click();
  await pick(page, 'No');
  await expect(sheet(page).getByRole('button', { name: /^It uses/ })).toContainText(
    'Nothing you buy',
  );
  await expect(sheet(page).getByRole('button', { name: /^For Miso/ })).toBeHidden();

  // One amount can become several without starting again.
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Cat treatment/ })
    .click();
  const uses = sheet(page).getByRole('button', { name: /^It uses/ });
  // Nobody asks again once it is set up, but nothing is claimed either.
  await expect(uses).toContainText('Nothing yet');
  await uses.click();
  await pick(page, 'Cat tablets');
  await pick(page, 'More than one');
  await sheet(page)
    .getByRole('button', { name: /^Who it is for/ })
    .click();
  await pick(page, 'Just one amount');
  await pick(page, '1 tablet');
  await sheet(page)
    .getByRole('button', { name: /^Someone else/ })
    .click();
  await say(page, 'First, who is this one for?', 'Miso', 'Next');
  await say(page, 'Who is it for?', 'Tofu', 'Next');
  await pick(page, 'Half a tablet');
  await expect(sheet(page).getByRole('button', { name: /^For Miso/ })).toContainText('1 tablet');
  await expect(sheet(page).getByRole('button', { name: /^For Tofu/ })).toContainText('Half');
});
