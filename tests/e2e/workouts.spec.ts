import { expect, test } from '@playwright/test';
import { openApp, waitSaved } from './helpers';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('build, edit, reorder, duplicate, delete drills; schedule; edit a past instance; survives reload', async ({ page }) => {
  await openApp(page, '/train/workouts');
  await expect(page.getByTestId('workouts-empty')).toBeVisible(); // nothing hardcoded
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Shooting day');
  await page.getByTestId('create-workout-submit').click();
  for (const n of ['Form shooting', 'Ballhandling']) {
    await page.getByTestId('builder-add-drill').click();
    await page.getByTestId('picker-blank').click();
    await page.getByTestId('node-name').fill(n);
    if (n === 'Form shooting') {
      await page.getByTestId('node-category').selectOption('mid');
      await page.getByTestId('node-setsize').getByRole('button', { name: '15' }).click();
    } else {
      await page.getByTestId('node-stats-reps').click();
      await page.getByTestId('node-stats-rpe').click();
    }
    await page.getByTestId('node-save').click();
    await waitSaved(page);
  }
  const drills = page.getByTestId('builder-drill');
  await expect(drills).toHaveCount(2);
  await expect(drills.first()).toContainText('15');
  // sub-drill, reorder, duplicate, delete w/ confirm
  await drills.first().getByTestId('node-menu').click();
  await page.getByTestId('node-add-sub').click();
  await page.getByTestId('picker-blank').click();
  await page.getByTestId('node-name').fill('Left elbow');
  await page.getByTestId('node-save').click();
  await expect(page.getByTestId('builder-subdrill')).toHaveCount(1);
  await page.getByTestId('builder-drill').nth(1).getByTestId('node-menu').click();
  await page.getByTestId('node-up').click();
  await expect(page.getByTestId('builder-drill').first()).toContainText('Ballhandling');
  await page.getByTestId('builder-drill').first().getByTestId('node-menu').click();
  await page.getByTestId('node-dup').click();
  await expect(page.getByTestId('builder-drill')).toHaveCount(3);
  await page.getByTestId('builder-drill').nth(1).getByTestId('node-menu').click();
  await page.getByTestId('node-del').click();
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('builder-drill')).toHaveCount(3);
  await page.getByTestId('builder-drill').nth(1).getByTestId('node-menu').click();
  await page.getByTestId('node-del').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('builder-drill')).toHaveCount(2);
  await waitSaved(page);
  await page.getByTestId('builder-save').click();
  await expect(page.getByTestId('workout-item')).toContainText('Shooting day');

  // schedule it on a PAST date
  const past = new Date(); past.setDate(past.getDate() - 3);
  await page.getByTestId('workout-menu').click(); await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(iso(past));
  await page.getByTestId('sched-save').click();
  await waitSaved(page);

  // edit the historical instance
  await page.getByTestId('tab-train').click(); await page.getByTestId('train-schedule').click();
  await page.getByTestId('sched-day').fill(iso(past));
  await page.getByTestId('activity-open').click();
  const bh = page.getByTestId('inst-drill').filter({ hasText: 'Ballhandling' });
  await bh.getByTestId('stat-reps').fill('150');
  await bh.getByTestId('stat-rpe').fill('11');
  await bh.getByTestId('stat-rpe').blur();
  await expect(page.getByTestId('stat-error')).toContainText('RPE');
  await bh.getByTestId('stat-rpe').fill('8');
  await bh.getByTestId('stat-rpe').blur();
  await waitSaved(page);
  await bh.getByTestId('inst-edit').click();
  await page.getByTestId('node-name').fill('Two-ball dribbling');
  await page.getByTestId('node-save').click();
  await waitSaved(page);
  await page.getByTestId('inst-subdrill').filter({ hasText: 'Left elbow' }).getByTestId('inst-check').click();
  await waitSaved(page);
  await expect(page.getByTestId('inst-drill').filter({ hasText: 'Form shooting' }).getByTestId('inst-check')).toHaveAttribute('aria-checked', 'true');

  await page.reload();
  await page.getByTestId('tab-train').click(); await page.getByTestId('train-schedule').click();
  await page.getByTestId('sched-day').fill(iso(past));
  await page.getByTestId('activity-open').click();
  const bh2 = page.getByTestId('inst-drill').filter({ hasText: 'Two-ball dribbling' });
  await expect(bh2.getByTestId('stat-reps')).toHaveValue('150');
  await expect(bh2.getByTestId('stat-rpe')).toHaveValue('8');
  // template not changed by instance edit
  await page.getByTestId('tab-train').click();
  await page.getByTestId('train-workouts').click();
  await page.getByTestId('workout-menu').click(); await page.getByTestId('edit-workout').click();
  await expect(page.getByTestId('builder-tree')).toContainText('Ballhandling');
  await expect(page.getByTestId('builder-tree')).not.toContainText('Two-ball');
});

test('per-drill set size chip shows and edits; Add to schedule warns on overlap but never blocks (Add anyway)', async ({ page }) => {
  await openApp(page, '/train/workouts');
  await page.getByTestId('add-workout').click();
  await page.getByTestId('builder-name').fill('Overlap test');
  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('picker-blank').click();
  await page.getByTestId('node-name').fill('Spot shooting');
  await page.getByTestId('node-category').selectOption('three');
  await page.getByTestId('node-save').click();
  const chip = page.getByTestId('node-size').first();
  await expect(chip).toContainText('10');
  await chip.getByRole('button', { name: /More shots/ }).click();
  await expect(chip).toContainText('11');
  await chip.getByTestId('node-size-open').click();
  await page.getByTestId('node-setsize').getByRole('button', { name: '20' }).click();
  await page.getByTestId('setsize-use').click();
  await expect(chip).toContainText('20');
  await waitSaved(page);
  await page.getByTestId('builder-save').click();

  // existing timed activity 17:00-18:00 today
  const today = iso(new Date());
  await page.getByTestId('tab-train').click(); await page.getByTestId('train-schedule').click();
  await page.getByTestId('day-add').click();
  await page.getByTestId('add-activity-title').fill('Strength & conditioning');
  await page.getByTestId('add-activity-time').fill('17:00');
  await page.getByTestId('add-activity-duration').fill('60');
  await expect(page.getByTestId('overlap-warning')).toHaveCount(0);
  await page.getByTestId('add-activity-save').click();
  await waitSaved(page);

  await page.getByTestId('tab-train').click();
  await page.getByTestId('train-workouts').click();
  await page.getByTestId('workout-menu').click(); await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(today);
  await page.getByTestId('sched-time').fill('17:30');
  await expect(page.getByTestId('overlap-warning')).toContainText('Overlaps Strength & conditioning');
  await page.getByTestId('sched-anyway').click(); // non-blocking
  await waitSaved(page);
  await page.getByTestId('tab-train').click(); await page.getByTestId('train-schedule').click();
  await expect(page.getByTestId('activity')).toHaveCount(2);
});
