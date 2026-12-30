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

  await expect(page.locator('[data-testid^="drill-row-"]')).toHaveCount(3);

  // --- Point 4: Delete drill via ⋯ overflow menu ---
  await page.locator('[data-testid^="drill-row-"]').filter({ hasText: 'Accidental drill' }).locator('[data-testid^="drill-menu-"]').click();
  await page.getByTestId('drill-action-delete').click();
  await waitSaved(page);
  await expect(page.locator('[data-testid^="drill-row-"]')).toHaveCount(2);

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
  await page.getByTestId('picker-blank').click();
  await page.getByTestId('node-name').fill('Form Shooting');
  await page.getByTestId('node-category').selectOption('mid');
  await page.getByTestId('node-save').click();
  await waitSaved(page);
  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('picker-blank').click();
  await page.getByTestId('node-name').fill('Corner 3s');
  await page.getByTestId('node-category').selectOption('three');
  await page.getByTestId('node-save').click();
  await waitSaved(page);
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

  // --- Point 1 + 6 + 7 + 8 on Train > Today ---
  await go(page, '/train/today');
  // All 4 items show on Today: 2 workouts + Team practice + Stretch
  await expect(page.getByTestId('today-workout')).toHaveCount(2);
  await expect(page.getByTestId('today-activity')).toHaveCount(2);
  // With 2 workouts, both default collapsed; expand Morning Shooting with its arrow
  await expect(page.getByTestId('workout-instance')).toHaveCount(0);
  await page.getByTestId('today-workout').filter({ hasText: 'Morning Shooting' }).getByTestId('today-workout-toggle').click();
  await expect(page.getByTestId('workout-instance')).toHaveCount(1);
  // Point 6: single clear Track button (no duplicate + Log)
  await expect(page.getByTestId('inst-drill').filter({ hasText: 'Corner 3s' }).getByTestId('inst-log')).toHaveText('Track');

  // Expand Stretch activity on Today and tick its steps -> auto-completes Stretch!
  const stretchCard = page.getByTestId('today-activity').filter({ hasText: 'Stretch' });
  await stretchCard.getByTestId('today-activity-toggle').click();
  await expect(stretchCard.getByTestId('activity-step')).toHaveCount(2);
  await stretchCard.getByTestId('step-check').nth(0).click();
  await waitSaved(page);
  await snap(page, '38-fixes-today-collapsed-and-steps');
  await stretchCard.getByTestId('step-check').nth(1).click();
  await waitSaved(page);
  await expect(stretchCard.getByTestId('today-activity-check')).toHaveAttribute('aria-checked', 'true');

  // --- Point 5a, 5b, 5c: Stationary shot type, clean Tracker header, Form Shooting excluded from By shot type ---
  // Log Form Shooting (10/10 Stationary)
  await page.getByTestId('inst-drill').filter({ hasText: 'Form Shooting' }).getByTestId('inst-log').click();
  await expect(page.getByTestId('trk-type')).toContainText('Stationary');
  await page.getByTestId('trk-type').selectOption('sys-type-stationary');
  // Verify header Open/Contested toggle does not overlap Shooting tracker label
  const labelBox = await page.locator('.tracker-card .overline').boundingBox();
  const toggleBox = await page.getByTestId('trk-contested').boundingBox();
  expect(labelBox).not.toBeNull();
  expect(toggleBox).not.toBeNull();
  const overlapsHeader = !(labelBox!.x + labelBox!.width <= toggleBox!.x + 1 || toggleBox!.x + toggleBox!.width <= labelBox!.x + 1 || labelBox!.y + labelBox!.height <= toggleBox!.y + 1 || toggleBox!.y + toggleBox!.height <= labelBox!.y + 1);
  expect(overlapsHeader).toBe(false);
  await snap(page, '38-fixes-tracker-header-stationary');

  await page.getByTestId('pill-made-sys-loc-mid-top').fill('10');
  await page.getByTestId('pill-att-sys-loc-mid-top').fill('10');
  await page.getByTestId('pill-att-sys-loc-mid-top').blur();
  await waitSaved(page);

  // Log Corner 3s (4/10 Stationary)
  await go(page, '/train/today');
  await page.getByTestId('inst-drill').filter({ hasText: 'Corner 3s' }).getByTestId('inst-log').click();
  await page.getByTestId('trk-type').selectOption('sys-type-stationary');
  await page.getByTestId('pill-made-sys-loc-3-left-corner').fill('4');
  await page.getByTestId('pill-att-sys-loc-3-left-corner').fill('10');
  await page.getByTestId('pill-att-sys-loc-3-left-corner').blur();
  await waitSaved(page);

  // Check Stats > By shot type: Stationary should be 40.0% (4/10), NOT 70.0% (14/20)!
  await go(page, '/stats');
  await page.getByRole('tab', { name: 'Summary' }).click();
  await expect(page.getByTestId('by-row-sys-type-stationary')).toContainText('40.0% (4/10)');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await snap(page, '38-fixes-stats-by-type');

  // No horizontal overflow at 390px
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
