import { randomUUID } from 'node:crypto';
import { type Browser, devices, expect, type Page, type TestInfo, test } from '@playwright/test';
import { ask, line } from './facts.ts';

// They invite the same Person to the same Household.
test.describe.configure({ mode: 'default', timeout: 30_000 });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
/** Two taps in one place are taken as one, so each waits. */
const tap = async (page: Page, name: string) => {
  await page.waitForTimeout(450);
  await sheet(page).getByRole('button', { name, exact: true }).click();
};
const choice = (page: Page, asked: string, name: string) =>
  sheet(page).getByRole('group', { name: asked }).getByRole('button', { name, exact: true });
const choose = async (page: Page, asked: string, name: string) => {
  await page.waitForTimeout(450);
  await choice(page, asked, name).click();
};
const homeOf = async (page: Page) => {
  const { households } = await (await page.request.get('/api/session')).json();
  return `/api/households/${households[0].id}`;
};
async function send(page: Page, method: string, path: string, data: object) {
  const url = `${await homeOf(page)}${path}`;
  const reply = await page.request.fetch(url, { method, data: { ago: 0, ...data } });
  expect(reply.ok(), await reply.text()).toBe(true);
}
const add = (page: Page, name: string, id = randomUUID()) =>
  send(page, 'POST', '/items', { id, name, lowId: randomUUID() });
async function openPeople(page: Page) {
  await page.getByRole('button', { name: 'Alex', exact: true }).click();
  await tap(page, 'People in Sample House');
}
/** Kim, who is invited to see only what is shared. */
async function kimsPhone(page: Page, browser: Browser, info: TestInfo): Promise<Page> {
  await openPeople(page);
  await tap(page, 'Invite someone');
  await sheet(page).getByLabel('What are they called?').fill('Kim');
  await choose(page, 'What do they see?', 'Only what’s shared');
  await page.screenshot({ path: info.outputPath('inviting.png'), animations: 'disabled' });
  await tap(page, 'Invite');
  const code = await sheet(page).locator('.code').innerText();
  await tap(page, 'Close');
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    baseURL: info.project.use.baseURL,
    timezoneId: 'Australia/Sydney',
    storageState: { cookies: [], origins: [] },
  });
  const phone = await context.newPage();
  await phone.goto(`/#join=${code}`);
  await phone.getByRole('button', { name: 'Join' }).click();
  await expect(phone.getByRole('button', { name: 'Kim', exact: true })).toBeVisible();
  return phone;
}
/** How many things Kim's phone says there are, once it has heard. */
const has = (phone: Page, words: string) =>
  expect
    .poll(async () => {
      await phone.reload();
      return phone.getByRole('button', { name: /^Everything/ }).textContent();
    })
    .toContain(words);
/** Nothing is wider than the screen. */
const tooWide = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main, dialog, dialog *')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline')
      .map((e) => `${e.tagName} ${e.className}`),
  );

test.afterEach(async ({ page }) => {
  // The other tests are for Alex alone, with nothing to do.
  const home = await homeOf(page);
  const { people } = await (await page.request.get(`${home}/people`)).json();
  for (const { id, name } of people) {
    if (name !== 'Alex') await page.request.delete(`${home}/people/${id}`);
  }
  const headers = { 'orbit-answer': 'everything' };
  const all = await (await page.request.get(`${home}/items`, { headers })).json();
  for (const { id } of all.items) await send(page, 'PUT', `/items/${id}/removed`, {});
  for (const { id } of all.routines) await send(page, 'PUT', `/routines/${id}/removed`, {});
});

test('someone sees only the one thing shared with them, until it isn’t', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  await add(page, 'Lamp oil');
  await add(page, 'Shoe polish');
  const phone = await kimsPhone(page, browser, info);
  await has(phone, '0 things');
  await expect(phone.getByText('Lamp oil')).toHaveCount(0);

  await page.reload();
  await page.getByRole('button', { name: 'Edit: Lamp oil' }).click();
  await expect(await line(page, /^Seen by/)).toContainText(/not everyone/i);
  await ask(page, /^Seen by/);
  await expect(
    sheet(page).getByRole('button', { name: 'Everyone who sees everything' }),
  ).toBeVisible();
  const kim = choice(page, 'Who else is it shared with?', 'Kim');
  await expect(kim).toHaveAttribute('aria-pressed', 'false');
  const before = await kim.boundingBox();
  await page.waitForTimeout(450);
  await kim.click();
  await expect(kim).toHaveAttribute('aria-pressed', 'true');
  expect((await kim.boundingBox())?.y).toBe(before?.y);
  await page.screenshot({ path: info.outputPath('sharing.png'), animations: 'disabled' });
  expect(await tooWide(page)).toEqual([]);

  await has(phone, 'One thing');
  await expect(phone.getByRole('region', { name: 'Lamp oil' })).toBeVisible();
  await expect(phone.getByText('Shoe polish')).toHaveCount(0);

  await page.waitForTimeout(450);
  await kim.click();
  await expect(kim).toHaveAttribute('aria-pressed', 'false');
  await has(phone, '0 things');
  await phone.context().close();
});

test('a Topic is shared from People, and someone can be shown everything later', async ({
  page,
  browser,
}, info) => {
  const [ribbon, foil] = [randomUUID(), randomUUID()];
  await page.goto('/');
  await add(page, 'Ribbon', ribbon);
  await add(page, 'Foil', foil);
  await add(page, 'Twine');
  await send(page, 'PUT', `/items/${ribbon}/answers/topic`, { value: 'Craft' });
  await send(page, 'PUT', `/items/${foil}/answers/topic`, { value: 'Secret plans' });
  await send(page, 'PUT', `/items/${foil}/just-me`, { value: true });
  const phone = await kimsPhone(page, browser, info);

  await page.reload();
  await openPeople(page);
  await expect(sheet(page).getByRole('region', { name: 'Kim' })).toContainText(
    'Sees only what’s shared',
  );
  await tap(page, 'Change Kim’s');
  // Not one that only what is Just me has.
  await expect(sheet(page).getByRole('button', { name: 'Secret plans' })).toHaveCount(0);
  await choose(page, 'Topics shared with Kim', 'Craft');
  await expect(choice(page, 'Topics shared with Kim', 'Craft')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.screenshot({
    path: info.outputPath('topics.png'),
    animations: 'disabled',
    fullPage: true,
  });
  expect(await tooWide(page)).toEqual([]);
  await has(phone, 'One thing');
  await expect(phone.getByText('Ribbon').first()).toBeVisible();

  const all = choice(page, 'What does Kim see?', 'Everything');
  await all.evaluate((button) => button.scrollIntoView({ block: 'center' }));
  const at = await all.boundingBox();
  await page.waitForTimeout(450);
  await all.click();
  await expect(sheet(page).getByText('Topics shared with Kim')).toHaveCount(0);
  expect((await all.boundingBox())?.y).toBe(at?.y);
  await has(phone, '2 things');

  // Someone who can invite people sees everything, so that isn't asked.
  await choose(page, 'What does Kim see?', 'Only what’s shared');
  await has(phone, 'One thing');
  const yes = choice(page, 'Can invite and remove people', 'Yes');
  // Clear of the top, which would cover it.
  await yes.evaluate((button) => button.scrollIntoView({ block: 'center' }));
  const before = await yes.boundingBox();
  await page.waitForTimeout(450);
  await yes.click();
  await expect(sheet(page).getByText('What does Kim see?')).toHaveCount(0);
  expect((await yes.boundingBox())?.y).toBe(before?.y);
  await has(phone, '2 things');
  await phone.context().close();
});

test('something they are asked to do is theirs to see', async ({ page, browser }, info) => {
  await page.goto('/');
  await add(page, 'Candles');
  const phone = await kimsPhone(page, browser, info);
  await page.reload();
  await page.getByRole('button', { name: 'Edit: Candles' }).click();
  await ask(page, /^(Done by|Who does it)/);
  await expect(sheet(page).getByText('Whoever it is can see it.')).toBeVisible();
  await choose(page, 'Who does it?', 'Kim');
  await tap(page, 'Every time');
  await has(phone, 'One thing');
  await page.reload();
  await page.getByRole('button', { name: 'Edit: Candles' }).click();
  await expect(await line(page, /^Seen by/)).toContainText(/everyone/i);
  await ask(page, /^Seen by/);
  await expect(sheet(page).getByText('Kim sees it too')).toBeVisible();
  await page.screenshot({ path: info.outputPath('anyway.png'), animations: 'disabled' });
  await phone.context().close();
});

test('a Note that mentions someone who can’t see it asks whether to share it, once', async ({
  page,
  browser,
}, info) => {
  await page.goto('/');
  await add(page, 'Garden twine');
  const phone = await kimsPhone(page, browser, info);
  await page.reload();
  const write = async (note: string) => {
    await ask(page, /^Note/);
    await sheet(page).getByLabel('Anything worth remembering?').fill(note);
    await tap(page, 'Save');
  };
  await page.getByRole('button', { name: 'Edit: Garden twine' }).click();
  await write('Kim knows which one');
  await expect(sheet(page).getByText('Share it with Kim?')).toBeVisible();
  await page.screenshot({ path: info.outputPath('mentions.png'), animations: 'disabled' });
  expect(await tooWide(page)).toEqual([]);
  await tap(page, 'Leave it as it is');
  await expect(await line(page, /^Note/)).toContainText('Kim knows which one');
  await has(phone, '0 things');

  // Asked once of each mention, so it has to go and come back.
  await write('Kim knows which one, the green');
  await expect(sheet(page).getByText('Share it with Kim?')).toHaveCount(0);
  await write('The green one');
  await expect(await line(page, /^Note/)).toContainText('The green one');
  // From its card, where there is only the Note, it still asks before it closes.
  await tap(page, 'Close');
  await page.getByRole('button', { name: 'Change: Garden twine' }).click();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Change the note: Garden twine' }).click();
  await sheet(page).getByLabel('Anything worth remembering?').fill('The green one, says kim');
  await tap(page, 'Save');
  await tap(page, 'Share with Kim');
  await expect(sheet(page)).toHaveCount(0);
  await has(phone, 'One thing');
  await expect(phone.getByText('The green one, says kim')).toBeVisible();
  await phone.context().close();
});
