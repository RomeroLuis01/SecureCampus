import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E configuration for SecureCampus.
 * Starts an isolated E2E Express backend on port 4100 strictly bound to 'securecampus_test'
 * (NODE_ENV=test, SECURECAMPUS_E2E_ISOLATED=true) and Vite frontend on port 5173 proxying /api -> 127.0.0.1:4100.
 * reuseExistingServer is strictly false so tests never attach to an unverified pre-existing server.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npx tsx backend/src/e2eServer.ts',
      url: 'http://127.0.0.1:4100/api/v1/health/ready',
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        SECURECAMPUS_E2E_ISOLATED: 'true',
        E2E_PORT: '4100',
      },
    },
    {
      command: 'npx vite --host localhost --port 5173 --strictPort',
      url: 'http://localhost:5173/login',
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        VITE_API_PROXY_TARGET: 'http://127.0.0.1:4100',
      },
    },
  ],
});
