import { chromium, devices, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addSetAndWait, logSet, openApp, waitForSwControl, waitSaved, go } from './helpers';

test.describe('Gate A — persistence & correctness (Android Chromium emulation)', () => {
  test('missing data shows as "No data", never 0% / NaN', async ({ page }) => {
    await openApp(page, '/stats/summary');
    const grid = page.getByTestId('stat-grid');
    for (const id of ['stat-fg', 'stat-three', 'stat-mid', 'stat-finishing', 'stat-ft']) {
      await expect(page.getByTestId(id)).toContainText('No data');
      await expect(page.getByTestId(id)).toContainText('—');
    }
    await expect(grid).not.toContainText('0%');
    await expect(grid).not.toContainText('NaN');
    await expect(page.getByTestId('by-location-empty')).toBeVisible();
    await openApp(page, '/log');
    await expect(page.getByTestId('entries-empty')).toBeVisible();

    // a real 0/12 is 0.0% (small sample); a 0/0 row stays "No data"
    await addSetAndWait(page, { cat: 'three', loc: 'Left wing 3', makes: '0', attempts: '12' });
    await addSetAndWait(page, { cat: 'ft', loc: 'Free throw', makes: '0', attempts: '0' });
    await expect(page.getByTestId('entry-pct').nth(1)).toHaveText('— No data');
    await go(page, '/stats/summary');
    await expect(page.getByTestId('stat-three')).toContainText('0.0%');
    await expect(page.getByTestId('stat-three')).toContainText('0/12');
    await expect(page.getByTestId('stat-three')).toContainText('small sample');
    await expect(page.getByTestId('stat-ft')).toContainText('No data');
    await expect(grid).not.toContainText('NaN');
  });

  test('invalid inputs are rejected and nothing is stored', async ({ page }) => {
    await openApp(page);
    for (const [m, a, msg] of [
      ['11', '10', "Makes can't be more than attempts."],
      ['3.5', '10', 'Use whole numbers of 0 or more.'],
      ['-1', '10', 'Use whole numbers of 0 or more.'],
      ['4', '', 'Enter attempts.'],
    ]) {
      await logSet(page, { cat: 'three', makes: m!, attempts: a! });
      await expect(page.getByTestId('log-error')).toHaveText(msg!);
    }
    await expect(page.getByTestId('entries-empty')).toBeVisible();
    // inline correction that breaks the rule is not saved
    await addSetAndWait(page, { cat: 'mid', loc: 'Left elbow', makes: '4', attempts: '10' });
    await page.getByTestId('entry-attempts').fill('3');
    await page.getByTestId('entry-attempts').blur();
    await expect(page.getByTestId('entry-error')).toContainText("Makes can't be more than attempts.");
    await page.reload();
    await expect(page.getByTestId('entry')).toHaveCount(1);
    await expect(page.getByTestId('entry-attempts')).toHaveValue('10');
    await expect(page.getByTestId('entry-makes')).toHaveValue('4');
  });

  test('data survives reload; stats match the worked example (Example C)', async ({ page }) => {
    await openApp(page);
    await addSetAndWait(page, { date: '2026-12-07', cat: 'three', loc: 'Right corner 3', makes: '12', attempts: '30' });
    await addSetAndWait(page, { date: '2026-12-07', cat: 'ft', loc: 'Free throw', makes: '8', attempts: '10' });
    await addSetAndWait(page, { date: '2026-12-09', cat: 'three', loc: 'Top of the key 3', makes: '9', attempts: '25' });
    await addSetAndWait(page, { date: '2026-12-09', cat: 'mid', loc: 'Right elbow', makes: '5', attempts: '10' });
    // autosave of an inline correction (5 -> 6 makes) on a past day
    await page.getByTestId('entry-makes').nth(1).fill('6');
    await page.getByTestId('entry-makes').nth(1).blur();
    await waitSaved(page);

    const check = async () => {
      await go(page, '/stats/summary');
      await page.getByTestId('period-week').click();
      await page.locator('input[type=date]').fill('2026-12-10');
      await expect(page.getByTestId('period-range')).toHaveText('2026-12-07 → 2026-12-13');
      await expect(page.getByTestId('stat-three')).toContainText('38.2%');
      await expect(page.getByTestId('stat-three')).toContainText('21/55');
      await expect(page.getByTestId('stat-fg')).toContainText('41.5%');
      await expect(page.getByTestId('stat-fg')).toContainText('27/65');
      await expect(page.getByTestId('stat-ft')).toContainText('80.0%');
      await expect(page.getByTestId('stat-ft')).toContainText('small sample');
      await expect(page.getByTestId('stat-mid')).toContainText('60.0%');
      await expect(page.getByTestId('stat-volume')).toContainText('75');
      await page.getByTestId('period-day').click();
      await page.locator('input[type=date]').fill('2026-12-11');
      await expect(page.getByTestId('stat-fg')).toContainText('No data'); // Friday: nothing logged
    };
    await check();
    await page.reload();
    await check();
  });

  test('data survives closing and reopening the browser (persistent profile)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bhq-profile-'));
    const { defaultBrowserType: _d, ...pixel } = devices['Pixel 7'];
    const opts = { ...pixel, baseURL: `http://localhost:${process.env.BHQ_PORT ?? '4173'}` };
    try {
      let ctx = await chromium.launchPersistentContext(dir, opts);
      let page = ctx.pages()[0] ?? (await ctx.newPage());
      await openApp(page);
      await addSetAndWait(page, { cat: 'finishing', loc: 'Paint left side', makes: '3', attempts: '7', contested: 'yes' });
      await addSetAndWait(page, { cat: 'three', loc: 'Left corner 3', makes: '6', attempts: '15' });
      const persisted = await page.evaluate(() => navigator.storage.persisted());
      test.info().annotations.push({ type: 'navigator.storage.persisted() in headless Chromium', description: String(persisted) });
      await ctx.close(); // browser fully closed

      ctx = await chromium.launchPersistentContext(dir, opts);
      page = ctx.pages()[0] ?? (await ctx.newPage());
      await openApp(page);
      await expect(page.getByTestId('entry')).toHaveCount(2);
      await expect(page.getByTestId('entries')).toContainText('contested');
      await go(page, '/stats/summary');
      await expect(page.getByTestId('stat-fin-contested')).toContainText('3/7');
      await expect(page.getByTestId('stat-three')).toContainText('6/15');
      await ctx.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('works offline after first load (service worker) and still saves', async ({ page, context }) => {
    await openApp(page);
    await waitForSwControl(page);
    await addSetAndWait(page, { cat: 'mid', loc: 'Left elbow', makes: '2', attempts: '4' });
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('app-shell')).toBeVisible();
    await expect(page.getByTestId('entry')).toHaveCount(1);
    await addSetAndWait(page, { cat: 'mid', loc: 'Right elbow', makes: '1', attempts: '4' });
    await page.reload();
    await expect(page.getByTestId('entry')).toHaveCount(2);
    await context.setOffline(false);
  });

  test('delete goes through undo (soft delete) and stays undone after reload', async ({ page }) => {
    await openApp(page);
    await addSetAndWait(page, { cat: 'three', loc: 'Right wing 3', makes: '5', attempts: '10' });
    await page.getByTestId('entry-delete').click();
    await expect(page.getByTestId('entries-empty')).toBeVisible();
    await page.getByTestId('undo-toast').getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('entry')).toHaveCount(1);
    await page.reload();
    await expect(page.getByTestId('entry')).toHaveCount(1);
  });

  test('mobile layout: no horizontal scroll, tap targets >= 48px, PIXEL tabs navigate, safe-area aware', async ({ page }) => {
    await openApp(page, '/');
    const check = async (where: string) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal overflow on ${where}`).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('button, input:not([type=file]):not(.week-date), select')]
          .filter((e) => !e.closest('.topbar .save-pill'))
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0 && r.height < 47.5).length,
      );
      expect(small, `controls under 48px tall on ${where}`).toBe(0);
    };
    await expect(page.getByTestId('tab-home')).toHaveAttribute('aria-current', 'page');
    for (const t of ['schedule', 'train', 'stats', 'more', 'home']) {
      await page.getByTestId(`tab-${t}`).click();
      await expect(page.getByTestId(`tab-${t}`)).toHaveAttribute('aria-current', 'page');
      await check(t);
    }
    for (const r of ['/log', '/more/data', '/more/settings', '/track', '/stats/summary']) { await go(page, r); await check(r); }
    const vp = await page.evaluate(() => document.querySelector('meta[name=viewport]')!.getAttribute('content'));
    expect(vp).toContain('viewport-fit=cover');
    const css = await page.evaluate(() => [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText); } catch { return []; } }).filter((t) => t.startsWith('.tabbar {')).join(''));
    expect(css).toContain('safe-area-inset-bottom');
  });
});
