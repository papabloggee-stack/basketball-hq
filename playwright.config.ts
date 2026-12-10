import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    ...devices['Pixel 7'], // Android phone emulation (Chromium, touch, mobile viewport)
    baseURL: 'http://localhost:4173',
    serviceWorkers: 'allow',
    acceptDownloads: true,
  },
  projects: [{ name: 'android-chromium (Pixel 7)', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: 'node scripts/static-server.mjs dist 4173',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
  },
});
