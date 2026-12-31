import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const line = (page: Page, name: string) =>
  card(page, name).getByRole('button', { name: new RegExp(`^${name}: `) });
const group = (page: Page, name: RegExp) =>
  page.getByRole('heading', { level: 2, name }).getByRole('button');
/** Longer than a second tap by accident. */
const pause = (page: Page) => page.waitForTimeout(450);
const DAY = 24 * 60 * 60;

async function low(page: Page, name: string, lasts: number, orderedAgo?: number, leads = 3) {
  const { households } = await (await page.request.get('/api/session')).json();
  const send = async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`/api/households/${households[0].id}${path}`, {
      method,
      data,
    });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
  const [id, lowId] = [randomUUID(), randomUUID()];
  const ago = (orderedAgo ?? 0) * DAY;
  await send('POST', '/items', { id, name, lowId, ago });
  await send('PUT', `/items/${id}/lead-time`, { days: leads, ago: 0 });
  await send('PUT', `/running-low/${lowId}/lasts`, { days: lasts, ago });
  if (orderedAgo !== undefined)
    await send('POST', `/items/${id}/orders`, { id: randomUUID(), ago });
}

test('what can wait is a line, which unfolds where it is', async ({ page }, info) => {
  await page.goto('/');
  await low(page, 'Bay leaves', 3);
  await low(page, 'Cork mats', 30);
  await low(page, 'Tile grout', 30, 1, 5);
  await low(page, 'Door wedge', 30, 9);
  await page.goto('/');
  // What needs someone, and what asks something, are whole.
  await expect(card(page, 'Bay leaves')).toHaveClass('card');
  await expect(card(page, 'Door wedge')).toHaveClass('card waits');
  await expect(card(page, 'Cork mats')).toHaveClass('card waits line');
  await expect(card(page, 'Cork mats').getByRole('button')).toHaveCount(1);
  await expect(line(page, 'Tile grout')).toHaveAttribute('aria-expanded', 'false');
  expect((await line(page, 'Tile grout').boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({
    path: info.outputPath('lines.png'),
    animations: 'disabled',
    fullPage: true,
  });

  await line(page, 'Tile grout').click();
  const fold = card(page, 'Tile grout').getByRole('button', { name: 'Show less: Tile grout' });
  await expect(fold).toBeFocused();
  await expect(card(page, 'Tile grout').getByRole('button', { name: /^Arrived/ })).toBeVisible();
  await pause(page);
  await fold.click();
  await expect(line(page, 'Tile grout')).toBeFocused();
});

test('a group closes, says if anything in it asks something, and stays closed', async ({
  page,
}, info) => {
  await page.goto('/');
  await group(page, /^On its way/).click();
  await expect(group(page, /^On its way · \d+ · \d+ questions?$/)).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(card(page, 'Tile grout')).toHaveCount(0);
  await expect(card(page, 'Door wedge')).toHaveCount(0);
  await expect(card(page, 'Cork mats')).toBeVisible();
  await page.reload();
  await expect(card(page, 'Cork mats')).toBeVisible();
  await expect(card(page, 'Door wedge')).toHaveCount(0);
  await expect(card(page, 'Tile grout')).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('closed.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await group(page, /^On its way/).click();
  await expect(card(page, 'Tile grout')).toBeVisible();
});

test('Compact, chosen in Settings, makes a line of what needs someone too', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Alex' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: /^Settings/ }).click();
  await pause(page);
  await expect(sheet.getByRole('button', { name: 'Roomy' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await sheet.getByRole('button', { name: 'Compact' }).click();
  // Home has already changed behind it.
  await expect(page.locator('.card.line').filter({ hasText: 'Bay leaves' })).toHaveCount(1);
  await page.reload();
  await expect(card(page, 'Bay leaves')).toHaveClass('card line');
  // Its button is beside it, even on a narrow phone with a wide font.
  await page.addStyleTag({ content: 'body, button { font-family: Verdana, "DejaVu Sans" }' });
  const says = await card(page, 'Bay leaves').getByRole('heading').boundingBox();
  const button = await card(page, 'Bay leaves')
    .getByRole('button', { name: /^Ordered/ })
    .boundingBox();
  expect(button?.y).toBeLessThan((says?.y ?? 0) + (says?.height ?? 0) / 2);
  await page.screenshot({ path: info.outputPath('wide-font.png'), animations: 'disabled' });
  // The same choice in Everything.
  await page.getByRole('button', { name: /^Everything/ }).click();
  await expect(sheet.getByRole('button', { name: 'Compact' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await pause(page);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // Late, so it asks which day, and the line stays where it was.
  const arrived = card(page, 'Door wedge').getByRole('button', { name: /^Arrived/ });
  await arrived.click();
  await expect(card(page, 'Door wedge').getByText('When did it arrive?')).toBeVisible();
  await expect(card(page, 'Door wedge')).toHaveClass('card waits line');
  await page.screenshot({
    path: info.outputPath('compact.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await pause(page);
  await card(page, 'Door wedge').getByRole('button', { name: 'Yesterday' }).click();
  await expect(card(page, 'Door wedge')).toHaveCount(0);

  await group(page, /^On its way/).click();
  // One tap still does the commonest thing, and what is asked next is not hidden in a line.
  await pause(page);
  await card(page, 'Bay leaves').getByRole('button', { name: 'Ordered: Bay leaves' }).click();
  await expect(card(page, 'Bay leaves').getByText('Where is it from?')).toBeVisible();
  // Once that is answered it stays whole, rather than folding under someone's finger.
  for (const question of ['Where is it from?', 'What did it cost?']) {
    await expect(card(page, 'Bay leaves').getByText(question)).toBeVisible();
    await pause(page);
    await card(page, 'Bay leaves').getByRole('button', { name: /^Skip/ }).click();
    await expect(card(page, 'Bay leaves').getByText(question)).toHaveCount(0);
  }
  await expect(card(page, 'Bay leaves')).toHaveClass('card waits');
  // Closing the group closes that too.
  await pause(page);
  await group(page, /^On its way/).click();
  await pause(page);
  await group(page, /^On its way/).click();
  await expect(card(page, 'Bay leaves')).toHaveCount(0);
  await page.reload();
  await expect(group(page, /^On its way/)).toBeVisible();
  await expect(card(page, 'Bay leaves')).toHaveCount(0);
  await group(page, /^On its way/).click();
  await expect(card(page, 'Bay leaves')).toHaveClass('card waits line');

  // Large text still fits.
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ path: info.outputPath('big.png'), animations: 'disabled' });
});

test('Orbit and a panel only have whole cards', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('orbit:1:compact', 'true'));
  await page.reload();
  await expect(page.locator('.card.line').first()).toBeVisible();
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(page.locator('.card').first()).toBeVisible();
  await expect(page.locator('.card.line')).toHaveCount(0);
});
