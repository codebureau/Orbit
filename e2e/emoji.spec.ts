import { expect, type Page, test } from '@playwright/test';
import { ask, line } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = async (page: Page, name: string) => {
  await sheet(page).getByRole('button', { name, exact: true }).click();
  await page.waitForTimeout(450);
};
const row = (page: Page, name: string) => sheet(page).locator('.things strong', { hasText: name });

async function add(page: Page, name: string, what: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  if (what === 'Set days of the week or month') await pick(page, 'Something that repeats');
  if (what) await pick(page, what);
}
async function openThing(page: Page, name: string) {
  await page.getByRole('button', { name: /^Everything/ }).click();
  await sheet(page)
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
}

test('one that fits is offered, and shows before the name once someone picks it', async ({
  page,
}, info) => {
  await page.goto('/');
  await add(page, 'Rabbit hay', 'Something I buy');
  await ask(page, /^Emoji/);
  const offered = sheet(page).getByRole('group', { name: 'Which emoji?' });
  await expect(offered.getByRole('button').first()).toHaveText('🐇');
  await page.screenshot({ path: info.outputPath('ask.png'), animations: 'disabled' });
  await pick(page, '🐇');
  await expect(await line(page, /^Emoji/)).toContainText('🐇');
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
  await page.reload();

  // A screen reader hears only the name.
  await page.getByRole('button', { name: /^Everything/ }).click();
  await expect(row(page, 'Rabbit hay')).toHaveText('🐇\u00a0Rabbit hay');
});

test('one of someone’s own can be typed instead, but nothing else can', async ({ page }) => {
  await page.goto('/');
  await openThing(page, 'Rabbit hay');
  await ask(page, /^Emoji/);
  await pick(page, 'Another');
  await sheet(page).getByLabel('Which emoji?').fill('hay');
  await pick(page, 'Save');
  await expect(sheet(page).getByText('That needs to be just one emoji.')).toBeVisible();
  await sheet(page).getByLabel('Which emoji?').fill('🌾');
  await pick(page, 'Save');
  await expect(await line(page, /^Emoji/)).toContainText('🌾');
  await pick(page, 'Close');

  await page.waitForLoadState('networkidle');
});

test('it is on cards but not in Orbit, and can be taken away', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Rabbit hay', exact: true }).click();
  const card = page.getByRole('region', { name: 'Rabbit hay', exact: true });
  await expect(card.locator('h3')).toContainText('🌾\u00a0Rabbit hay');

  // Not in Orbit, where there is no room for it.
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  const planet = page.locator('.sky button', { hasText: 'Rabbit hay' });
  await expect(planet).toBeVisible();
  await expect(planet).not.toContainText('🌾');
  await page.getByRole('button', { name: 'Cards', exact: true }).click();

  await openThing(page, 'Rabbit hay');
  await ask(page, /^Emoji/);
  await pick(page, 'None');
  await expect(await line(page, /^Emoji/)).toContainText('Add');
  await pick(page, 'Close');
  await expect(card.locator('h3')).not.toContainText('🌾');
  await page.waitForLoadState('networkidle');
});

test('one typed in a name is kept apart once someone says so, and the name still finds it', async ({
  page,
}) => {
  await page.goto('/');
  await add(page, '🪴 Water the ferns', 'Set days of the week or month');
  await ask(page, /^Emoji/);
  await expect(sheet(page).getByText('Keep 🪴 apart from the name?')).toBeVisible();
  await pick(page, 'Keep it apart');
  await expect(sheet(page).getByRole('heading', { level: 2 })).toHaveText('Water the ferns');
  await expect(await line(page, /^Emoji/)).toContainText('🪴');
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
  await page.reload();

  // Typed again with it, it is the one already here.
  await add(page, '🪴 water the ferns', '');
  await expect(sheet(page).getByRole('heading', { level: 2 })).toHaveText('Water the ferns');
  await pick(page, 'Close');
  await page.getByRole('button', { name: /^Everything/ }).click();
  await expect(row(page, 'Water the ferns')).toHaveText('🪴\u00a0Water the ferns');
  await sheet(page).getByRole('searchbox').fill('🪴');
  await expect(sheet(page).locator('.things strong')).toHaveCount(1);
});
