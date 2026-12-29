import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const DAY_MS = 24 * 60 * 60 * 1000;
const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
/** The Household is in Sydney, whatever zone the computer running this is in. */
const day = (from: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + from * DAY_MS),
  );
async function say(page: Page, question: string, answer: string, action = 'Save') {
  await sheet(page).getByLabel(question).fill(answer);
  await pick(page, action);
}
async function add(page: Page, name: string, kind: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  await pick(page, kind);
}
/** Everything that has this name. */
async function named(page: Page, name: string) {
  await page.getByRole('button', { name: 'Everything' }).click();
  return sheet(page).locator('.things button').filter({ hasText: name });
}
const asks = (page: Page, question: string) =>
  expect(sheet(page).getByRole('group', { name: question })).toBeVisible();
const FOR = 'Is it for something done on set days?';
const USES = 'Does it use up something you buy?';

test('starting from what is bought reaches the pair', async ({ page }, info) => {
  await page.goto('/');
  await add(page, 'Fern food', 'Something I buy');
  await asks(page, FOR);
  await page.screenshot({ path: info.outputPath('from-buying.png'), animations: 'disabled' });
  await pick(page, 'Something new');
  await pick(page, 'Always the same');
  await pick(page, 'Every month');
  await say(page, 'When is it next?', day(20));
  await say(page, 'What is one of them called?', 'stick');
  await pick(page, 'Just one amount');
  await pick(page, '1 stick');
  await expect(sheet(page).getByRole('button', { name: /^It uses/ })).toContainText('Fern food');
  await pick(page, 'Close');

  // Each says so, and leads to the other.
  const both = await named(page, 'Fern food');
  await expect(both).toHaveCount(2);
  await both.first().click();
  await sheet(page)
    .getByRole('button', { name: /^It is for/ })
    .click();
  await sheet(page)
    .getByRole('button', { name: /^Fern food What uses it/ })
    .click();
  await sheet(page)
    .getByRole('button', { name: /^It uses/ })
    .click();
  await page.screenshot({ path: info.outputPath('uses.png'), animations: 'disabled' });
  await sheet(page)
    .getByRole('button', { name: /^Fern food How much/ })
    .click();
  await expect(sheet(page).getByRole('button', { name: /^It is for/ })).toContainText('Fern food');
  await page.waitForLoadState('networkidle');
});

test('starting from what is done reaches the same pair', async ({ page }, info) => {
  await page.goto('/');
  await add(page, 'Pond care', 'Something done on set days');
  await pick(page, 'Always the same');
  await pick(page, 'Every month');
  await say(page, 'When is it next?', day(20));
  await asks(page, USES);
  await page.screenshot({ path: info.outputPath('from-doing.png'), animations: 'disabled' });
  await pick(page, 'Something new');
  await expect(sheet(page).getByLabel('What is it?')).toHaveValue('Pond care');
  await pick(page, 'Next');
  await say(page, 'What is one of them called?', 'sachet');
  await pick(page, 'Just one amount');
  await pick(page, '1 sachet');
  await pick(page, 'Close');
  const both = await named(page, 'Pond care');
  await expect(both).toHaveCount(2);
  await both.first().click();
  await expect(sheet(page).getByRole('button', { name: /^It is for/ })).toContainText('Pond care');
  await page.waitForLoadState('networkidle');
});

test('leaving a new one with nothing said doesn’t leave it behind', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Moss spray', 'Something I buy');
  await pick(page, 'Something new');
  await asks(page, 'Is it always the same, or do different parts take turns?');
  await pick(page, 'Close');
  await expect(await named(page, 'Moss spray')).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(await named(page, 'Moss spray')).toHaveCount(1);
});

test('two made apart with the same name are offered to each other, and no is kept', async ({
  page,
}, info) => {
  test.setTimeout(20_000);
  await page.goto('/');
  for (const name of ['Vase tabs', 'Lawn feed']) {
    await add(page, name, 'Something done on set days');
    await pick(page, 'Always the same');
    await pick(page, 'Every month');
    await say(page, 'When is it next?', day(20));
    await pick(page, 'Close');
    await page.getByRole('button', { name: 'Running low', exact: true }).click();
    await sheet(page).getByLabel('Something else').fill(name);
    await pick(page, 'Add');
    await page.waitForTimeout(450);
  }
  const offer = (name: string) =>
    page.getByRole('group', { name: new RegExp(`^You buy ${name}, and do ${name}`) });
  // One thing is asked at a time, and what other tests left comes first.
  const asked = page.locator('.asking');
  await expect(asked).toBeVisible();
  for (let left = 10; left > 0 && !(await offer('Vase tabs').isVisible()); left -= 1) {
    await asked.getByRole('button').last().click();
    await page.waitForTimeout(450);
  }
  await expect(offer('Vase tabs')).toBeVisible();
  await page.screenshot({ path: info.outputPath('offer.png'), animations: 'disabled' });
  await offer('Vase tabs').getByRole('button', { name: 'No' }).click();
  await expect(offer('Lawn feed')).toBeVisible();
  await page.waitForTimeout(450);
  await offer('Lawn feed').getByRole('button', { name: 'Yes' }).click();
  await say(page, 'What is one of them called?', 'tab');
  await pick(page, 'Just one amount');
  await pick(page, '1 tab');
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Everything' })).toBeVisible();
  await expect(page.getByRole('group', { name: /^You buy/ })).toHaveCount(0);
});
