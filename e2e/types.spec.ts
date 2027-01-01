import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const sky = (page: Page) => page.getByRole('group', { name: /circling home/ });
const show = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name, exact: true });
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

async function open(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(sky(page)).toBeVisible();
}

/** Bird bath comes round soon, and the only thing it uses is Running low. */
async function setUp(page: Page) {
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const put = async (method: 'post' | 'put', path: string, data: object) =>
    expect((await page.request[method](home + path, { data: { ago: 0, ...data } })).ok()).toBe(
      true,
    );
  const [routine, tabs, id] = [1, 2, 3].map(() => crypto.randomUUID());
  const startsOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + 2 * 86_400_000),
  );
  await put('post', '/routines', { id: routine, name: 'Bird bath' });
  await put('put', `/routines/${routine}/parts/${crypto.randomUUID()}`, {
    version: crypto.randomUUID(),
    name: null,
    every: 1,
    unit: 'month',
    startsOn,
  });
  const lowId = crypto.randomUUID();
  await put('post', '/items', { id: tabs, name: 'Bath salts', lowId });
  await put('put', `/running-low/${lowId}/lasts`, { days: 3 });
  await put('put', `/routines/${routine}/portions/${crypto.randomUUID()}`, {
    version: crypto.randomUUID(),
    itemId: tabs,
    name: null,
    halves: 2,
  });
  await put('post', '/tracked', { id, name: 'Spare key' });
}

test('a pair circles together, and picking it shows both', async ({ page }, info) => {
  await setUp(page);
  await open(page);
  // Only one of them is a planet, and it says both.
  const pair = sky(page).getByRole('button', { name: /Bath salts/ });
  await expect(pair).toHaveCount(1);
  await expect(pair).toHaveAccessibleName(
    /^Bird bath: .*, repeats every month\. Bath salts: .*, to buy$/,
  );
  await pair.click();
  await expect(card(page, 'Bird bath')).toContainText('Repeats every month');
  await expect(card(page, 'Bath salts')).toContainText('To buy');
  await page.screenshot({
    path: info.outputPath('pair.png'),
    animations: 'disabled',
    fullPage: true,
  });
  // What is done about the moon leaves the pair picked.
  await card(page, 'Bath salts').getByRole('button', { name: 'Ordered' }).click();
  await expect(pair).toHaveAccessibleName(/Bath salts: .*on its way/i);
  await expect(pair).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Bath salts').getByRole('button', { name: 'Ordered' })).toBeVisible();
  await page.waitForLoadState('networkidle');
});

test('what needs nothing is left out of Orbit, and is in Everything', async ({ page }) => {
  await open(page);
  await expect(sky(page).getByRole('button', { name: /^Spare key/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Everything \d+ more needs? nothing now$/ }).click();
  await expect(sheet(page).getByRole('button', { name: /^Spare key/ })).toBeVisible();
});

test('each type can be hidden, which never hides that something needs someone', async ({
  page,
}, info) => {
  await open(page);
  const pair = sky(page).getByRole('button', { name: /^Bird bath/ });
  await expect(show(page, 'All')).toHaveAttribute('aria-pressed', 'true');
  // All in one row, even on a narrow phone.
  const tops = await page
    .locator('.every-type .type')
    .evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await show(page, 'To buy').click();
  await expect(show(page, 'All')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText(/^\d+ hidden, and .* needs? you\.$/)).toBeVisible();
  await expect(sky(page).getByRole('button', { name: /to buy/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('hidden.png'), animations: 'disabled' });
  await page.waitForTimeout(450);
  for (const name of ['Once', 'Repeats']) {
    await show(page, name).click();
    await page.waitForTimeout(450);
  }
  await expect(sky(page).getByRole('button')).toHaveCount(0);
  await show(page, 'All').click();
  await expect(
    sky(page)
      .getByRole('button', { name: /to buy/ })
      .first(),
  ).toBeVisible();
  // One half can be hidden without the other.
  await page.waitForTimeout(450);
  await show(page, 'Repeats').click();
  await expect(pair).toHaveCount(0);
  await expect(sky(page).getByRole('button', { name: /repeats/ })).toHaveCount(0);
  // Nothing stays hidden.
  await page.reload();
  await expect(show(page, 'All')).toHaveAttribute('aria-pressed', 'true');
});

test('All hides everything too, so one more tap shows just one', async ({ page }) => {
  await open(page);
  await show(page, 'All').click();
  await expect(sky(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByText(/^\d+ hidden, and .* needs? you\.$/)).toBeVisible();
  await page.waitForTimeout(450);
  await show(page, 'Repeats').click();
  await expect(
    sky(page)
      .getByRole('button', { name: /repeats/ })
      .first(),
  ).toBeVisible();
  await expect(sky(page).getByRole('button', { name: /to buy/ })).toHaveCount(0);
  await page.waitForTimeout(450);
  await show(page, 'All').click();
  await expect(
    sky(page)
      .getByRole('button', { name: /to buy/ })
      .first(),
  ).toBeVisible();
});

for (const where of ['Orbit', 'Everything']) {
  test(`the buttons stay where they are in ${where}, even scrolled`, async ({ page }) => {
    await open(page);
    if (where === 'Everything') {
      await page.getByRole('button', { name: /^Everything/ }).click();
      await page.waitForTimeout(450); // Once it has slid up.
    }
    const within = (where === 'Orbit' ? page : sheet(page)).getByRole('group', {
      name: 'Show',
      exact: true,
    });
    const places = () =>
      within.getByRole('button').evaluateAll((all) =>
        all.map((one) => {
          const { left, top } = one.getBoundingClientRect();
          return [Math.round(left), Math.round(top)];
        }),
      );
    const still = await places();
    await page.setViewportSize({ width: 320, height: 520 });
    await page.mouse.move(160, 400);
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(200);
    const before = await places();
    expect(before).not.toEqual(still);
    for (const name of ['All', 'Once', 'Once', 'All', 'To buy', 'Repeats', 'All']) {
      await within.getByRole('button', { name, exact: true }).click();
      expect(await places()).toEqual(before);
      await page.waitForTimeout(450);
    }
  });
}

test('Everything puts what a Routine uses under it, and can hide types too', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Everything/ }).click();
  const names = sheet(page).locator('.things strong');
  await expect(names.filter({ hasText: 'Bath salts' })).toHaveCount(1);
  const all = await names.allTextContents();
  expect(all.indexOf('Bath salts')).toBe(all.indexOf('Bird bath') + 1);
  const within = sheet(page).getByRole('group', { name: 'Show', exact: true });
  await sheet(page).screenshot({ path: info.outputPath('list.png'), animations: 'disabled' });
  await within.getByRole('button', { name: 'Repeats' }).click();
  await expect(names.filter({ hasText: 'Bird bath' })).toHaveCount(0);
  await expect(names.filter({ hasText: 'Bath salts' })).toHaveCount(1);
  await expect(within.getByRole('status')).toContainText('hidden');
  // Going into one of them comes back to the same few.
  await sheet(page)
    .getByRole('button', { name: /^Bath salts/ })
    .click();
  await expect(sheet(page)).toHaveAccessibleName('Bath salts');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(names.filter({ hasText: 'Bath salts' })).toHaveCount(1);
  await expect(names.filter({ hasText: 'Bird bath' })).toHaveCount(0);
  // Opened again, everything shows.
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: /^Everything/ }).click();
  await expect(names.filter({ hasText: 'Bird bath' })).toHaveCount(1);
});

for (const text of ['100%', '200%']) {
  test(`nothing is wider than a small screen with text at ${text}`, async ({ page }, info) => {
    await open(page);
    await page.addStyleTag({ content: `html { font-size: ${text} !important }` });
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
    expect(await wide()).toBeLessThanOrEqual(320);
    await page.screenshot({ path: info.outputPath('orbit.png'), animations: 'disabled' });
    await page.getByRole('button', { name: /^Everything/ }).click();
    const over = await sheet(page).evaluate((it) =>
      [it, ...it.querySelectorAll('*')]
        .filter(
          (e) =>
            e.scrollWidth > e.clientWidth + 1 &&
            getComputedStyle(e).display !== 'inline' &&
            !e.matches('.unseen, .cue-name'),
        )
        .map((e) => `${e.tagName} ${e.className}`),
    );
    expect(over).toEqual([]);
    await page.screenshot({ path: info.outputPath('list.png'), animations: 'disabled' });
  });
}

test('the cards say what each thing is too', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await expect(card(page, 'Bath salts')).toContainText('To buy');
});
