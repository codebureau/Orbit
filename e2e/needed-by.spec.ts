import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const DAY_MS = 24 * 60 * 60 * 1000;
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const wait = (page: Page) => page.waitForTimeout(450);
/** The Household is in Sydney, whatever zone the computer running this is in. */
const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * DAY_MS),
  );
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

test('something can be needed by a certain day, with a month’s notice', async ({ page }, info) => {
  test.setTimeout(30_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Plant feed');
  await pick(page, 'Add');
  await pick(page, 'Something I buy');
  // What else there is can be seen, and gone straight to.
  await expect(sheet(page).getByRole('group', { name: 'You can also say' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('also.png'), animations: 'disabled' });
  await fits(page);
  await pick(page, 'How long it takes to arrive');
  await pick(page, 'A few days');
  await wait(page);
  await sheet(page)
    .getByRole('button', { name: /^Orbit brings it up/ })
    .click();
  await pick(page, 'Something else');
  await sheet(page).getByLabel('About how many?').fill('9');
  await pick(page, 'Save');
  // Longer than can be kept, so it asks again.
  await expect(sheet(page).getByLabel('About how many?')).toBeVisible();
  await sheet(page).getByLabel('About how many?').fill('5');
  await pick(page, 'Save');
  await expect(sheet(page).getByRole('button', { name: /^Orbit brings it up/ })).toContainText(
    'Five weeks ahead',
  );
  await wait(page);
  await sheet(page)
    .getByRole('button', { name: /^Orbit brings it up/ })
    .click();
  await pick(page, 'A month');
  await expect(sheet(page).getByRole('button', { name: /^Orbit brings it up/ })).toContainText(
    'A month ahead',
  );
  await pick(page, 'Close');
  await wait(page);

  await page.getByRole('button', { name: 'Running low' }).first().click();
  await sheet(page).getByRole('button', { name: 'Plant feed' }).click();
  const feed = card(page, 'Plant feed');
  await wait(page);
  await feed.getByRole('button', { name: 'Needed by a certain day' }).click();
  await expect(feed.getByLabel('Which day is it needed by?')).toBeFocused();
  await feed.getByLabel('Which day is it needed by?').fill(day(14));
  await feed.getByRole('button', { name: 'Save' }).click();
  // Two weeks away, and still a day.
  await expect(feed).toContainText(/Order by/i);
  await expect(feed).toContainText('Needed by');
  await expect(feed.getByRole('button', { name: /^Needed by / })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await fits(page);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(feed).toContainText('Needed by');
  // At large text, nothing in the card is cut off.
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  await feed.getByRole('button', { name: 'Change: Plant feed' }).click();
  await expect(feed.getByRole('button', { name: /^Is it for something regular/ })).toBeVisible();
  const [inside, across] = await feed.evaluate((it) => [it.scrollWidth, it.clientWidth]);
  expect(inside).toBeLessThanOrEqual(across ?? 0);
});

test('from there, a Routine that uses it can say each day', async ({ page }, info) => {
  await page.goto('/');
  const feed = card(page, 'Plant feed');
  await feed.getByRole('button', { name: 'Change: Plant feed' }).click();
  await feed.getByRole('button', { name: /^Is it for something regular/ }).click();
  await pick(page, 'Always the same');
  await pick(page, 'Every month');
  // The day already given is offered.
  await expect(sheet(page).getByLabel('When is it next?')).toHaveValue(day(14));
  await pick(page, 'Save');
  await expect(sheet(page).getByRole('button', { name: /^It uses/ })).toContainText(
    'Plant feed, once you say how much',
  );
  await page.screenshot({ path: info.outputPath('routine.png'), animations: 'disabled' });
  await fits(page);
  await page.waitForLoadState('networkidle');
});

test('one already set up is asked whether it uses it, not taken to', async ({ page }) => {
  await page.goto('/');
  const feed = card(page, 'Plant feed').filter({ hasText: 'order by' });
  await feed.getByRole('button', { name: 'Change: Plant feed' }).click();
  await feed.getByRole('button', { name: /^Is it for something regular/ }).click();
  await expect(
    sheet(page).getByRole('group', { name: 'Does it use up something you buy?' }),
  ).toBeVisible();
  await pick(page, 'Plant feed');
  await expect(sheet(page).getByRole('button', { name: /^It uses/ })).toContainText('once you say');
  await sheet(page).getByLabel('What is one of them called?').fill('stick');
  await pick(page, 'Save');
  await pick(page, 'Just one amount');
  await pick(page, '1 stick');
  await expect(sheet(page).getByRole('button', { name: /^It uses/ })).toHaveText(/Plant feed$/);
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
});
