import { expect, test } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('APEX review regressions: all 11 items verified end-to-end', async ({ page }) => {
  const today = iso(new Date());

  // APEX #11: Stats defaults to Shooting when no games are logged
  await openApp(page, '/stats');
  await expect(page.getByTestId('stats-shooting')).toHaveAttribute('aria-selected', 'true');

  // APEX #1 + #9: Workout builder inline editor not clipped, and workout-added drills sync to Drill Library
  await go(page, '/train/workouts');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Guard Shooting & Finishing');
  await page.getByTestId('create-workout-submit').click();

  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('node-name').fill('Catch & Shoot 3s');
  await page.getByTestId('node-cat').selectOption('three');
  await page.getByTestId('node-save').click();

  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('node-name').fill('Free Throws');
  await page.getByTestId('node-cat').selectOption('ft');
  await page.getByTestId('node-save').click();

  // Re-open first drill inline editor and verify it is NOT shifted right or clipped
  await page.locator('[data-testid="builder-node"]').first().getByTestId('node-toggle').click();
  const inlineEditor = page.locator('[data-testid="builder-node"].open [data-testid="drill-editor"]');
  await expect(inlineEditor).toBeVisible();
  const edBox = (await inlineEditor.boundingBox())!;
  expect(edBox.x).toBeGreaterThanOrEqual(0);
  expect(edBox.x + edBox.width).toBeLessThanOrEqual(412);
  const wbOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wbOverflow).toBeLessThanOrEqual(0);
  await page.getByTestId('node-cancel').click();

  await page.getByTestId('builder-save').click();
  await waitSaved(page);

  // APEX #9: Drills added inside the workout now appear in Train -> Drills
  await go(page, '/train/drills');
  await expect(page.getByText('Catch & Shoot 3s')).toBeVisible();
  await expect(page.getByText('Free Throws', { exact: true })).toBeVisible();

  // APEX #2: Schedule long-titled workout today and verify timeline "..." options button is not clipped
  await go(page, '/train/workouts');
  await page.getByTestId('workout-item').filter({ hasText: 'Guard Shooting & Finishing' }).getByTestId('workout-menu').click();
  await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(today);
  await page.getByTestId('sched-time').fill('16:00');
  await page.getByTestId('sched-save').click();
  await waitSaved(page);

  await go(page, '/train/today');
  const menuBtn = page.locator('[data-testid^="today-menu-"]').first();
  await expect(menuBtn).toBeVisible();
  const menuBox = (await menuBtn.boundingBox())!;
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(412);
  const tlOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(tlOverflow).toBeLessThanOrEqual(0);

  // APEX #3, #5, #6: Finishing court labels don't overlap, top % is small-sample grey <20, L hand saves Left-hand layup
  await go(page, '/track');
  await page.getByTestId('trk-cat-finishing').click();
  const labelBoxes = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('.court text.spot-name')];
    return texts.map((t) => {
      const r = t.getBoundingClientRect();
      return { text: t.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
  });
  expect(labelBoxes.length).toBe(3);
  for (let i = 0; i < labelBoxes.length; i++) {
    for (let j = i + 1; j < labelBoxes.length; j++) {
      const a = labelBoxes[i]!;
      const b = labelBoxes[j]!;
      const overlaps = !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      expect(overlaps, `Labels "${a.text}" and "${b.text}" should not overlap`).toBe(false);
    }
  }

  // L hand toggle syncs shot type to Left-hand layup & small sample stays grey
  await page.getByTestId('fin-hand-l').click();
  await expect(page.getByTestId('trk-type')).toHaveValue('sys-type-layup-left');
  await page.getByTestId('trk-contested-on').click();
  await page.getByTestId('make').click();
  await waitSaved(page);
  await expect(page.getByTestId('sum-pct')).toHaveAttribute('data-state', 'small');

  // Switch to Open, R hand and log 1 miss so both Open and Contested splits have data
  await page.getByTestId('fin-hand-r').click();
  await expect(page.getByTestId('trk-type')).toHaveValue('sys-type-layup-right');
  await page.getByTestId('trk-open').click();
  await page.getByTestId('miss').click();
  await waitSaved(page);

  // APEX #7: Stats > Finish shows Contested vs Open splits
  await go(page, '/stats/shooting');
  await page.getByRole('radio', { name: 'Finish' }).click();
  await expect(page.getByTestId('fin-split-open')).toBeVisible();
  await expect(page.getByTestId('fin-split-open')).toContainText('0/1');
  await expect(page.getByTestId('fin-split-contested')).toBeVisible();
  await expect(page.getByTestId('fin-split-contested')).toContainText('1/1');

  // APEX #8: Tapping Next spot right after auto-advance does not skip Left wing 3
  await go(page, '/track');
  await page.getByTestId('trk-cat-three').click();
  await page.getByTestId('spot-sys-loc-3-left-corner').click();
  await page.getByTestId('enter-set').click();
  await page.getByTestId('grid-7').click();
  await waitSaved(page);
  await expect(page.getByTestId('tracker-toast')).toContainText('Left wing 3');
  // Immediate manual tap on Next spot should keep us on Left wing 3 instead of skipping to Top of the key 3
  await page.getByTestId('next-spot').click();
  await expect(page.getByTestId('spot-sys-loc-3-left-wing')).toHaveAttribute('aria-pressed', 'true');

  // APEX #10: Logging 10 FTs in a scheduled workout shows logged status on Home
  await go(page, '/train/today');
  await page.locator('[data-testid^="today-start-"]').first().click();
  // Currently on Catch & Shoot 3s -> mark done to move to Free Throws
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Free Throws');
  await page.getByTestId('enter-set').click();
  await page.getByTestId('grid-8').click();
  await waitSaved(page);
  await go(page, '/home');
  await expect(page.getByTestId('home-hero-card')).toContainText('Free Throws · 8/10');
  await expect(page.getByTestId('home-log-session-btn')).toContainText('Resume session');
});

for (const width of [412, 360]) {
  test(`zero horizontal overflow across all main screens at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openApp(page, '/home');
    const routes = [
      '/home',
      '/train/today',
      '/train/schedule',
      '/train/workouts',
      '/train/drills',
      '/track',
      '/stats',
      '/stats/games',
      '/stats/shooting',
      '/stats/physical',
      '/me',
      '/me/recovery',
      '/me/fuel',
      '/me/scouting',
      '/me/data',
      '/me/settings',
    ];
    for (const r of routes) {
      await go(page, r);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal overflow on ${r} at ${width}px`).toBeLessThanOrEqual(0);
    }
  });
}
