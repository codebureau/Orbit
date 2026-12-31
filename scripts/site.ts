import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { PAGES } from '../web/src/help.ts';
import { site } from './site/page.ts';
import { PICTURES, Screen } from './site/pictures.ts';

// Makes the help site in dist-site: the words from web/src/help.ts, and pictures of an empty Orbit filled with
// the invented sample household. Usage: npm run build, then npm run site [-- <version>]

const [version = 'as it is being worked on'] = process.argv.slice(2);
const OUT = 'dist-site';
const PORT = Number(process.env.ORBIT_PORT ?? 8495);
const ADDRESS = `http://127.0.0.1:${PORT}`;
const DAY = 24 * 60 * 60;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/pictures`, { recursive: true });

const code = `ABCD-${randomBytes(2).toString('hex').toUpperCase().replace(/[01]/g, '2')}`;
const server = spawn(process.execPath, ['server/src/main.ts'], {
  env: {
    ...process.env,
    ORBIT_PORT: String(PORT),
    // Nothing is kept, so it is never anyone's real household.
    ORBIT_DATA_DIR: ':memory:',
    ORBIT_PUSH: 'off',
    ORBIT_SETUP_CODE: code,
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const browser = await chromium.launch();
try {
  await started();
  const cookie = execFileSync(process.execPath, ['scripts/sample.ts', ADDRESS, code, '--session'], {
    encoding: 'utf8',
  }).trim();
  const [name = '', value = ''] = [cookie.split('=')[0], cookie.slice(cookie.indexOf('=') + 1)];
  const { timeZone: timezoneId } = Intl.DateTimeFormat().resolvedOptions();
  const phone = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, timezoneId };
  const inColours = async (colorScheme: 'light' | 'dark') => {
    const context = await browser.newContext({
      ...phone,
      colorScheme,
      hasTouch: true,
      isMobile: true,
      baseURL: ADDRESS,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    context.setDefaultTimeout(5000);
    await context.addCookies([{ name, value, url: ADDRESS }]);
    return { colorScheme, page: await context.newPage() };
  };
  const light = await inColours('light');
  const both = [light, await inColours('dark')];
  const { page } = light;
  const { households } = await (await page.request.get('/api/session')).json();
  const home = `/api/households/${households[0].id}`;
  const send = async (method: string, path: string, data: object) => {
    const reply = await page.request.fetch(`${home}${path}`, { method, data });
    if (!reply.ok()) throw new Error(`${method} ${path} answered ${reply.status()}`);
    return reply.json().catch(() => undefined);
  };
  // So there is one of each colour to see.
  const [id, lowId] = [crypto.randomUUID(), crypto.randomUUID()];
  await send('POST', '/items', { id, name: 'Candles', lowId, ago: 5 * DAY });
  await send('PUT', `/items/${id}/answers/kind`, { value: 'buy', ago: 0 });
  await send('PUT', `/items/${id}/lead-time`, { days: 7, ago: 0 });
  await send('PUT', `/running-low/${lowId}/lasts`, { days: 10, ago: 5 * DAY });

  let alone = true;
  for (const { id, go, kept = {}, together = false } of PICTURES) {
    if (together && alone) {
      await samJoins(send);
      alone = false;
    }
    const take = async ({ colorScheme, page }: (typeof both)[number]) => {
      await page.goto('/');
      await page.evaluate((all) => {
        localStorage.clear();
        for (const [key, value] of Object.entries(all)) {
          localStorage.setItem(`orbit:1:${key}`, JSON.stringify(value));
        }
      }, kept);
      await page.reload();
      await page.locator('.card').first().waitFor();
      const screen = new Screen(page);
      await screen.pause();
      await go(screen).catch((error) => {
        throw new Error(`Couldn't take the picture for "${id}": ${error.message}`);
      });
      await page.waitForLoadState('networkidle');
      if ((await page.getByText("Can't reach Orbit").count()) > 0) {
        throw new Error(`Orbit couldn't answer for the picture of "${id}"`);
      }
      await page.screenshot({
        path: `${OUT}/pictures/${id}-${colorScheme}.png`,
        animations: 'disabled',
        caret: 'hide',
      });
    };
    await Promise.all(both.map(take));
  }
} finally {
  await browser.close();
  server.kill();
}

/** The first block of the app's own styles is its colours, so there is only one set of them. */
const colours = /^:root \{[^}]*\}/m.exec(readFileSync('web/src/styles.css', 'utf8'))?.[0];
if (!colours) throw new Error('No colours at the top of web/src/styles.css');
const css = `${colours}\n\n${readFileSync('scripts/site/site.css', 'utf8').trim()}`;
const pictures = Object.fromEntries(PICTURES.map(({ id, says }) => [id, says]));
writeFileSync(`${OUT}/index.html`, site({ pages: PAGES, pictures, css, version }));
copyFileSync('web/public/icon.svg', `${OUT}/icon.svg`);
console.log(`Made ${OUT}/index.html, with ${PICTURES.length} pictures.`);

async function started() {
  for (let tries = 0; tries < 100; tries += 1) {
    if (server.exitCode !== null) throw new Error(`Orbit didn't start. Is ${PORT} in use?`);
    if (
      await fetch(`${ADDRESS}/health`).then(
        ({ ok }) => ok,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Orbit didn't start in time.");
}

async function samJoins(
  send: (method: string, path: string, data: object) => Promise<{ code: string }>,
) {
  const { code } = await send('POST', '/invitations', { name: 'Sam' });
  const other = await browser.newContext({ baseURL: ADDRESS });
  const page = await other.newPage();
  await page.goto(`/#join=${code}`);
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('button', { name: 'Sam', exact: true }).waitFor();
  await other.close();
}
