import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.ORBIT_E2E_PORT ?? 8461);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: 'list',
  timeout: 10_000,
  expect: { timeout: 3_000 },
  use: { baseURL: `http://127.0.0.1:${port}`, ...devices['Pixel 7'] },
  webServer: {
    command: 'node server/src/main.ts',
    url: `http://127.0.0.1:${port}/health`,
    env: { ORBIT_PORT: String(port), ORBIT_DATA_DIR: ':memory:' },
    reuseExistingServer: false,
  },
});
