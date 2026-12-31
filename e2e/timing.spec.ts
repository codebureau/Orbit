import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { ask, unfold } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });
const DAY = 86_400;
const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);

async function api(page: Page) {
  const { households } = await (await page.request.get('/api/session')).json();
  return async (method: string, path: string, data: object = {}) => {
    const reply = await page.request.fetch(`/api/households/${households[0].id}${path}`, {
      method,
      data: { ago: 0, ...data },
    });
    expect(reply.status(), await reply.text()).toBe(200);
  };
}
/** Orders that came: days ago ordered, days it took, what was said. */
async function make(
  page: Page,
  name: string,
  orders: [ago: number, took: number, facts?: object][] = [],
  lead = 3,
) {
  const send = await api(page);
  const id = randomUUID();
  await send('POST', '/tracked', { id, name });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy' });
  await send('PUT', `/items/${id}/lead-time`, { days: lead });
  for (const [ago, took, facts = {}] of orders) {
    const order = randomUUID();
    await send('POST', `/items/${id}/orders`, { id: order, ago: ago * DAY });
    await send('PUT', `/orders/${order}/arrived`, { daysAgo: 0, ago: (ago - took) * DAY });
    for (const [what, value] of Object.entries(facts))
      await send('PUT', `/orders/${order}/facts/${what}`, { value });
  }
  return { id, send };
}
/** Everything else out of the way, as all these share one Household. */
async function alone(page: Page) {
  const { households } = await (await page.request.get('/api/session')).json();
  const { items } = await (
    await page.request.get(`/api/households/${households[0].id}/items`, {
      headers: { 'orbit-answer': 'everything' },
    })
  ).json();
  const send = await api(page);
  for (const { id } of items) await send('PUT', `/items/${id}/removed`);
}
test.beforeEach(async ({ page }) => alone(page));

test('tapping another card does not swap the question under a thumb', async ({ page }) => {
  await make(page, 'Dusters', [[2, 2]]);
  const { id, send } = await make(page, 'Tea', [[1, 1]]);
  await send('POST', `/items/${id}/running-low`, { id: randomUUID() });
  await page.goto('/');
  const asked = page.locator('.asking legend');
  const before = await asked.textContent();
  await card(page, 'Tea')
    .getByRole('button', { name: /^Change/ })
    .click();
  await wait(page);
  expect(before).toContain('Dusters');
  await expect(asked).toHaveText(before ?? '');
});

test('saying it is bought locally is not argued with at once', async ({ page }) => {
  await make(
    page,
    'Lamp oil',
    [
      [90, 5],
      [60, 5],
      [30, 5],
    ],
    5,
  );
  await page.goto('/');
  await expect(page.locator('.asking')).toHaveCount(0);
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Lamp oil/ })
    .click();
  await ask(page, /^It arrives in about/);
  await sheet(page).getByRole('button', { name: 'I buy it locally' }).click();
  await wait(page);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await wait(page);
  await expect(page.locator('.asking')).toHaveCount(0);
});

test('the keyboard keeps its place after saving a cost that has not changed', async ({ page }) => {
  const { id, send } = await make(page, 'Tea');
  const order = randomUUID();
  await send('POST', `/items/${id}/orders`, { id: order });
  await send('PUT', `/orders/${order}/facts/price`, { value: 900 });
  await send('PUT', `/orders/${order}/facts/supplier`, { value: 'Example Teas' });
  await page.goto('/');
  await unfold(card(page, 'Tea'));
  await card(page, 'Tea')
    .getByRole('button', { name: /^Change/ })
    .press('Enter');
  await card(page, 'Tea').getByRole('button', { name: 'Cost 9.00' }).press('Enter');
  await card(page, 'Tea').getByRole('button', { name: 'Save' }).press('Enter');
  await wait(page);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
});

test('the keyboard keeps its place after each answer', async ({ page }) => {
  await make(page, 'Dusters', [[2, 2]]);
  await make(page, 'Tea', [[1, 1]]);
  await page.goto('/');
  const places: (string | undefined)[] = [];
  for (let n = 0; n < 2; n += 1) {
    await page.locator('.asking').getByRole('button', { name: 'In time' }).focus();
    await page.keyboard.press('Enter');
    await wait(page);
    places.push(
      await page.evaluate(
        () => `${document.activeElement?.tagName} ${document.activeElement?.textContent}`,
      ),
    );
  }
  expect(places.filter((one) => one?.startsWith('BODY'))).toEqual([]);
});

test('a supplier typed another way is offered once', async ({ page }) => {
  const { id, send } = await make(page, 'Tea', [[60, 3, { supplier: 'example teas' }]]);
  await send('POST', `/items/${id}/orders`, { id: randomUUID() });
  await make(page, 'Honey', [[20, 3, { supplier: 'Example Teas' }]]);
  const next = await make(page, 'Mugs', [
    [50, 3, { supplier: 'EXAMPLE teas' }],
    [10, 3, { supplier: 'Example Teas' }],
  ]);
  expect(next.id).toBeTruthy();
  await page.goto('/');
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page).getByRole('button', { name: /^Mugs/ }).click();
  await sheet(page).getByRole('button', { name: 'What has happened' }).click();
  await sheet(page)
    .locator('.happened')
    .last()
    .getByRole('button', { name: /^Change/ })
    .click();
  await sheet(page)
    .getByRole('button', { name: /^From / })
    .click();
  const names = await sheet(page)
    .getByRole('group', { name: 'Where is it from?' })
    .getByRole('button')
    .allTextContents();
  expect(names.filter((one) => /example teas/i.test(one))).toHaveLength(1);
});

test('a name with nothing to see in it is refused where it is typed', async ({ page }) => {
  const { id, send } = await make(page, 'Tea');
  await send('POST', `/items/${id}/orders`, { id: randomUUID() });
  await page.goto('/');
  // Nowhere has been used before, so there is only the box.
  await expect(card(page, 'Tea').getByRole('button', { name: 'Somewhere else' })).toHaveCount(0);
  await card(page, 'Tea').getByLabel('Where is it from?').fill('\u200b');
  await card(page, 'Tea').getByRole('button', { name: 'Save' }).click();
  await wait(page);
  await expect(card(page, 'Tea')).toContainText('That needs a name, or a web address.');
});
