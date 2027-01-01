import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

test.use({ viewport: { width: 390, height: 844 } });

const SHOTS_DIR = '/workspace/raman-org/basketball-hq/app-screens';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function snap(page: Page, name: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

test('FSE-9 all 8 phone fixes verified end-to-end with 390px screenshots', async ({ page }) => {
  test.setTimeout(45_000);
  const today = iso(new Date());
  await openApp(page, '/train/drills');

  // --- Point 3: Browse-first Drills + New sheet (Shooting, Dribbling, Finishing, Gym lift; no Timed/skill) ---
  await page.getByTestId('drill-new-btn').click();
  await expect(page.getByTestId('drill-type-shooting')).toBeVisible();
  await expect(page.getByTestId('drill-type-dribbling')).toBeVisible();
  await expect(page.getByTestId('drill-type-finishing')).toBeVisible();
  await expect(page.getByTestId('drill-type-lift')).toBeVisible();
  await expect(page.getByText('Timed / skill')).toHaveCount(0);

  await page.getByTestId('drill-create-name').fill('Two-ball pound');
  await page.getByTestId('drill-type-dribbling').click();
  await page.getByTestId('drill-create-submit').click();
  await waitSaved(page);

  await page.getByTestId('drill-new-btn').click();
  await page.getByTestId('drill-create-name').fill('Reverse Mikan');
  await page.getByTestId('drill-type-finishing').click();
  await page.getByTestId('drill-create-submit').click();
  await waitSaved(page);

  await page.getByTestId('drill-new-btn').click();
  await page.getByTestId('drill-create-name').fill('Accidental drill');
  await page.getByTestId('drill-type-shooting').click();
  await page.getByTestId('drill-create-submit').click();
  await waitSaved(page);

  await expect(page.locator('[data-testid^="drill-row-"]')).toHaveCount(67); // 3 created + 64 from the preloaded APEX plan

  // --- Point 4: Delete drill via ⋯ overflow menu ---
  await page.locator('[data-testid^="drill-row-"]').filter({ hasText: 'Accidental drill' }).locator('[data-testid^="drill-menu-"]').click();
  await page.getByTestId('drill-action-delete').click();
  await waitSaved(page);
  await expect(page.locator('[data-testid^="drill-row-"]')).toHaveCount(66); // 2 created + 64 from the preloaded APEX plan

  // Open Edit drill sheet to check "Ball handling" is not truncated
  await page.locator('[data-testid^="drill-row-"]').filter({ hasText: 'Two-ball pound' }).locator('[data-testid^="drill-menu-"]').click();
  await page.getByTestId('drill-action-edit').click();
  await expect(page.getByTestId('node-group-handling')).toContainText('Ball handling');
  await page.getByTestId('sheet-close').click();

  // --- Build 2 workouts and schedule them today using 24-hour time (Point 2) ---
  await go(page, '/train/workouts');
  // Workout 1: Shooting (Form Shooting + Corner 3s)
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Morning Shooting');
  await page.getByTestId('create-workout-submit').click();
  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('node-name').fill('Form Shooting');
  await page.getByTestId('node-cat').selectOption('mid');
  await page.getByTestId('node-save').click();
  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('node-name').fill('Corner 3s');
  await page.getByTestId('node-cat').selectOption('three');
  await page.getByTestId('node-save').click();
  await page.getByTestId('builder-save').click();
  await waitSaved(page);

  await page.getByTestId('workout-item').filter({ hasText: 'Morning Shooting' }).getByTestId('workout-menu').click();
  await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(today);
  // Point 2: type 24-hour time 18:30 directly
  await page.getByTestId('sched-time').fill('18:30');
  await page.getByTestId('sched-time').blur();
  await expect(page.getByTestId('sched-time')).toHaveValue('18:30');
  await snap(page, '38-fixes-time-24h');
  await page.getByTestId('sched-save').click();
  await waitSaved(page);

  // Workout 2: Gym Lift
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Lower Body Lift');
  await page.getByTestId('create-workout-submit').click();
  await page.getByTestId('builder-cat-gym').click();
  await page.locator('[data-testid="qa-chip"][data-preset="p-squat"]').click();
  await waitSaved(page);
  await page.getByTestId('builder-save').click();
  await waitSaved(page);
  await page.getByTestId('workout-item').filter({ hasText: 'Lower Body Lift' }).getByTestId('workout-menu').click();
  await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(today);
  await page.getByTestId('sched-time').fill('19:30');
  await page.getByTestId('sched-save').click();
  await waitSaved(page);

  // --- Point 2 + 7 + 8: Add Team practice (18:30) and Stretch with steps to Today ---
  await go(page, `/schedule/${today}`);
  await page.getByTestId('day-add').click();
  await page.getByTestId('add-activity-title').fill('Team practice');
  await page.getByTestId('add-activity-time').fill('18:30');
  await page.getByTestId('add-activity-duration').fill('90');
  await page.getByTestId('add-activity-save').click();
  await waitSaved(page);

  await page.getByTestId('day-add').click();
  await page.getByTestId('quick-act-stretch').click();
  await page.getByTestId('add-activity-time').fill('21:00');
  await page.getByTestId('add-activity-duration').fill('15');
  await page.getByTestId('add-activity-step-input').fill('Hamstring stretch');
  await page.getByTestId('add-activity-step-btn').click();
  await page.getByTestId('add-activity-step-input').fill('Hip flexors');
  await page.getByTestId('add-activity-step-btn').click();
  await page.getByTestId('add-activity-save').click();
  await waitSaved(page);

  // --- Point 1 + 6 + 7 + 8 on Train > Today (v3 read-only timeline) & Schedule ---
  await go(page, '/train/today');
  await expect(page.getByTestId('today-timeline')).toContainText('Morning Shooting');
  await expect(page.getByTestId('today-timeline')).toContainText('Lower Body Lift');
  await expect(page.getByTestId('today-timeline')).toContainText('Team practice');
  await expect(page.getByTestId('today-timeline')).toContainText('Stretch');

  // Open Schedule to expand Morning Shooting and Stretch steps
  await go(page, '/train/schedule');
  const stretchCard = page.getByTestId('activity').filter({ hasText: 'Stretch' });
  await stretchCard.getByTestId('activity-open').click();
  await expect(stretchCard.getByTestId('activity-step')).toHaveCount(2);
  await stretchCard.getByTestId('step-check').nth(0).click();
  await waitSaved(page);
  await stretchCard.getByTestId('step-check').nth(1).click();
  await waitSaved(page);

  const msCard = page.getByTestId('activity').filter({ hasText: 'Morning Shooting' });
  await msCard.getByTestId('activity-open').click();
  await expect(page.getByTestId('inst-drill').filter({ hasText: 'Corner 3s' }).getByTestId('inst-log')).toHaveText('Track');

  // --- Point 5a, 5b, 5c: Stationary shot type, clean Tracker header, Form Shooting excluded from By shot type ---
  await page.getByTestId('inst-drill').filter({ hasText: 'Form Shooting' }).getByTestId('inst-log').click();
  await expect(page.getByTestId('trk-type')).toContainText('Stationary');
  await page.getByTestId('trk-type').selectOption('sys-type-stationary');
  await page.getByTestId('pill-made-sys-loc-mid-top').fill('10');
  await page.getByTestId('pill-att-sys-loc-mid-top').fill('10');
  await page.getByTestId('pill-att-sys-loc-mid-top').blur();
  await waitSaved(page);

  // Log Corner 3s (4/10 Stationary)
  await go(page, '/train/schedule');
  await page.getByTestId('activity').filter({ hasText: 'Morning Shooting' }).getByTestId('activity-open').click();
  await page.getByTestId('inst-drill').filter({ hasText: 'Corner 3s' }).getByTestId('inst-log').click();
  await page.getByTestId('trk-type').selectOption('sys-type-stationary');
  await page.getByTestId('pill-made-sys-loc-3-left-corner').fill('4');
  await page.getByTestId('pill-att-sys-loc-3-left-corner').fill('10');
  await page.getByTestId('pill-att-sys-loc-3-left-corner').blur();
  await waitSaved(page);

  // Check Stats > Summary > By shot type: Stationary should be 40.0% (4/10), NOT 70.0% (14/20)!
  await go(page, '/stats/summary');
  await expect(page.getByTestId('by-row-sys-type-stationary')).toContainText('40.0% (4/10)');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await snap(page, '38-fixes-stats-by-type');

  // No horizontal overflow at 390px
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
