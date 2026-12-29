import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const box = (page: Page) => sheet(page).getByRole('searchbox', { name: 'Find by name or note' });
const names = (page: Page) => sheet(page).locator('.things strong');

async function open(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /^Everything/ }).click();
}

test('something is found by its name or its note, and says why', async ({ page }, info) => {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const track = async (name: string, note?: string) => {
    const id = crypto.randomUUID();
    const added = await page.request.post(`${home}/tracked`, { data: { id, name, ago: 0 } });
    expect(added.ok()).toBe(true);
    if (!note) return;
    const answer = { data: { value: note, ago: 0 } };
    expect((await page.request.put(`${home}/items/${id}/answers/note`, answer)).ok()).toBe(true);
  };
  await track('Quince jelly', 'From the market.\nThe tall jar, not the squat one');
  for (const n of [1, 2, 3, 4, 5, 6, 7]) await track(`Jar label ${n}`);

  await open(page);
  await page.waitForTimeout(400); // Once it has slid up.
  const top = async () => (await box(page).boundingBox())?.y;
  const before = await top();
  await box(page).fill('squat');
  await expect(names(page)).toHaveText(['Quince jelly']);
  // It mustn't drop behind the keyboard as fewer are found.
  expect(await top()).toBe(before);
  await expect(sheet(page).locator('.because')).toHaveText('The tall jar, not the squat one');
  await expect(sheet(page).getByText('1 found.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('note.png'), animations: 'disabled' });

  // Opening it comes back to what was found.
  await sheet(page)
    .getByRole('button', { name: /^Quince jelly/ })
    .click();
  await expect(sheet(page)).toHaveAccessibleName('Quince jelly');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(box(page)).toHaveValue('squat');
  await expect(names(page)).toHaveText(['Quince jelly']);

  await box(page).fill('JELLY quin');
  await expect(names(page)).toHaveText(['Quince jelly']);
  await expect(sheet(page).locator('.because')).toHaveCount(0);
});

test('it works with the types, and says if what was found is hidden', async ({ page }) => {
  await open(page);
  await box(page).fill('quince');
  await sheet(page)
    .getByRole('group', { name: 'Show', exact: true })
    .getByRole('button', { name: 'To buy' })
    .click();
  await expect(sheet(page).getByText('Nothing found, and 1 more in what is hidden.')).toBeVisible();
  await box(page).fill('zzz');
  await expect(sheet(page).getByText('Nothing found.', { exact: true })).toBeVisible();
  await expect(names(page)).toHaveCount(0);
});

test('it works offline, and never keeps the panel from closing', async ({ page, context }) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await box(page).fill('squat');
  await expect(names(page)).toHaveText(['Quince jelly']);
  expect(asked.filter((url) => url.includes('squat'))).toEqual([]);
  await page.mouse.click(160, 4);
  await expect(sheet(page)).toBeHidden();
  // Opened again, it starts from everything.
  await page.getByRole('button', { name: /^Everything/ }).click();
  await expect(box(page)).toHaveValue('');
  expect(await names(page).count()).toBeGreaterThan(7);
  await context.setOffline(false);
});
