import { readdirSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * Each part has an Orbit of its own, so `npm run e2e` and CI run them side by side. Within one, the tests share a Household
 * and what they leave behind, so each file waits for the one before it. A new file goes at the end of
 * the shortest part. One in none of them runs first in part 1, so it must leave Home calm.
 */
const PARTS = [
  ['phone', 'running-low', 'offline', 'orders', 'setting-up', 'orbit', 'barcodes', 'due-emails'],
  ['routines', 'portions', 'history', 'corrections'],
  // Timing clears everything away, so it goes first.
  ['timing', 'compact', 'notes', 'panels', 'one-offs', 'needed-by', 'pairs'],
  ['order-emails', 'types', 'find', 'topics', 'sort', 'emoji'],
  ['storable', 'people'],
  [
    'notifications',
    'photos',
    'ordering',
    'held-up',
    'ran-out',
    'got-it',
    'help',
    'pressing',
    'folding',
    'looking-back',
  ],
  // Like people, each test has two phones and takes longer.
  ['assigned', 'just-me', 'shared'],
];
/** Not next to 8462, where a pull request is tried out. */
const FIRST_PORT = Number(process.env.ORBIT_E2E_PORT ?? 8481);
/** Which one to run, from 1. All of them if missing. */
const only = process.env.ORBIT_E2E_PART;
const parts = PARTS.map((files, at) => ({
  files,
  setup: `setup-${at + 1}`,
  port: FIRST_PORT + at,
  signedIn: `test-results/${only ?? 'all'}/.signed-in-${at + 1}.json`,
})).filter((_, at) => !only || at + 1 === Number(only));
if (parts.length === 0) throw new Error(`There is no part ${only}`);
/** How many CI runs, so that none is left out. */
const inAll = process.env.ORBIT_E2E_PARTS;
if (inAll && Number(inAll) !== PARTS.length) {
  throw new Error(`There are ${PARTS.length} parts, and ci.yml runs ${inAll}`);
}

const files = readdirSync('e2e').filter((name) => name.endsWith('.spec.ts'));
const inPart = PARTS.flat().map((name) => `${name}.spec.ts`);
const missing = inPart.filter((name) => name !== 'phone.spec.ts' && !files.includes(name));
if (missing.length > 0) throw new Error(`No such tests: ${missing.join(', ')}`);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: 'list',
  timeout: 10_000,
  expect: { timeout: 3_000 },
  workers: 2,
  outputDir: `test-results/${only ?? 'all'}`,
  use: {
    ...devices['Pixel 7'],
    trace: 'retain-on-failure',
    // The Household takes its zone from the phone that sets it up, so every test uses the same one.
    timezoneId: 'Australia/Sydney',
  },
  projects: parts.flatMap(({ files: names, setup, port, signedIn }) => {
    const baseURL = `http://127.0.0.1:${port}`;
    return [
      // Setup works once per server, so it runs first and the other tests start signed in.
      { name: setup, testMatch: 'setup.ts', use: { baseURL }, metadata: { signedIn } },
      ...names.map((name, at) => ({
        name,
        ...(name === 'phone'
          ? { testMatch: files.filter((file) => !inPart.includes(file)) }
          : { testMatch: `${name}.spec.ts` }),
        dependencies: [names[at - 1] ?? setup],
        use: {
          baseURL,
          storageState: signedIn,
          // The usual cut-down test browser never allows notifications, so this uses the whole one.
          ...(name === 'notifications' && { channel: 'chromium' }),
        },
      })),
    ];
  }),
  webServer: parts.map(({ port }) => ({
    command: 'node server/src/main.ts',
    url: `http://127.0.0.1:${port}/health`,
    env: {
      ORBIT_PORT: String(port),
      ORBIT_DATA_DIR: ':memory:',
      ORBIT_PUSH: 'off',
      ORBIT_VERSION: 'v9.8.7',
      ORBIT_SETUP_CODE: 'ABCD-2345',
    },
    reuseExistingServer: false,
  })),
});
