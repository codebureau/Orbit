import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);

async function drag(page: Page, by: number, slowly = false) {
  // Risen all the way first.
  await page.waitForTimeout(300);
  const title = await sheet(page).getByRole('heading').first().boundingBox();
  if (!title) throw new Error('No panel');
  const [x, y] = [title.x + 20, title.y + 5];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + by, { steps: slowly ? 5 : 2 });
  if (slowly) await page.waitForTimeout(500);
  await page.mouse.up();
  await page.waitForTimeout(300);
}

test('a card leads to everything about it, and straight to its note', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low' }).click();
  await sheet(page).getByRole('textbox').fill('Lamp oil');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  const oil = card(page, 'Lamp oil');
  // Just reported, so its quick answers are already open.
  await oil.getByRole('button', { name: 'Add a note: Lamp oil' }).click();
  await wait(page);
  await expect(sheet(page).getByRole('button')).toHaveText(['', 'Save', 'Leave it as it is']);
  await page.screenshot({ path: info.outputPath('only.png'), animations: 'disabled' });
  await sheet(page).getByRole('textbox').fill('The blue bottle');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  // Back where it was, without closing anything.
  await expect(sheet(page)).toHaveCount(0);
  await expect(oil).toContainText('The blue bottle');
  await wait(page);
  await oil.getByRole('button', { name: 'Edit: Lamp oil' }).click();
  await expect(sheet(page)).toHaveAccessibleName('Lamp oil');
  await expect(sheet(page).getByRole('button', { name: 'Remove' })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
});

test('a panel closes by its cross, dragging down or tapping outside', async ({ page }) => {
  await page.goto('/');
  const open = async () => {
    await page.getByRole('button', { name: /^Everything/ }).click();
    await expect(sheet(page)).toBeVisible();
  };
  await open();
  await drag(page, 30, true);
  await expect(sheet(page)).toBeVisible();
  await drag(page, 200, true);
  await expect(sheet(page)).toHaveCount(0);
  await open();
  // A flick: not far enough to close it, but quick, even on a busy computer.
  await drag(page, 100);
  await expect(sheet(page)).toHaveCount(0);
  await open();
  await page.waitForTimeout(300);
  await page.mouse.click(5, 5);
  await expect(sheet(page)).toHaveCount(0);

  // With a finger, which the browser would otherwise take for scrolling.
  await open();
  await page.waitForTimeout(300);
  const touch = await page.context().newCDPSession(page);
  const title = await sheet(page).getByRole('heading').first().boundingBox();
  const [x, y] = [(title?.x ?? 0) + 20, (title?.y ?? 0) + 5];
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', by = 0) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + by }],
    });
  await send('touchStart');
  for (const by of [20, 60, 120, 180]) await send('touchMove', by);
  await send('touchEnd');
  await expect(sheet(page)).toHaveCount(0);

  // However far down the list, the cross is there.
  await page.setViewportSize({ width: 320, height: 420 });
  await open();
  await sheet(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
});

test('nothing typed is lost to a stray drag or tap', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const name = sheet(page).getByLabel('Something to keep track of');
  await expect(name).toBeFocused();
  await name.fill('Matches');
  await drag(page, 250, true);
  await expect(name).toHaveValue('Matches');
  await page.mouse.click(5, 5);
  await expect(name).toHaveValue('Matches');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveCount(0);
});

test('a panel’s top stays readable with large, wide letters', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.addStyleTag({
    content:
      "html { font-size: 200% !important } :root, :root * { font-family: Verdana, 'DejaVu Sans' !important }",
  });
  await page.getByRole('button', { name: 'Everything' }).click();
  for (const name of ['Everything', 'What has happened']) {
    if (name !== 'Everything') await sheet(page).getByRole('button', { name }).click();
    await expect(sheet(page)).toHaveAccessibleName(name);
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
    const top = sheet(page).locator('header');
    // Neither is squeezed until it takes a line for every letter.
    const { height = 0 } = (await top.boundingBox()) ?? {};
    expect(height).toBeLessThan(260);
    const compact = await top.getByRole('button', { name: 'Compact' }).boundingBox();
    expect(compact?.width).toBeGreaterThan(compact?.height ?? 0);
    const cross = await top.getByRole('button', { name: 'Close' }).boundingBox();
    expect((cross?.x ?? 0) + (cross?.width ?? 0)).toBeLessThanOrEqual(320);
    expect(cross?.width).toBeGreaterThanOrEqual(44);
  }
});
