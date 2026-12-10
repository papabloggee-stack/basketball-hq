import { chromium, devices, expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addSetAndWait, openApp, waitForSwControl } from './helpers';

const PORT = 4180;
function serve(dir: string): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['scripts/static-server.mjs', dir, String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout!.on('data', (b) => String(b).includes('serving') && resolve(p));
    p.on('error', reject);
  });
}
function stop(p: ChildProcess): Promise<void> {
  return new Promise((r) => { p.once('exit', () => r()); p.kill(); });
}

test('app update (new service worker + new build + additive DB migration) preserves data', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'bhq-update-'));
  const { defaultBrowserType: _d, ...pixel } = devices['Pixel 7'];
  let server = await serve('dist'); // build A (schema v1)
  const ctx = await chromium.launchPersistentContext(dir, { ...pixel, baseURL: `http://localhost:${PORT}`, serviceWorkers: 'allow' });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await openApp(page);
    await waitForSwControl(page);
    await addSetAndWait(page, { cat: 'three', loc: 'Right corner 3', makes: '4', attempts: '10' });
    await addSetAndWait(page, { cat: 'finishing', loc: 'Paint right side', makes: '6', attempts: '8', contested: 'yes' });
    await page.getByTestId('tab-data').click();
    await expect(page.getByTestId('build-info')).toHaveText('Build A · database schema v1');
    await expect(page.getByTestId('safety-count')).toHaveText('0 safety copies');

    // Deploy build B on the same address
    await stop(server);
    server = await serve('dist-b');
    await page.getByTestId('check-update').click();
    await expect(page.getByTestId('update-banner')).toBeVisible({ timeout: 30_000 });
    // prompt strategy: old version keeps running until the user taps Update
    await expect(page.getByTestId('build-info')).toHaveText('Build A · database schema v1');

    await page.getByTestId('update-apply').click();
    await expect(page.getByTestId('placeholder-banner')).toBeVisible();
    await page.getByTestId('tab-data').click();
    await expect(page.getByTestId('build-info')).toHaveText('Build B · database schema v2', { timeout: 30_000 });
    await expect(page.getByTestId('safety-count')).toHaveText('1 safety copy'); // pre-migration snapshot
    await page.getByTestId('tab-log').click();
    await expect(page.getByTestId('entry')).toHaveCount(2);
    await page.getByTestId('tab-stats').click();
    await page.getByTestId('period-day').click();
    await expect(page.getByTestId('stat-three')).toContainText('4/10');
    await expect(page.getByTestId('stat-fin-contested')).toContainText('6/8');
    const probe = await page.evaluate(
      () => new Promise<string>((res) => {
        const r = indexedDB.open('basketball-hq');
        r.onsuccess = () => {
          const g = r.result.transaction('migrationProbe').objectStore('migrationProbe').get('probe');
          g.onsuccess = () => { res(String(g.result?.note)); r.result.close(); };
        };
      }),
    );
    expect(probe).toBe('v2 additive migration ran');
  } finally {
    await ctx.close();
    await stop(server);
    rmSync(dir, { recursive: true, force: true });
  }
});
