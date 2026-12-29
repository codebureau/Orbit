import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({
  serviceWorkers: 'block',
  viewport: { width: 320, height: 720 },
  permissions: ['camera'],
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
});

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);
const press = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
// Numbers starting with 2 are never given to a real product.
const [SPONGES, DUSTERS, OTHER] = ['2000000000015', '2000000000022', '2000000000039'];

/** The camera is pretend, so this says what it can read. A browser that can't has none at all. */
async function start(page: Page, reads?: string[]) {
  await page.addInitScript((all) => {
    const still = all && [...all];
    class Pretend {
      async detect() {
        const rawValue = still && (still.length > 1 ? still.shift() : still[0]);
        return rawValue ? [{ rawValue }] : [];
      }
    }
    Object.assign(globalThis, { BarcodeDetector: still ? Pretend : undefined });
  }, reads);
  await page.goto('/');
}
async function scanFrom(page: Page, button: 'Running low' | 'Add') {
  await page.getByRole('button', { name: button, exact: true }).click();
  await press(page, 'Scan a barcode');
  await wait(page);
}
/** Whether any camera is still on. */
const watchCamera = (page: Page) =>
  page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(globalThis, { tracks });
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (wants) => {
      const stream = await ask(wants);
      tracks.push(...stream.getTracks());
      return stream;
    };
  });
const cameras = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as { tracks: MediaStreamTrack[] }).tracks.map((one) => one.readyState),
  );

test('a new barcode asks once what it is, then says it by itself', async ({ page }, info) => {
  await watchCamera(page);
  // A blur first, then something misread once.
  await start(page, ['', '2000000000016', OTHER, SPONGES, SPONGES]);
  await scanFrom(page, 'Running low');
  await expect(sheet(page).getByRole('heading')).toHaveText('What is this?');
  expect(await cameras(page)).toEqual(['ended']);
  await page.screenshot({ path: info.outputPath('new.png'), animations: 'disabled' });
  await sheet(page)
    .getByLabel(/What is it|Something else/)
    .fill('Sponges');
  await press(page, 'Add');
  await expect(card(page, 'Sponges')).toContainText('runs out');
  await wait(page);
  await card(page, 'Sponges').getByRole('button', { name: 'Got it: Sponges' }).click();
  await expect(card(page, 'Sponges')).toHaveCount(0);

  await page.reload();
  await scanFrom(page, 'Running low');
  await expect(sheet(page)).toHaveCount(0);
  await expect(card(page, 'Sponges')).toContainText('runs out');
  await wait(page);
  // Already running low, so it only shows it.
  await scanFrom(page, 'Running low');
  await expect(sheet(page)).toHaveCount(0);
  await expect(card(page, 'Sponges')).toHaveCount(1);
});

test('from Add it opens, and what is already there can be chosen', async ({ page }) => {
  await start(page, [DUSTERS]);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Dusters');
  await press(page, 'Add');
  await press(page, 'Close');
  await wait(page);
  await scanFrom(page, 'Add');
  await press(page, 'Dusters');
  await expect(sheet(page).getByRole('button', { name: /^Barcode/ })).toContainText(DUSTERS);
  // Only something bought has a barcode, so that isn't asked.
  await expect(sheet(page).getByRole('button', { name: 'This is Something I buy' })).toBeVisible();
  await press(page, 'Close');
  await wait(page);
  await scanFrom(page, 'Add');
  await expect(sheet(page).getByRole('heading')).toHaveText('Dusters');
});

test('with no reader the number is typed, and one can be changed or taken away', async ({
  page,
}, info) => {
  await start(page);
  await scanFrom(page, 'Add');
  const number = sheet(page).getByLabel('The number under the bars');
  await number.fill('2000000000014');
  await press(page, 'Use it');
  await expect(sheet(page).getByRole('alert')).toContainText('isn’t quite right');
  await page.screenshot({ path: info.outputPath('typed.png'), animations: 'disabled' });
  await number.fill('2 000000 000022');
  await press(page, 'Use it');
  await expect(sheet(page).getByRole('heading')).toHaveText('Dusters');
  await wait(page);

  await sheet(page)
    .getByRole('button', { name: /^Barcode/ })
    .click();
  await number.fill(SPONGES);
  await press(page, 'Use it');
  await expect(sheet(page)).toContainText('Sponges already has that barcode.');
  await press(page, 'Take it away');
  await expect(sheet(page).getByRole('button', { name: 'Barcode Add' })).toBeVisible();
});

test('the camera shows, stops when closed, and typing is offered if it is not allowed', async ({
  page,
}, info) => {
  await watchCamera(page);
  await start(page, ['']);
  await scanFrom(page, 'Running low');
  await expect(sheet(page).getByLabel('What the camera sees')).toBeVisible();
  await expect.poll(() => cameras(page)).toEqual(['live']);
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath('camera.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await press(page, 'Close');
  await expect.poll(() => cameras(page)).toEqual(['ended']);

  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('no', 'NotAllowedError');
    };
  });
  await wait(page);
  await scanFrom(page, 'Running low');
  await expect(sheet(page)).toContainText('can’t use the camera');
  await expect(sheet(page).getByLabel('The number under the bars')).toBeVisible();
});
