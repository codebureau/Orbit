import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const card = (page: Page, name: string) => page.getByRole('region', { name });
const planet = (page: Page, name: string) =>
  page.getByRole('group', { name: /circling home/ }).getByRole('button', { name });

async function open(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
}

async function runningLow(page: Page, name: string) {
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/What is it|Something else/).fill(name);
  await sheet.getByRole('button', { name: 'Add' }).click();
}

test('the Orbit view does what the cards do, and is remembered', async ({ page }) => {
  await page.goto('/');
  await runningLow(page, 'Printer ink');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await planet(page, 'Printer ink').click();
  await expect(planet(page, 'Printer ink')).toHaveAttribute('aria-pressed', 'true');

  await card(page, 'Printer ink').getByRole('button', { name: 'Ordered' }).click();
  await expect(planet(page, 'Printer ink')).toHaveAccessibleName(/on its way/i);
  await expect(card(page, 'Printer ink').getByRole('button', { name: 'Arrived' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Printer ink').getByRole('button', { name: 'Ordered' })).toBeVisible();

  await page.reload();
  await expect(planet(page, 'Printer ink')).toBeVisible();
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await expect(page.getByRole('group', { name: /circling home/ })).toBeHidden();
});

test('only the picked Item shows its card, and a new one is picked', async ({ page }) => {
  await open(page);
  await planet(page, 'Printer ink').click();
  await runningLow(page, 'Dish soap');
  await expect(planet(page, 'Dish soap')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Dish soap')).toBeVisible();
  await expect(card(page, 'Printer ink')).toBeHidden();
});

for (const [name, size] of [
  ['large text on a small screen', { width: 320, text: '200%' }],
  ['a small screen', { width: 320, text: '100%' }],
] as const) {
  test(`everything stays reachable with ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: 640 });
    await open(page);
    await page.addStyleTag({ content: `html { font-size: ${size.text} !important }` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(size.width);
    await planet(page, 'Dish soap').click();
    await expect(card(page, 'Dish soap')).toBeVisible();
  });
}

test('the logo keeps circling in both views, and stays still for anyone who prefers that', async ({
  page,
}) => {
  const moon = page.locator('.moon');
  const moving = () => moon.evaluate((it) => it.getAnimations().length);
  await page.goto('/');
  for (const view of ['Orbit', 'Cards']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(moon).toHaveCount(1);
    await expect(moon).toBeVisible();
    expect(await moving()).toBe(1);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await moving()).toBe(0);
});

test('a double tap only does the first thing', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 1200 }); // So nothing scrolls between the taps.
  await open(page);
  await planet(page, 'Dish soap').click();
  const soap = card(page, 'Dish soap');
  for (const [first, next] of [
    ['Ordered', 'Arrived'],
    ['Arrived', 'Running low'],
  ] as const) {
    const press = soap.getByRole('button', { name: first });
    const button = await press.boundingBox();
    if (!button) throw new Error(`No ${first}`);
    const [x, y] = [button.x + 20, button.y + button.height / 2];
    await page.touchscreen.tap(x, y);
    await expect(soap.getByRole('button', { name: next })).toBeVisible();
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(450); // Long enough for the second to have done something.
    await expect(soap.getByRole('button', { name: next })).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  }
});

test('the card stays when something more urgent turns up, and a typed name finds its card', async ({
  page,
}) => {
  await open(page);
  await runningLow(page, 'Bin bags');
  await page.reload();
  const shown = page.getByRole('group', { name: /circling home/ }).locator('[aria-pressed=true]');
  const name = (await shown.getAttribute('aria-label')) ?? '';
  const answer = await page.request.get('/api/session');
  const { households } = await answer.json();
  const post = await page.request.post(`/api/households/${households[0].id}/items`, {
    data: { id: crypto.randomUUID(), name: 'Tea', lowId: crypto.randomUUID(), ago: 3 * 86_400 },
  });
  expect(post.ok()).toBe(true);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(planet(page, 'Tea')).toBeVisible();
  await expect(shown).toHaveAttribute('aria-label', name);
  await runningLow(page, 'tea');
  await expect(planet(page, 'Tea')).toHaveAttribute('aria-pressed', 'true');
});
