import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const asking = (page: Page) => page.locator('.card.asking');
const sheet = (page: Page) => page.getByRole('dialog');
/** Two taps in one place are taken as one, so each waits. */
const pause = (page: Page) => page.waitForTimeout(450);
async function low(page: Page, name: string, days: number) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const id = randomUUID();
  const send = async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${home}${path}`, { method, data: { ago: 0, ...data } });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
  await send('POST', '/items', { id, name, lowId: randomUUID() });
  await send('PUT', `/items/${id}/lead-time`, { days });
}
async function gotIt(page: Page, name: string) {
  await pause(page);
  await card(page, name)
    .getByRole('button', { name: /^Got it/ })
    .click();
  await expect(card(page, name)).toHaveCount(0);
}

test('Got it is one tap, then where from and what it cost are asked where the card was', async ({
  page,
}, info) => {
  test.setTimeout(30_000);
  await low(page, 'Mint tea', 9);
  await low(page, 'Lemon tea', 8);
  await low(page, 'Green tea', 7);
  await page.goto('/');
  await expect(card(page, 'Mint tea')).toBeVisible();
  await gotIt(page, 'Lemon tea');
  const ask = asking(page).filter({ hasText: 'Lemon tea' });
  await expect(ask.getByRole('group', { name: 'Where did you get Lemon tea?' })).toBeVisible();
  await expect(ask).toContainText('Next: what it cost');
  await page.screenshot({ path: info.outputPath('from.png'), animations: 'disabled' });
  // Between the cards it was between.
  const top = async (what: ReturnType<typeof card>) => (await what.boundingBox())?.y ?? 0;
  expect(await top(card(page, 'Mint tea'))).toBeLessThan(await top(ask));
  expect(await top(ask)).toBeLessThan(await top(card(page, 'Green tea')));

  await pause(page);
  await ask.getByRole('button', { name: /^(Somewhere else|Say where)$/ }).click();
  await ask.getByLabel('Where did you get Lemon tea?').fill('Example Teas');
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(ask.getByLabel('What did Lemon tea cost?')).toBeVisible();
  // It carries on from there, rather than from the top.
  await expect(ask.locator('.next')).toBeFocused();
  await page.screenshot({ path: info.outputPath('cost.png'), animations: 'disabled' });
  // What was got can still be undone, and is asked about again if it is got again.
  await pause(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Lemon tea')).toBeVisible();
  await expect(ask).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('with no connection it is kept, and can be put right in what has happened', async ({
  page,
}) => {
  test.setTimeout(30_000);
  await page.goto('/');
  await expect(card(page, 'Lemon tea')).toBeVisible();
  await page.route('**/api/households/**', (route) => route.abort());
  await gotIt(page, 'Lemon tea');
  const ask = asking(page).filter({ hasText: 'Lemon tea' });
  await pause(page);
  await ask.getByRole('button', { name: /^(Somewhere else|Say where)$/ }).click();
  await ask.getByLabel('Where did you get Lemon tea?').fill('Example Teas');
  await ask.getByRole('button', { name: 'Save' }).click();
  await pause(page);
  await ask.getByLabel('What did Lemon tea cost?').fill('6.40');
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(ask).toHaveCount(0);
  await page.unroute('**/api/households/**');
  await page.reload();
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Lemon tea/ })
    .click();
  await sheet(page).getByRole('button', { name: 'What has happened' }).click();
  const got = sheet(page).locator('.happened').filter({ hasText: 'Got it' });
  await expect(got).toContainText('From Example Teas, 6.40.');
  await got.getByRole('button', { name: /^Change/ }).click();
  await pause(page);
  await sheet(page).getByRole('button', { name: /^Cost/ }).click();
  await sheet(page).getByLabel('What did it cost?').fill('7.20');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(got).toContainText('From Example Teas, 7.20.');
});

test('it can be left alone or skipped, and the next has the place to tap', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/');
  await gotIt(page, 'Mint tea');
  // Never answered. The next one takes over.
  await gotIt(page, 'Green tea');
  await expect(asking(page).filter({ hasText: 'Mint tea' })).toHaveCount(0);
  const ask = asking(page).filter({ hasText: 'Green tea' });
  await pause(page);
  // Somewhere used before is one tap.
  await ask
    .getByRole('group')
    .getByRole('button', { name: /^Example/ })
    .first()
    .click();
  await expect(ask.getByLabel('What did Green tea cost?')).toBeVisible();
  await pause(page);
  await ask.getByRole('button', { name: 'Skip: Green tea' }).click();
  await expect(ask).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Everything' })).toBeVisible();
  await expect(asking(page).filter({ hasText: /Green tea|Mint tea/ })).toHaveCount(0);
});
