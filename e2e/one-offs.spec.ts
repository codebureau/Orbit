import { expect, type Page, test } from '@playwright/test';
import { unfold } from './facts.ts';

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 720 } });

const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const pick = (page: Page, name: string) =>
  sheet(page).getByRole('button', { name, exact: true }).click();
const wait = (page: Page) => page.waitForTimeout(450);

async function add(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet(page).getByLabel('Something to keep track of').fill(name);
  await pick(page, 'Add');
  await pick(page, 'Something to do once');
}

test('something to do once waits until there is time, then goes once it is done', async ({
  page,
}, info) => {
  await page.goto('/');
  await add(page, 'Oil the shed door');
  await expect(sheet(page).getByRole('status')).toContainText('Say when it needs doing');
  await page.screenshot({ path: info.outputPath('by.png'), animations: 'disabled' });
  await pick(page, 'When I have time');
  // Nothing more to ask.
  await expect(sheet(page).getByRole('button', { name: 'Skip' })).toHaveCount(0);
  await pick(page, 'Close');
  await expect(page.getByRole('heading', { name: 'When you have time' })).toBeVisible();
  const door = card(page, 'Oil the shed door');
  await door.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('whenever.png'), animations: 'disabled' });
  await wait(page);
  await unfold(door);
  await door.getByRole('button', { name: 'Done' }).click();
  await expect(door).toHaveCount(0);
  await wait(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(door).toBeVisible();
  await wait(page);
  await unfold(door);
  await door.getByRole('button', { name: 'Done' }).click();
  await expect(door).toHaveCount(0);
  // Not kept only on this phone.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Everything' })).toBeVisible();
  await expect(door).toHaveCount(0);
});

test('one with a day comes up in time, and can be booked first', async ({ page }) => {
  await page.goto('/');
  await add(page, 'Mend the side fence');
  await pick(page, 'In a week');
  await pick(page, 'I do it myself');
  await pick(page, 'Close');
  const fence = card(page, 'Mend the side fence');
  await expect(fence).toContainText('do it by');
  await expect(fence.getByRole('button', { name: 'Booked' })).toHaveCount(0);
  await wait(page);
  await unfold(fence);
  await fence.getByRole('button', { name: 'Change: ' }).click();
  await wait(page);
  await fence.getByRole('button', { name: /^Book it ahead/ }).click();
  await wait(page);
  await fence.getByRole('button', { name: 'A few days' }).click();
  await expect(fence).toContainText('book by');
  await wait(page);
  await fence.getByRole('button', { name: 'Booked' }).click();
  await expect(fence).toContainText('booked');
  await wait(page);
  await fence.getByRole('button', { name: 'Done' }).click();
  await expect(fence).toHaveCount(0);
});

test('what has happened keeps it, and can bring it back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Everything' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Oil the shed door' })).toHaveCount(0);
  await pick(page, 'What has happened');
  const door = sheet(page).locator('.happened').filter({ hasText: 'Oil the shed door' }).first();
  await expect(door).toContainText('Oil the shed door: done');
  await door.getByRole('button', { name: /^Change/ }).click();
  await pick(page, 'This didn’t happen');
  await expect(sheet(page).getByRole('status').first()).toContainText('Put right.');
  await pick(page, 'Close');
  await expect(card(page, 'Oil the shed door')).toBeVisible();
});

test('it can be done with no connection, and naming it as running low opens it instead', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const door = card(page, 'Oil the shed door');
  await page.getByRole('button', { name: 'Running low', exact: true }).click();
  await expect(sheet(page).getByRole('button', { name: 'Oil the shed door' })).toHaveCount(0);
  await sheet(page).getByRole('textbox').fill('oil the shed door');
  await pick(page, 'Add');
  await expect(sheet(page)).toHaveAccessibleName('Oil the shed door');
  await pick(page, 'Close');
  await context.setOffline(true);
  await wait(page);
  await unfold(door);
  await door.getByRole('button', { name: 'Done' }).click();
  await expect(door).toHaveCount(0);
  const sent = page.waitForResponse((reply) => reply.url().endsWith('/got'));
  await context.setOffline(false);
  expect((await sent).ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Everything' })).toBeVisible();
  await expect(door).toHaveCount(0);
});
