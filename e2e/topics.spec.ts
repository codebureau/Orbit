import { expect, type Page, test } from '@playwright/test';
import { ask, line } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const names = (page: Page) => sheet(page).locator('.things strong');
const ASK = 'What is it to do with?';

async function add(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  await pick(page, 'Something I buy');
}
async function openThing(page: Page, name: string) {
  await page.getByRole('button', { name: /^Everything/ }).click();
  await sheet(page)
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
}
const said = (page: Page) => line(page, /^It is to do with/);

test('a likely one is offered first, and only kept once someone says so', async ({
  page,
}, info) => {
  await page.goto('/');
  await add(page, 'Kitten biscuits');
  await ask(page, /^What it is to do with/);
  const asked = sheet(page).getByRole('group', { name: ASK });
  await expect(asked).toContainText('Looks like Pets.');
  await expect(asked.getByRole('button').first()).toHaveText('Pets');
  await page.screenshot({ path: info.outputPath('ask.png'), animations: 'disabled' });
  await pick(page, 'Leave it as it is');
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await openThing(page, 'Kitten biscuits');
  await expect(await said(page)).toHaveCount(0);
  await ask(page, /^What it is to do with/);
  await pick(page, 'Pets');
  await expect(await said(page)).toContainText('Pets');
  await pick(page, 'Close');
  // One is enough to see just those.
  await page.getByRole('button', { name: /^Everything/ }).click();
  await sheet(page)
    .getByRole('group', { name: 'Only what is to do with' })
    .getByRole('button', { name: 'Pets' })
    .click();
  await expect(names(page)).toHaveText(['Kitten biscuits']);
});

test('someone’s own words are kept, and typed again they mean the same one', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Awning cord');
  await ask(page, /^What it is to do with/);
  await pick(page, 'Something else');
  await sheet(page).getByLabel(ASK).fill('caravan');
  await pick(page, 'Save');
  await expect(await said(page)).toContainText('Caravan');
  await pick(page, 'Close');

  await add(page, 'Levelling block');
  await ask(page, /^What it is to do with/);
  await expect(
    sheet(page).getByRole('group', { name: ASK }).getByRole('button', { name: 'Caravan' }),
  ).toBeVisible();
  await pick(page, 'Something else');
  await sheet(page).getByLabel(ASK).fill('CARAVAN');
  await pick(page, 'Save');
  await expect(await said(page)).toContainText('Caravan');
  await pick(page, 'Close');
  await page.waitForLoadState('networkidle');
});

test('both halves of a pair share it', async ({ page }) => {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const [routine, item] = [crypto.randomUUID(), crypto.randomUUID()];
  const put = async (method: 'post' | 'put', path: string, data: object) =>
    expect((await page.request[method](home + path, { data: { ago: 0, ...data } })).ok()).toBe(
      true,
    );
  await put('post', '/routines', { id: routine, name: 'Awning wash' });
  await put('put', `/routines/${routine}/parts/${crypto.randomUUID()}`, {
    version: crypto.randomUUID(),
    name: null,
    every: 1,
    unit: 'month',
    startsOn: '2030-01-01',
  });
  await put('post', '/tracked', { id: item, name: 'Wash powder' });
  await put('put', `/routines/${routine}/portions/${crypto.randomUUID()}`, {
    version: crypto.randomUUID(),
    itemId: item,
    name: null,
    halves: 2,
  });
  await page.goto('/');
  await openThing(page, 'Awning wash');
  await ask(page, /^What it is to do with/);
  // From what was said of the awning cord.
  await expect(sheet(page).getByRole('group', { name: ASK })).toContainText('Looks like Caravan.');
  await pick(page, 'Caravan');
  await expect(await said(page)).toContainText('Caravan');
  // One is sent after the other.
  await expect
    .poll(async () => {
      const all = await (
        await page.request.get(`${home}/items`, { headers: { 'orbit-answer': 'everything' } })
      ).json();
      return [...all.routines, ...all.items]
        .filter(({ id }: { id: string }) => id === routine || id === item)
        .map(({ topic }: { topic?: string }) => topic);
    })
    .toEqual(['Caravan', 'Caravan']);
});

test('Everything can show just one, together with the types and with words', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Everything/ }).click();
  const only = sheet(page).getByRole('group', { name: 'Only what is to do with' });
  await only.getByRole('button', { name: 'Caravan' }).click();
  await expect(names(page)).toHaveText([
    'Awning cord',
    'Levelling block',
    'Awning wash',
    'Wash powder',
  ]);
  await expect(sheet(page).getByText(/^\d+ hidden/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('only.png'), animations: 'disabled' });
  await page.waitForTimeout(450);
  await pick(page, 'Repeats');
  await expect(names(page)).toHaveText(['Awning cord', 'Levelling block', 'Wash powder']);
  await page.waitForTimeout(450);
  await pick(page, 'All');
  await expect(only.getByRole('button', { name: 'Caravan' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(await names(page).count()).toBeGreaterThan(4);
  // Picked again, it shows the rest.
  await page.waitForTimeout(450);
  await only.getByRole('button', { name: 'Pets' }).click();
  await expect(names(page)).toHaveText(['Kitten biscuits']);
  await page.waitForTimeout(450);
  await only.getByRole('button', { name: 'Pets' }).click();
  expect(await names(page).count()).toBeGreaterThan(4);
});

test('Orbit can too, and nothing is wider than a small screen', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  const only = page.getByRole('group', { name: 'Only what is to do with' });
  await only.getByRole('button', { name: 'Caravan' }).click();
  await expect(page.getByText(/^\d+ hidden/)).toBeVisible();
  for (const text of ['100%', '200%']) {
    await page.addStyleTag({ content: `html { font-size: ${text} !important }` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.screenshot({
      path: info.outputPath(`orbit-${text}.png`),
      animations: 'disabled',
    });
  }
  await page.reload();
  await expect(only.getByRole('button', { name: 'Caravan' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('picked while everything is hidden, it is what shows', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Everything/ }).click();
  await pick(page, 'All');
  await expect(names(page)).toHaveCount(0);
  await pick(page, 'Pets');
  await expect(names(page)).toHaveText(['Kitten biscuits']);
});

test('once nothing is to do with what was picked, everything is back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Everything/ }).click();
  const only = sheet(page).getByRole('group', { name: 'Only what is to do with' });
  await only.getByRole('button', { name: 'Pets' }).click();
  await expect(names(page)).toHaveText(['Kitten biscuits']);
  await sheet(page)
    .getByRole('button', { name: /^Kitten biscuits/ })
    .click();
  await ask(page, /^It is to do with/);
  await pick(page, 'Caravan');
  await expect(await said(page)).toContainText('Caravan');
  await page.waitForTimeout(450);
  await pick(page, 'Close');
  await expect(sheet(page).getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await names(page).count()).toBeGreaterThan(4);
});

test('it goes along when something turns out to be done on set days', async ({ page }) => {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const id = crypto.randomUUID();
  await page.request.post(`${home}/tracked`, { data: { id, name: 'Awning check', ago: 0 } });
  // Even nothing in particular, or it would be asked again.
  const reply = await page.request.put(`${home}/items/${id}/answers/topic`, {
    data: { value: '', ago: 0 },
  });
  expect(reply.ok()).toBe(true);
  await page.goto('/');
  await openThing(page, 'Awning check');
  const sent = page.waitForRequest(/\/routines\/[^/]+\/topic$/);
  await pick(page, 'Something that repeats');
  await pick(page, 'Set days of the week or month');
  // Someone else may have added the same Routine and said what it is to do with.
  expect((await sent).postDataJSON()).toMatchObject({ value: '', ifNone: true });
});
