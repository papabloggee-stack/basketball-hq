import { defineConfig, devices } from '@playwright/test';

const PORT = process.env.BHQ_PORT ?? '4173'; // default 4173; set BHQ_PORT if another server already uses it

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    ...devices['Pixel 7'], // Android phone emulation (Chromium, touch, mobile viewport)
    baseURL: `http://localhost:${PORT}`,
    serviceWorkers: 'allow',
    acceptDownloads: true,
  },
  projects: [{ name: 'android-chromium (Pixel 7)', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: `node scripts/static-server.mjs dist ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
