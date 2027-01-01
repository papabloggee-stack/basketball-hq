import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

/**
 * Screenshot pass (390×844, Android Chromium emulation). Data is entered through the real UI in this test,
 * so every number on the screenshots comes from the app's own storage and stats code (no mock data).
 */
test.use({ viewport: { width: 390, height: 844 } });
const OUT = '../app-screens';
const shot = async (page: Page, name: string, fullPage = false) => {
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('screenshot pass of main screens', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, '/');
  await expect(page.getByTestId('home-hero-card')).toBeVisible();
  await shot(page, '01-home-empty');

  // Build a workout: Form shooting (check-off), Stationary 3s with 3 spot sub-drills, Free throws, Ballhandling (reps + RPE)
  await go(page, '/train/workouts');
  await shot(page, '02-train-workouts-empty');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Individual shooting');
  await page.getByTestId('create-workout-submit').click();
  const addDrill = async (name: string, opts: { cat?: string; size?: string; stats?: string[]; parent?: number } = {}) => {
    if (opts.parent !== undefined) { await page.getByTestId('builder-node').nth(opts.parent).getByTestId('node-menu').click(); await page.getByTestId('node-add-sub').click(); await page.getByTestId('picker-blank').click(); }
    else await page.getByTestId('builder-add-drill').click();
    await page.getByTestId('node-name').fill(name);
    if (opts.cat) await page.getByTestId('node-cat').selectOption(opts.cat);
    if (opts.size) await page.getByTestId('node-setsize').getByRole('button', { name: opts.size, exact: true }).click();
    for (const s of opts.stats ?? []) await page.getByRole('button', { name: s, exact: false }).first().click();
    await page.getByTestId('node-save').click();
  };
  await addDrill('Warm-up');
  await addDrill('Stationary three-pointers', { cat: 'three' });
  for (const s of ['Left corner', 'Top of the key', 'Right corner']) await addDrill(s, { cat: 'three', parent: 1 });
  await addDrill('Free throws', { cat: 'ft', size: '20' });
  await addDrill('Ballhandling', { stats: ['reps', 'rpe'] });
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('*').forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); });
  await shot(page, '03-workout-builder');
  await page.getByTestId('builder-node').nth(2).getByTestId('node-size-open').click();
  await shot(page, '22-builder-set-size-sheet');
  await page.getByTestId('setsize-use').click();
  await page.getByTestId('builder-node').nth(1).getByTestId('node-menu').click();
  await shot(page, '23-builder-node-menu');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('builder-pick-drill').click();
  await shot(page, '24-builder-add-drill-picker');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('builder-save').click();
  await shot(page, '04-train-workouts');
  await page.getByTestId('workout-item').filter({ hasText: 'Individual shooting' }).getByTestId('workout-menu').click();
  await shot(page, '27-train-workout-menu');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('workout-item').filter({ hasText: 'Individual shooting' }).getByTestId('workout-menu').click(); await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(today());
  await page.getByTestId('sched-time').fill('16:00');
  await shot(page, '05-add-to-schedule-sheet');
  await page.getByTestId('sched-save').click();
  await waitSaved(page);
  await shot(page, '28-train-after-add-toast');
  await page.waitForTimeout(200);
  // second, overlapping add to show the non-blocking warning
  await page.getByTestId('workout-item').filter({ hasText: 'Individual shooting' }).getByTestId('workout-menu').click(); await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(today());
  await page.getByTestId('sched-time').fill('16:15');
  await expect(page.getByTestId('overlap-warning')).toBeVisible();
  await shot(page, '25-add-to-schedule-overlap-warning');
  await page.getByTestId('sheet-close').click();

  // Warm-up done, then log the corners in the tracker
  await go(page, '/train/schedule');
  await page.getByTestId('activity-open').first().click();
  await page.getByTestId('inst-drill').filter({ hasText: 'Warm-up' }).getByTestId('inst-check').click();
  await waitSaved(page);
  await page.getByTestId('inst-subdrill').filter({ hasText: 'Left corner' }).getByTestId('inst-log').click();
  await expect(page.getByTestId('tracker-title')).toContainText('Left corner');
  for (const k of ['make', 'make', 'miss', 'make', 'miss', 'make', 'make', 'miss']) await page.getByTestId(k).click();
  await waitSaved(page);
  await shot(page, '06-tracker-after-taps');
  await page.getByTestId('enter-set').click();
  await shot(page, '07-tracker-enter-set');
  await page.getByTestId('grid-6').click();
  await waitSaved(page);
  await go(page, '/');
  await expect(page.getByTestId('app-shell')).toBeVisible();

  await go(page, '/');
  await shot(page, '08-home');
  await shot(page, '09-home-full', true);
  await page.getByTestId('tab-train').click();
  await page.getByTestId('train-schedule').click();
  await shot(page, '11-schedule');
  await page.getByTestId('activity-open').first().click();
  await shot(page, '12-schedule-workout-expanded', true);

  await go(page, '/train/today');
  await shot(page, '13-train-today', true);
  await go(page, '/train/drills');
  await shot(page, '14-train-drills');

  await page.getByTestId('tab-stats').click();
  await shot(page, '15-stats-shooting', true);
  await go(page, '/stats/summary');
  await shot(page, '16-stats-summary', true);

  await page.getByTestId('tab-me').click();
  await shot(page, '17-more');
  await go(page, '/more/settings');
  await shot(page, '18-settings', true);
  await go(page, '/more/data');
  await shot(page, '19-data-backup', true);
  await go(page, '/log');
  await shot(page, '20-log-and-correct');
  await go(page, '/track');
  await shot(page, '21-quick-shot-set');
  await page.getByTestId('trk-contested-on').click();
  await shot(page, '26-tracker-contested-toggle');
});
