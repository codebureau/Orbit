import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.ORBIT_E2E_PORT ?? 8461);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: 'list',
  timeout: 10_000,
  expect: { timeout: 3_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    ...devices['Pixel 7'],
    trace: 'retain-on-failure',
    // The Household takes its zone from the phone that sets it up, so every test uses the same one.
    timezoneId: 'Australia/Sydney',
  },
  // Setup works once per server, so it runs first and the other tests start signed in.
  projects: [
    { name: 'setup', testMatch: 'setup.ts' },
    {
      name: 'phone',
      testIgnore: [
        'running-low.spec.ts',
        'offline.spec.ts',
        'orders.spec.ts',
        'setting-up.spec.ts',
        'orbit.spec.ts',
        'routines.spec.ts',
        'portions.spec.ts',
        'history.spec.ts',
        'corrections.spec.ts',
        'timing.spec.ts',
        'compact.spec.ts',
        'notes.spec.ts',
        'panels.spec.ts',
        'one-offs.spec.ts',
        'photos.spec.ts',
        'barcodes.spec.ts',
        'order-emails.spec.ts',
        'needed-by.spec.ts',
        'pairs.spec.ts',
        'types.spec.ts',
        'find.spec.ts',
        'notifications.spec.ts',
      ],
      dependencies: ['setup'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      // Changes what the home screen shows, so it waits for the tests that expect it calm.
      name: 'running-low',
      testMatch: 'running-low.spec.ts',
      dependencies: ['phone'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'offline',
      testMatch: 'offline.spec.ts',
      dependencies: ['running-low'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'orders',
      testMatch: 'orders.spec.ts',
      dependencies: ['offline'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'setting-up',
      testMatch: 'setting-up.spec.ts',
      dependencies: ['orders'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'orbit',
      testMatch: 'orbit.spec.ts',
      dependencies: ['setting-up'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'routines',
      testMatch: 'routines.spec.ts',
      dependencies: ['orbit'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'portions',
      testMatch: 'portions.spec.ts',
      dependencies: ['routines'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'history',
      testMatch: 'history.spec.ts',
      dependencies: ['portions'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'corrections',
      testMatch: 'corrections.spec.ts',
      dependencies: ['history'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      // Clears everything away first, so nothing else can be running.
      name: 'timing',
      testMatch: 'timing.spec.ts',
      dependencies: ['corrections', 'notifications'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'compact',
      testMatch: 'compact.spec.ts',
      dependencies: ['timing'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'notes',
      testMatch: 'notes.spec.ts',
      dependencies: ['compact'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'panels',
      testMatch: 'panels.spec.ts',
      dependencies: ['notes'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'one-offs',
      testMatch: 'one-offs.spec.ts',
      dependencies: ['panels'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'photos',
      testMatch: 'photos.spec.ts',
      dependencies: ['one-offs'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'barcodes',
      testMatch: 'barcodes.spec.ts',
      dependencies: ['photos'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'order-emails',
      testMatch: 'order-emails.spec.ts',
      dependencies: ['barcodes'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'needed-by',
      testMatch: 'needed-by.spec.ts',
      dependencies: ['order-emails'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'pairs',
      testMatch: 'pairs.spec.ts',
      dependencies: ['needed-by'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'types',
      testMatch: 'types.spec.ts',
      dependencies: ['pairs'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'find',
      testMatch: 'find.spec.ts',
      dependencies: ['types'],
      use: { storageState: 'test-results/.signed-in.json' },
    },
    {
      name: 'notifications',
      testMatch: 'notifications.spec.ts',
      dependencies: ['setup'],
      // The usual cut-down test browser never allows notifications, so this uses the whole one.
      use: { storageState: 'test-results/.signed-in.json', channel: 'chromium' },
    },
  ],
  webServer: {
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
  },
});
