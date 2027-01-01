import { expect, type Page, test } from '@playwright/test';
import { ask, line } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);
const NAME = 'Water filter';

/** As a phone takes it: far bigger than is kept, with where it was taken written inside. */
async function taken(page: Page, colour: string) {
  const url = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 4000;
    const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    for (let y = 0; y < 4000; y += 20) {
      for (let x = 0; x < 3000; x += 20) {
        pen.fillStyle = Math.random() < 0.5 ? fill : `hsl(${Math.random() * 360} 60% 60%)`;
        pen.fillRect(x, y, 20, 20);
      }
    }
    pen.fillStyle = fill;
    pen.fillRect(600, 800, 1800, 2400);
    return canvas.toDataURL('image/jpeg', 0.95);
  }, colour);
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  const inside = Buffer.from('Exif\0\0GPS:SAMPLE-PLACE');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(inside.length + 2);
  return {
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([
      bytes.subarray(0, 2),
      Buffer.from([0xff, 0xe1]),
      length,
      inside,
      bytes.subarray(2),
    ]),
  };
}

const choose = async (page: Page, colour: string) =>
  sheet(page)
    .locator('input[aria-label="Choose a photo"]')
    .setInputFiles(await taken(page, colour));
const loaded = (page: Page, where = card(page, NAME)) =>
  expect
    .poll(() => where.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(300);
const source = (page: Page) => card(page, NAME).locator('img').getAttribute('src');

test('a photo is made small, shows on the card, and opens in full', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await sheet(page)
    .getByLabel(/What is it|Something else/)
    .fill(NAME);
  await sheet(page).getByRole('button', { name: 'Add', exact: true }).click();
  await wait(page);
  await card(page, NAME)
    .getByRole('button', { name: `Edit: ${NAME}` })
    .click();
  await ask(page, /^Photo Add/);
  await expect(sheet(page).getByRole('button', { name: 'Take a photo' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('ask.png'), animations: 'disabled' });

  // Something that isn't one says so, and it can be tried again.
  await sheet(page)
    .locator('input[aria-label="Choose a photo"]')
    .setInputFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no') });
  await expect(sheet(page).getByRole('alert')).toContainText('Try another');

  const sending = page.waitForRequest((request) => request.url().endsWith('/photo'));
  await choose(page, 'teal');
  const sent = Buffer.from((await sending).postDataJSON().data, 'base64');
  expect(sent.length).toBeLessThanOrEqual(100_000);
  expect(sent.length).toBeGreaterThan(10_000);
  expect(sent.includes('SAMPLE-PLACE')).toBe(false);
  await expect(await line(page, /^Photo Change/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('sheet.png'), animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Close' }).click();

  await loaded(page);
  const small = await card(page, NAME).locator('.photo img').boundingBox();
  expect(small).toMatchObject({ width: 56, height: 56 });
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await wait(page);
  await card(page, NAME)
    .getByRole('button', { name: `Photo: ${NAME}` })
    .click();
  await loaded(page, sheet(page));
  await page.screenshot({ path: info.outputPath('whole.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('with text at twice the size, the name still has the width of the card', async ({ page }) => {
  await page.goto('/');
  await loaded(page);
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const name = await card(page, NAME).getByRole('heading').boundingBox();
  expect(name?.width).toBeGreaterThan(120);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('replacing it, or taking it away, can be undone from its card', async ({ page }) => {
  await page.goto('/');
  await loaded(page);
  const first = await source(page);
  const change = async () => {
    await card(page, NAME)
      .getByRole('button', { name: `Photo: ${NAME}` })
      .click();
    await sheet(page).getByRole('button', { name: 'Change the photo' }).click();
    await wait(page);
  };
  await change();
  await choose(page, 'tomato');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByText(`New photo: ${NAME}`)).toBeVisible();
  await expect.poll(() => source(page)).not.toBe(first);
  await wait(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => source(page)).toBe(first);
  await loaded(page);
  await wait(page);

  await change();
  await sheet(page).getByRole('button', { name: 'Take it away' }).click();
  await expect(card(page, NAME).locator('img')).toHaveCount(0);
  await wait(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await loaded(page);
});

test('one that could not be fetched shows once it can be', async ({ page, context }) => {
  await context.route('**/photos/*', (route) => route.fulfill({ status: 502 }));
  await page.goto('/');
  const photo = card(page, NAME).getByRole('button', { name: `Photo: ${NAME}` });
  await expect(card(page, NAME)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(photo).toBeHidden();
  await context.unroute('**/photos/*');
  await expect(photo).toBeVisible({ timeout: 7000 });
  await loaded(page);
});

test('taken away while it is still being sent, it stays away', async ({ page, context }) => {
  await page.goto('/');
  await loaded(page);
  const first = await source(page);
  let slow = true;
  await context.route('**/photo', async (route) => {
    if (slow) {
      slow = false;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    await route.continue();
  });
  const open = async () => {
    await wait(page);
    await card(page, NAME)
      .getByRole('button', { name: `Photo: ${NAME}` })
      .click();
    await sheet(page).getByRole('button', { name: 'Change the photo' }).click();
    await wait(page);
  };
  await open();
  await choose(page, 'plum');
  await expect.poll(() => source(page)).not.toBe(first);
  await open();
  const sent = page.waitForResponse(
    (reply) => reply.url().endsWith('/photo') && reply.request().postDataJSON().id === null,
  );
  await sheet(page).getByRole('button', { name: 'Take it away' }).click();
  expect((await (await sent).json()).items.some((item: { photo?: string }) => item.photo)).toBe(
    false,
  );
  await page.getByRole('button', { name: 'Undo' }).click();
  await loaded(page);
});

test('with no connection it still shows, and a new one waits to be sent', async ({
  page,
  context,
  browser,
}, info) => {
  await page.goto('/');
  await loaded(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 20));
  });
  const first = await source(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('This is what this phone last knew')).toBeVisible();
  await loaded(page);
  expect(await source(page)).toBe(first);

  await card(page, NAME)
    .getByRole('button', { name: `Photo: ${NAME}` })
    .click();
  await sheet(page).getByRole('button', { name: 'Change the photo' }).click();
  await choose(page, 'gold');
  await expect(card(page, NAME)).toContainText('Not sent yet');
  // Closed and opened again before it could be sent.
  await page.reload();
  await expect(card(page, NAME)).toContainText('Not sent yet');
  await loaded(page);
  expect(await source(page)).toMatch(/^data:/);

  await context.setOffline(false);
  await expect(page.getByText('Can’t reach Orbit')).toBeHidden({ timeout: 8000 });
  const other = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: info.project.use.storageState,
  });
  const laptop = await other.newPage();
  await laptop.goto('/');
  await loaded(laptop);
  expect(await source(laptop)).not.toBe(first);
  await other.close();
});
