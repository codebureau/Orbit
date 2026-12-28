import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block' });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const wait = (page: Page) => page.waitForTimeout(450);
const NOTE =
  'The unscented one, from www.example.com/litter.\nThe side gate must be unlocked, or they leave it at the front where it gets wet.\nTwo bags.';

async function add(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await sheet(page).getByRole('button', { name: 'Add' }).click();
}
async function write(page: Page, note: string) {
  await sheet(page).getByRole('button', { name: /^Note/ }).click();
  await sheet(page).getByLabel('Anything worth remembering?').fill(note);
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await wait(page);
}

test('a note shows on the card when it is needed, cut short until tapped', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await add(page, 'Cat litter');
  await write(page, NOTE);
  await sheet(page).getByRole('button', { name: 'Something I buy' }).click();
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('unscented');
  await page.screenshot({ path: info.outputPath('sheet.png'), animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(card(page, 'Cat litter')).toHaveCount(0);

  await page.getByRole('button', { name: 'Running low' }).click();
  await sheet(page).getByRole('button', { name: 'Cat litter' }).click();
  const litter = card(page, 'Cat litter');
  const link = litter.getByRole('link', { name: 'example.com/litter' });
  await expect(link).toHaveAttribute('href', 'https://www.example.com/litter');
  await expect(link).toHaveAttribute('rel', 'noreferrer');
  await expect(litter).not.toContainText('Two bags');
  await page.screenshot({ path: info.outputPath('card.png'), animations: 'disabled' });
  await litter.getByRole('button', { name: 'More of the note: Cat litter' }).click();
  await expect(litter).toContainText('Two bags');
  await page.screenshot({ path: info.outputPath('all.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // Only waiting for it now, so the note has nothing to help with.
  await litter.getByRole('button', { name: 'Ordered: Cat litter' }).click();
  await expect(litter.getByRole('button', { name: 'Arrived: Cat litter' })).toBeVisible();
  await expect(litter).not.toContainText('unscented');
});

test('a note written with no connection is kept, and leaving it empty takes it away', async ({
  page,
}) => {
  await add(page, 'Boiler check');
  await sheet(page).getByRole('button', { name: 'Something to do now and then' }).click();
  await wait(page);
  await page.route('**/api/households/**', (route) => route.abort());
  await write(page, 'Not the cactus');
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('Not the cactus');
  await page.unroute('**/api/households/**');
  await page.reload();
  const open = async () => {
    await page.getByRole('button', { name: 'Everything' }).click();
    await sheet(page)
      .getByRole('button', { name: /^Boiler check/ })
      .first()
      .click();
  };
  await open();
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('Not the cactus');
  // Saved untouched, it doesn't replace what someone else has said since.
  await sheet(page).getByRole('button', { name: /^Note/ }).click();
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const { items } = await (
    await page.request.get(`${home}/items`, { headers: { 'orbit-answer': 'everything' } })
  ).json();
  const { id } = items.find(({ name }: { name: string }) => name === 'Boiler check');
  await page.request.put(`${home}/items/${id}/answers/note`, {
    data: { value: 'Nor the fern', ago: 0 },
  });
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await page.reload();
  await open();
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('Nor the fern');
  await write(page, '');
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('Add');
});

test('a note stays when an Item turns out to be a Routine, and shows when that is due', async ({
  page,
}) => {
  await add(page, 'Cat brushing');
  await write(page, 'Tofu hates the blue brush');
  await sheet(page).getByRole('button', { name: 'Something done on set days' }).click();
  await wait(page);
  await sheet(page).getByRole('button', { name: 'Always the same' }).click();
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('Tofu hates');
  await wait(page);
  await sheet(page).getByRole('button', { name: 'Every week', exact: true }).click();
  await wait(page);
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
  await sheet(page).getByLabel('When is it next?').fill(today);
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await wait(page);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(card(page, 'Cat brushing')).toContainText('Tofu hates the blue brush');
});

test('what is being typed stays when someone else turns out to have added the same thing', async ({
  page,
}) => {
  await page.goto('/');
  await page.route('**/api/households/**', (route) => route.abort());
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill('Dish cloths');
  await sheet(page).getByRole('button', { name: 'Add' }).click();
  await sheet(page).getByRole('button', { name: /^Note/ }).click();
  const box = sheet(page).getByLabel('Anything worth remembering?');
  await box.fill('The blue ones');
  const { households } = await (await page.request.get('/api/session')).json();
  const id = '00000000-0000-4000-8000-00000000d15c';
  await page.request.post(`/api/households/${households[0].id}/tracked`, {
    data: { id, name: 'Dish cloths', ago: 0 },
  });
  await page.unroute('**/api/households/**');
  const sent = page.waitForResponse((reply) => reply.url().endsWith('/tracked'));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await sent;
  await wait(page);
  await expect(box).toHaveValue('The blue ones');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheet(page).getByRole('button', { name: /^Note/ })).toContainText('The blue ones');
});
