import { expect, type Locator, type Page } from '@playwright/test';

/** A line about something in its panel, having opened the group it is in as someone would. */
export async function line(page: Page, name: RegExp) {
  const sheet = page.getByRole('dialog');
  const found = sheet.locator('.fact').and(sheet.getByRole('button', { name }));
  await sheet.locator('.group').first().waitFor();
  for (const title of await sheet.locator('.group-name').allTextContents()) {
    if ((await found.count()) > 0) break;
    await open(sheet.getByRole('button', { name: title, exact: true }));
  }
  return found;
}

/** On Cards what can wait is a line until it is tapped. Does nothing to one that is already whole. */
export async function unfold(card: Locator) {
  await expect(card).toBeVisible();
  const line = card.locator('.fold[aria-expanded="false"]');
  if ((await line.count()) === 0) return;
  await line.click();
  await expect(line).toHaveCount(0);
  await card.page().waitForTimeout(450);
}

/** Has its question showing, which it may be already. */
export async function ask(page: Page, name: RegExp) {
  await open(await line(page, name));
}

async function open(button: Awaited<ReturnType<typeof line>>) {
  // A tap may be taken for the second half of a double tap, so try again.
  await expect(async () => {
    if ((await button.getAttribute('aria-expanded', { timeout: 1000 })) !== 'true')
      await button.click({ timeout: 1000 });
    await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 150 });
  }).toPass({ timeout: 5000 });
  // Nobody answers sooner, and it would be taken for the second half of a double tap too.
  await button.page().waitForTimeout(400);
}
