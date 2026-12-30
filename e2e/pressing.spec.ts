import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const badge = (page: Page, name: string) => card(page, name).locator('.badge');
const DAY = 24 * 60 * 60;

/** Noticed `ago` days ago, to last `lasts` days, and three to come. */
async function low(page: Page, name: string, lasts: number, ago = 0) {
  const { households } = await (await page.request.get('/api/session')).json();
  const base = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${base}${path}`, { method, data });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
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
    await expect(card(page, 'Beeswax')).toHaveClass('card waits');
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
