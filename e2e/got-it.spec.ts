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

test('a smaller bag than usual is asked about in turn, and what is left follows from it', async ({
  page,
}, info) => {
  test.setTimeout(40_000);
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const id = randomUUID();
  const send = async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${home}${path}`, { method, data: { ago: 0, ...data } });
    expect(reply.ok(), await reply.text()).toBe(true);
  };
  await send('POST', '/items', { id, name: 'Potting mix', lowId: randomUUID() });
  await send('PUT', `/items/${id}/lead-time`, { days: 3 });
  for (const [question, value] of Object.entries({
    kind: 'buy',
    orderLasts: 60,
    pack: '15 kg bag',
  })) {
    await send('PUT', `/items/${id}/answers/${question}`, { value });
  }
  const left = async () => {
    const items = await (await page.request.get(`${home}/items`)).json();
    const { supply, past } = items.find((one: { id: string }) => one.id === id);
    return [supply?.share, past?.[0]?.much];
  };
  await page.goto('/');
  await gotIt(page, 'Potting mix');
  const ask = asking(page).filter({ hasText: 'Potting mix' });
  const group = ask.getByRole('group', { name: 'Was it your usual Potting mix?' });
  await expect(group).toContainText('Usually 15 kg bag.');
  await expect(ask).toContainText('Next: where it is from');
  await page.screenshot({ path: info.outputPath('usual.png'), animations: 'disabled' });
  await pause(page);
  // The second half of a double tap answers nothing that takes its place.
  const place = await group.getByRole('button', { name: 'Different amount' }).boundingBox();
  if (!place) throw new Error('Nowhere to tap');
  for (const _ of [1, 2]) await page.mouse.click(place.x + 30, place.y + 20);
  const amounts = ask.getByRole('group', { name: 'How much Potting mix was it?' });
  await expect(amounts.getByRole('button', { name: 'The same' })).toHaveCount(0);
  await pause(page);
  await amounts.getByRole('button', { name: 'Another amount' }).click();
  const field = ask.getByLabel('How much Potting mix was it?');
  await expect(field).toBeFocused();
  await field.fill('a bit');
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(ask.getByRole('alert')).toContainText('can’t be compared with “15 kg bag”');
  await page.screenshot({ path: info.outputPath('amount.png'), animations: 'disabled' });
  await pause(page);
  await field.fill('5 kg');
  await ask.getByRole('button', { name: 'Save' }).click();
  const again = ask.getByRole('group', { name: 'Buy 5 kg of Potting mix from now on?' });
  await expect(again).toBeVisible();
  await page.screenshot({ path: info.outputPath('again.png'), animations: 'disabled' });
  await pause(page);
  await again.getByRole('button', { name: 'Just this once' }).click();
  // Once, as nobody had said.
  await ask.getByLabel('Which Potting mix do you usually buy?').fill('Example Mix');
  await page.screenshot({ path: info.outputPath('name.png'), animations: 'disabled' });
  await pause(page);
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(ask.getByRole('group', { name: 'Where did you get Potting mix?' })).toBeVisible();
  await expect.poll(left).toEqual([33, '33 5 kg']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // It can be put right later.
  await page.getByRole('button', { name: 'Everything' }).click();
  await sheet(page)
    .getByRole('button', { name: /^Potting mix/ })
    .click();
  await sheet(page).getByRole('button', { name: 'What has happened' }).click();
  const got = sheet(page).locator('.happened').filter({ hasText: 'Got it' });
  await expect(got).toContainText('5 kg, about 33% of the usual.');
  await got.getByRole('button', { name: /^Change/ }).click();
  await pause(page);
  await sheet(page)
    .getByRole('button', { name: /^Amount 5 kg/ })
    .click();
  await sheet(page).getByRole('button', { name: 'Half' }).click();
  await expect(got).toContainText('Example Mix, about half the usual.');
  await expect.poll(left).toEqual([50, '50']);
});

test('one that was ordered is asked about once it arrives', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Running low' }).click();
  await sheet(page)
    .getByRole('button', { name: /Potting mix/ })
    .click();
  await pause(page);
  await card(page, 'Potting mix').getByRole('button', { name: 'Ordered: Potting mix' }).click();
  await pause(page);
  await card(page, 'Potting mix').getByRole('button', { name: 'Arrived: Potting mix' }).click();
  await pause(page);
  await asking(page).getByRole('button', { name: 'In time' }).click();
  const ask = asking(page).filter({ hasText: 'Was it your usual Potting mix?' });
  await expect(ask).toContainText('Example Mix');
  await pause(page);
  await expect(ask.getByRole('button', { name: 'Skip: Potting mix' })).toBeVisible();
  await pause(page);
  // The usual is one tap, and the end of it.
  await ask.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(asking(page).filter({ hasText: 'Potting mix' })).toHaveCount(0);
});

test('a different product bought to try is asked about again when it is time to buy', async ({
  page,
}, info) => {
  test.setTimeout(50_000);
  await low(page, 'Worm food', 3);
  const { households } = await (await page.request.get('/api/session')).json();
  const url = `/api/households/${households[0].id}/items`;
  const food = async () =>
    (await (await page.request.get(url)).json()).find(
      ({ name }: { name: string }) => name === 'Worm food',
    );
  const { id } = await food();
  for (const [question, value] of Object.entries({
    kind: 'buy',
    orderLasts: 60,
    product: 'Example Crumble',
    pack: '15 kg bag',
    barcode: '2000000000718',
  })) {
    const data = { ago: 0, value };
    expect((await page.request.put(`${url}/${id}/answers/${question}`, { data })).ok()).toBe(true);
  }
  await page.goto('/');
  await gotIt(page, 'Worm food');
  const ask = asking(page).filter({ hasText: 'Worm food' });
  const press = async (name: string) => {
    await pause(page);
    await asking(page).getByRole('button', { name, exact: true }).click();
  };
  await expect(ask).toContainText('Usually Example Crumble, 15 kg bag.');
  await press('Different product');
  // What was tapped has gone, so it carries on from what took its place.
  await expect(ask.getByLabel('Which Worm food was it?')).toBeFocused();
  await ask.getByLabel('Which Worm food was it?').fill('Example Pellets');
  await press('Save');
  const code = asking(page).getByRole('group', { name: 'Scan the barcode of Example Pellets?' });
  await expect(code).toBeVisible();
  await page.screenshot({ path: info.outputPath('code.png'), animations: 'disabled' });
  await press('Scan it');
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  const number = asking(page).getByLabel('The number under the bars');
  const instead = asking(page).getByRole('button', { name: 'Type the number instead' });
  const typed = async (code: string) => {
    await expect(number.or(instead)).toBeVisible();
    if (await instead.isVisible()) await instead.click();
    await number.fill(code);
    await press('Use it');
  };
  await typed('2000000000718');
  await expect(page.getByText('That is the barcode of your usual one.')).toBeVisible();
  await typed('2000000000725');
  await expect(ask.getByRole('group', { name: 'Was Worm food as much as usual?' })).toBeVisible();
  await press('Another amount');
  await ask.getByLabel('How much Worm food was it?').fill('5 kg');
  await press('Save');
  await expect(
    asking(page).getByRole('group', { name: 'Buy Example Pellets from now on?' }),
  ).toBeVisible();
  await press('Not sure yet');
  await expect(ask.getByRole('group', { name: 'Where did you get Worm food?' })).toBeVisible();
  await expect
    .poll(async () => (await food()).past[0])
    .toMatchObject({
      product: 'Example Pellets',
      code: '2000000000725',
      much: '33 5 kg',
      again: 'unsure',
    });

  await page.clock.install({ time: Date.now() + 18 * 24 * 60 * 60 * 1000 });
  await page.reload();
  await expect(card(page, 'Worm food')).toBeVisible();
  const tried = asking(page).getByRole('group', { name: /^Last time you got Example Pellets/ });
  await expect(tried).toBeVisible();
  await page.screenshot({ path: info.outputPath('tried.png'), animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.clock.runFor(500);
  await tried.getByRole('button', { name: 'Yes' }).click();
  await expect(page.getByText(/^Worm food: Example Pellets from now on, about /)).toBeVisible();
  await expect.poll(food).toMatchObject({
    product: 'Example Pellets',
    barcode: '2000000000725',
    pack: '5 kg',
    orderLasts: 20,
  });
  await page.clock.runFor(500);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(food).toMatchObject({
    product: 'Example Crumble',
    barcode: '2000000000718',
    pack: '15 kg bag',
    orderLasts: 60,
  });
});
