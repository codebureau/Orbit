import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const DAY_MS = 24 * 60 * 60 * 1000;
const card = (page: Page, name: string) => page.getByRole('region', { name });
const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
/** The Household is in Sydney, whatever zone the computer running this is in. */
const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * DAY_MS),
  );

async function add(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  await pick(page, 'Something done on set days');
}

async function part(page: Page, name: string, every: string, on: string) {
  await sheet(page).getByLabel('What is one of the parts?').fill(name);
  await pick(page, 'Next');
  await pick(page, every);
  await sheet(page).getByLabel(`When is ${name} next?`).fill(on);
  await pick(page, 'Save');
}

test('parts that take turns are set up one question at a time, then done with one tap', async ({
  page,
}, info) => {
  await page.goto('/');
  await add(page, 'Bins');
  await pick(page, 'Parts take turns');
  await part(page, 'general waste', 'Every week', day(1));
  await part(page, 'recycling', 'Every two weeks', day(1));
  await pick(page, 'No');
  await pick(page, 'At 7pm the day before');
  await page.screenshot({ path: info.outputPath('setting-up.png'), animations: 'disabled' });
  await pick(page, 'About 10am');
  await expect(sheet(page).getByRole('status')).toHaveText('General waste and recycling tomorrow.');
  await page.screenshot({ path: info.outputPath('all-known.png'), animations: 'disabled' });
  await pick(page, 'Close');

  const bins = card(page, 'Bins');
  await expect(bins).toContainText('Until about 10am tomorrow.');
  await page.screenshot({ path: info.outputPath('home.png'), animations: 'disabled' });
  await bins.getByRole('button', { name: 'Done' }).click();
  await expect(bins).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(bins).toBeVisible();
  await page.waitForTimeout(450); // Any sooner, in the same place, is the second half of a double tap.
  await bins.getByRole('button', { name: 'Done' }).click();
  await expect(bins).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(sheet(page).getByRole('button', { name: /Bins/ })).toContainText('General waste');
});

test('one occurrence can be moved and swapped, just that time', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name: /Bins/ }).click();
  const next = sheet(page).getByRole('button', { name: /^Next time/ });
  await next.click();
  await pick(page, 'Recycling');
  // Not due that week, so this adds it.
  await expect(next).toContainText('general waste and recycling');
  await next.click();
  await sheet(page).getByLabel('Another day').fill(day(9));
  await page.screenshot({ path: info.outputPath('once.png'), animations: 'disabled' });
  await pick(page, 'Save');
  await expect(sheet(page).getByRole('status')).toContainText('general waste');
  await page.reload();
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name: /Bins/ }).click();
  await next.click();
  await pick(page, 'Back to usual');
  await expect(next).not.toContainText('recycling');
});

test('a wrong day can be put right, and a part removed', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name: /Bins/ }).click();
  await sheet(page)
    .getByRole('button', { name: /^Recycling/ })
    .click();
  await sheet(page).getByLabel('What is it called?').fill('recycling');
  await pick(page, 'Next');
  await pick(page, 'Every four weeks');
  await sheet(page).getByLabel('When is recycling next?').fill(day(8));
  await pick(page, 'Save');
  await expect(sheet(page).getByRole('button', { name: /^Recycling/ })).toContainText(
    'Every four weeks',
  );
  await expect(sheet(page).getByRole('status')).toContainText('general waste and recycling');
  await sheet(page)
    .getByRole('button', { name: /^Recycling/ })
    .click();
  await pick(page, 'Remove recycling');
  await expect(sheet(page).getByRole('status')).not.toContainText('recycling');
});

test('answers can be changed part way, and a move onto another day put back', async ({
  page,
}, info) => {
  await page.goto('/');
  await add(page, 'Water filter');
  await pick(page, 'Parts take turns');
  await sheet(page)
    .getByRole('button', { name: /^What happens/ })
    .click();
  await pick(page, 'Always the same');
  await pick(page, 'Every four weeks');
  await sheet(page).getByLabel('When is it next?').fill(day(3));
  await pick(page, 'Save');
  // Left there, what is missing is asked next time rather than taken as said.
  await pick(page, 'Close');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Water filter/ })
    .click();
  await expect(sheet(page).getByText('Does it use up something you buy?')).toBeVisible();
  await pick(page, 'No');
  await pick(page, 'In the 8am summary that day');
  await pick(page, 'No, keep it for a few days');

  await sheet(page)
    .getByRole('button', { name: /^Another part/ })
    .click();
  await sheet(page).getByLabel('First, what is this one called?').fill('front');
  await pick(page, 'Next');
  await part(page, 'back', 'Every four weeks', day(5));
  const next = sheet(page).getByRole('button', { name: /^Next time/ });
  await expect(next).toContainText('front');
  await next.click();
  await sheet(page).getByLabel('Another day').fill(day(5));
  await pick(page, 'Save');
  await expect(next).toContainText('back and front');
  await expect(sheet(page).getByRole('button', { name: /^Front/ })).toContainText('usually');
  await next.click();
  await page.screenshot({ path: info.outputPath('joined.png'), animations: 'disabled' });
  await sheet(page)
    .getByRole('button', { name: /^Put .* back$/ })
    .click();
  await expect(next).not.toContainText('back');
  await pick(page, 'Remove');
});

test('one thing on set days, with no Cut-off, stays a few days and fits in large text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await add(page, 'Water plants');
  await pick(page, 'Always the same');
  await pick(page, 'Something else');
  await sheet(page).getByLabel('Every how many?').fill('10');
  await pick(page, 'Days');
  await pick(page, 'Next');
  await sheet(page).getByLabel('When is it next?').fill(day(0));
  await pick(page, 'Save');
  await pick(page, 'No');
  await pick(page, 'Another time');
  await sheet(page).getByLabel('What time?').fill('07:30');
  expect(await sheet(page).evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await pick(page, 'Save');
  await pick(page, 'No, keep it for a few days');
  await expect(sheet(page).getByRole('button', { name: /reminds you/ })).toContainText('7:30am');
  await pick(page, 'Close');
  await expect(card(page, 'Water plants')).toContainText('today');
  await page.clock.install({ time: Date.now() + 2 * DAY_MS });
  await page.goto('/');
  await expect(card(page, 'Water plants')).toContainText('was due');
});

test('a Routine can be removed, and that can be undone', async ({ page }) => {
  await page.goto('/');
  await card(page, 'Water plants').getByRole('button', { name: 'Change' }).click();
  await card(page, 'Water plants').getByRole('button', { name: 'Edit' }).click();
  await pick(page, 'Remove');
  await expect(card(page, 'Water plants')).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Water plants')).toBeVisible();
  // And moved from its card.
  const water = card(page, 'Water plants');
  if (await water.getByLabel('Another day').isHidden()) {
    await water.getByRole('button', { name: 'Change' }).click();
  }
  await water.getByLabel('Another day').fill(day(2));
  await water.getByRole('button', { name: 'Save' }).click();
  await expect(water).toBeHidden();
  await expect(page.getByText('just this time')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(water).toBeVisible();
});

test('in the Orbit view a Routine circles with everything else, with the same actions', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  const sky = page.getByRole('group', { name: /circling home/ });
  const water = sky.getByRole('button', { name: /^Water plants/ });
  await water.click();
  // Not for more than a week, so it is only in Everything.
  await expect(sky.getByRole('button', { name: /^Bins/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Everything .* nothing now$/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('orbit.png'), animations: 'disabled' });
  await card(page, 'Water plants').getByRole('button', { name: 'Done' }).click();
  await expect(card(page, 'Water plants')).toContainText('due ');
  await expect(water).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Water plants').getByRole('button', { name: 'Done' })).toBeVisible();
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
});
