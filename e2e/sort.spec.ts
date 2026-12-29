import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const offered = (page: Page) => sheet(page).getByRole('button', { name: /things look like/ });
const ask = (page: Page) => sheet(page).getByRole('group', { name: 'Are these to do with Music?' });

async function openList(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /^Everything/ }).click();
  await page.waitForTimeout(450); // Once it has slid up.
}

interface Kept {
  id: string;
  name: string;
  topic?: string;
}
async function api(page: Page) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  return {
    put: async (method: 'post' | 'put', path: string, data: object) => {
      const reply = await page.request[method](home + path, { data: { ago: 0, ...data } });
      expect(reply.ok()).toBe(true);
    },
    all: async (): Promise<{ items: Kept[]; routines: Kept[] }> =>
      (
        await page.request.get(`${home}/items`, { headers: { 'orbit-answer': 'everything' } })
      ).json(),
  };
}
/** What each of ours is to do with. */
async function topics(page: Page) {
  const { items, routines } = await (await api(page)).all();
  return Object.fromEntries(
    [...items, ...routines]
      .filter(({ name }) => name.startsWith('Zither'))
      .map(({ name, topic }) => [name.replace('Zither ', ''), topic]),
  );
}

test('a few are said at once, less any taken out, and can be undone', async ({ page }, info) => {
  const { put, all } = await api(page);
  // Whatever other tests left behind isn't asked about.
  const before = await all();
  for (const { id, topic } of before.items) {
    if (topic === undefined) await put('put', `/items/${id}/answers/topic`, { value: '' });
  }
  for (const { id, topic } of before.routines) {
    if (topic === undefined) await put('put', `/routines/${id}/topic`, { value: '' });
  }
  const track = async (name: string) => {
    const id = crypto.randomUUID();
    await put('post', '/tracked', { id, name });
    return id;
  };
  await put('put', `/items/${await track('Zither case')}/answers/topic`, { value: 'Music' });
  for (const name of ['Zither strings', 'Zither stand', 'Zither shelf']) await track(name);
  const [oil, tuning] = [await track('Zither oil'), crypto.randomUUID()];
  await put('post', '/routines', { id: tuning, name: 'Zither care' });
  await put('put', `/routines/${tuning}/portions/${crypto.randomUUID()}`, {
    version: crypto.randomUUID(),
    itemId: oil,
    name: null,
    halves: 2,
  });

  await openList(page);
  await expect(offered(page)).toHaveText('4 things look like Music');
  await page.screenshot({ path: info.outputPath('line.png'), animations: 'disabled' });
  await offered(page).click();
  await expect(ask(page).getByRole('button')).toHaveText([
    'Zither care and Zither oil',
    'Zither shelf',
    'Zither stand',
    'Zither strings',
  ]);
  // Nothing is kept by looking.
  expect(await topics(page)).toMatchObject({ case: 'Music' });
  expect((await topics(page)).strings).toBeUndefined();
  await page.waitForTimeout(450);
  await pick(page, 'Zither shelf');
  await expect(
    ask(page).getByRole('button', { name: 'Zither shelf', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await page.screenshot({ path: info.outputPath('ask.png'), animations: 'disabled' });
  for (const text of ['200%', '100%']) {
    await page.addStyleTag({ content: `html { font-size: ${text} !important }` });
    expect(
      await sheet(page).evaluate((one) => one.scrollWidth - one.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
  await page.waitForTimeout(450);
  await pick(page, 'Yes, the rest');
  await expect(sheet(page).getByText('3 things are now to do with Music.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('done.png'), animations: 'disabled' });
  const said = { care: 'Music', oil: 'Music', strings: 'Music', stand: 'Music' };
  await expect.poll(() => topics(page)).toMatchObject(said);
  expect((await topics(page)).shelf).toBeUndefined();

  await page.waitForTimeout(450);
  await pick(page, 'Undo');
  await expect
    .poll(async () => Object.entries(await topics(page)).filter(([, topic]) => topic))
    .toEqual([['case', 'Music']]);
  // The one taken out was answered, and stays so.
  await expect(offered(page)).toHaveText('3 things look like Music');
});

test('it is out of the way when looking for something, and can wait', async ({ page }) => {
  await openList(page);
  await offered(page).click();
  await page.waitForTimeout(450);
  await pick(page, 'Not now');
  await expect(ask(page)).toHaveCount(0);
  await expect(offered(page)).toBeVisible();
  await sheet(page).getByRole('searchbox').fill('zither');
  await expect(offered(page)).toHaveCount(0);
  await sheet(page).getByRole('searchbox').fill('');
  await expect(offered(page)).toBeVisible();
});

test('no is remembered, and nothing is kept', async ({ page }) => {
  await openList(page);
  await offered(page).click();
  await page.waitForTimeout(450);
  await pick(page, 'No');
  await expect(ask(page)).toHaveCount(0);
  await expect(offered(page)).toHaveCount(0);
  await openList(page);
  await expect(sheet(page).getByText('Zither strings')).toBeVisible();
  await expect(offered(page)).toHaveCount(0);
  expect(Object.values(await topics(page)).filter((topic) => topic !== undefined)).toEqual([
    'Music',
  ]);
});
