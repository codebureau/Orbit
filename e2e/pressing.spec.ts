import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

// Orbit only has room for a few, so the first is over before more are made.
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const badge = (page: Page, name: string) => card(page, name).locator('.badge');
const DAY = 24 * 60 * 60;

async function sender(page: Page) {
  const { households } = await (await page.request.get('/api/session')).json();
  const base = `/api/households/${households[0].id}`;
  return async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${base}${path}`, { method, data });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
}

/** Noticed `ago` days ago, to last `lasts` days, and three to come. */
async function low(page: Page, name: string, lasts: number, ago = 0) {
  const send = await sender(page);
  const [id, lowId] = [randomUUID(), randomUUID()];
  await send('POST', '/items', { id, name, lowId, ago: ago * DAY });
  await send('PUT', `/items/${id}/lead-time`, { days: 3, ago: 0 });
  await send('PUT', `/running-low/${lowId}/lasts`, { days: lasts, ago: ago * DAY });
}

test('what needs someone looks it, more as its day comes and goes', async ({ page }, info) => {
  await page.goto('/');
  await low(page, 'Wild bird seed', 3, 9);
  await low(page, 'Firelighters', 3);
  // Tomorrow, so it is first on its ring, which only holds a few.
  await low(page, 'Matches', 4);
  await low(page, 'Beeswax', 30);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await expect(badge(page, 'Wild bird seed')).toHaveClass('badge overdue');
    await expect(badge(page, 'Firelighters')).toHaveClass('badge now');
    await expect(badge(page, 'Matches')).toHaveClass('badge soon');
    await expect(badge(page, 'Beeswax')).toHaveClass('badge');
    await expect(card(page, 'Matches')).toHaveClass('card');
    await expect(card(page, 'Beeswax')).toHaveClass('card waits line');
    const looks = await page
      .locator('.badge')
      .evaluateAll((all) => all.map((one) => getComputedStyle(one).backgroundColor));
    expect(new Set(looks).size).toBeGreaterThanOrEqual(4);
    await page.screenshot({
      path: info.outputPath(`${colorScheme}.png`),
      animations: 'disabled',
      fullPage: true,
    });
  }
  // The same in Orbit.
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  const circling = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}: `) });
  await expect(circling('Wild bird seed')).toHaveClass('circling overdue');
  await expect(circling('Firelighters')).toHaveClass('circling now');
  await expect(circling('Matches')).toHaveClass('circling soon');
  await page.screenshot({ path: info.outputPath('orbit.png'), animations: 'disabled' });
  // Once it is dealt with, it stays back.
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await page.waitForTimeout(450);
  await card(page, 'Firelighters').getByRole('button', { name: 'Ordered: Firelighters' }).click();
  await expect(card(page, 'Firelighters')).toHaveClass('card waits');
  await expect(badge(page, 'Firelighters')).toHaveClass('badge');
});

/** For today where the Household is, every week. */
async function weekly(page: Page, name: string, cutOff?: string) {
  const send = await sender(page);
  const id = randomUUID();
  await send('POST', '/routines', { id, name, ago: 0 });
  await send('PUT', `/routines/${id}/parts/${randomUUID()}`, {
    version: randomUUID(),
    name: null,
    every: 1,
    unit: 'week',
    startsOn: new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' }),
    ago: 0,
  });
  if (cutOff) await send('PUT', `/routines/${id}/cut-off`, { value: cutOff, ago: 0 });
}

test('what needs you is in one order, with what repeats mixed in', async ({ page }, info) => {
  await page.goto('/');
  await low(page, 'Kindling', 4);
  await weekly(page, 'Water the ferns');
  await low(page, 'Lamp wicks', 3);
  await weekly(page, 'Put the crate out', '23:59');
  await low(page, 'Bird table', 2);
  await page.goto('/');
  await expect(card(page, 'Kindling')).toBeVisible();
  const made = ['Bird table', 'Put the crate out', 'Water the ferns', 'Lamp wicks', 'Kindling'];
  const shown = () =>
    page
      .locator('.cards')
      .getByRole('region')
      .evaluateAll((all) => all.map((one) => one.getAttribute('aria-label') ?? ''));
  const ours = async () => (await shown()).filter((name) => made.includes(name));
  expect(await ours()).toEqual(made);
  await page.screenshot({
    path: info.outputPath('order.png'),
    animations: 'disabled',
    fullPage: true,
  });
  // The question after Got it is where its card was, even between a Routine and an Item.
  await card(page, 'Lamp wicks').getByRole('button', { name: 'Got it: Lamp wicks' }).click();
  await expect(card(page, 'Lamp wicks')).toHaveCount(0);
  const ask = page.locator('.asking').filter({ hasText: 'Lamp wicks' });
  await expect(ask).toBeVisible();
  const [above, asked, below] = await Promise.all(
    [card(page, 'Water the ferns'), ask, card(page, 'Kindling')].map((one) => one.boundingBox()),
  );
  expect(above?.y).toBeLessThan(asked?.y ?? 0);
  expect(asked?.y).toBeLessThan(below?.y ?? 0);
});
