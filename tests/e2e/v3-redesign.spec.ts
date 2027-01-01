import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

const SHOTS_DIR = '/workspace/raman-org/basketball-hq/app-screens';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

async function snap(page: Page, name: string) {
  await page.evaluate(() => { window.scrollTo(0, 0); (document.activeElement as HTMLElement | null)?.blur(); });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

test('v3 redesign: 4-tab nav + legacy route aliases, focus goals, browse-first drills w/ undo, one-tap tracker + repeat last spots + finishing toggles + FT tired, game log + pre/post check-in, physical, recovery/fuel, scouting & Pixel 7 screenshots', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page, '/');

  // --- 1. 4-tab nav & zero header +Log pill / green dot ---
  await expect(page.getByTestId('tab-home')).toBeVisible();
  await expect(page.getByTestId('tab-train')).toBeVisible();
  await expect(page.getByTestId('tab-stats')).toBeVisible();
  await expect(page.getByTestId('tab-me')).toBeVisible();
  await expect(page.getByTestId('log-pill')).toHaveCount(0);

  // Pre-game pill hidden on non-game day (FORGE review note #3)
  await expect(page.getByTestId('home-pregame-pill')).toHaveCount(0);

  // Legacy route aliases all resolve cleanly
  await go(page, '/schedule');
  await expect(page.getByTestId('train-schedule')).toHaveAttribute('aria-selected', 'true');
  await go(page, '/more');
  await expect(page.getByTestId('me-screen')).toBeVisible();
  await go(page, '/recovery');
  await expect(page.getByTestId('recovery-screen')).toBeVisible();
  await go(page, '/fuel');
  await expect(page.getByTestId('fuel-screen')).toBeVisible();
  await go(page, '/court');
  await expect(page.getByTestId('stats-shooting-empty')).toBeVisible();
  await snap(page, '40-v3-09-stats-shooting-empty');

  // --- 2. Home: Set Today's Focus goals ---
  await go(page, '/');
  await page.getByTestId('edit-focus-btn').click();
  await page.getByTestId('focus-input-1').fill('TOV ≤ 2 per game — slow down in traffic');
  await page.getByTestId('focus-input-2').fill('Two-foot finishes off both R & L hands');
  await page.getByTestId('focus-save-btn').click();
  await waitSaved(page);
  await expect(page.getByTestId('home-focus-card')).toContainText('TOV ≤ 2 per game');

  // --- 3. Browse-first Drills + New sheet + ⋯ Delete with 5s Undo ---
  await go(page, '/train/drills');
  await page.getByTestId('drill-new-btn').click();
  await page.getByTestId('drill-create-name').fill('5-Spot Catch & Shoot 3s');
  await page.getByTestId('drill-type-shooting').click();
  await page.getByTestId('drill-create-submit').click();
  await waitSaved(page);
  await expect(page.getByTestId('drill-list')).toContainText('5-Spot Catch & Shoot 3s');

  // Create accidental drill, delete via ⋯ sheet, then Undo it!
  await page.getByTestId('drill-new-btn').click();
  await page.getByTestId('drill-create-name').fill('Temp Undo Drill');
  await page.getByTestId('drill-type-finishing').click();
  await page.getByTestId('drill-create-submit').click();
  await waitSaved(page);
  const tempRow = page.locator('[data-testid^="drill-row-"]').filter({ hasText: 'Temp Undo Drill' });
  await expect(tempRow).toBeVisible();
  await snap(page, '40-v3-12-drill-library');
  await tempRow.locator('[data-testid^="drill-menu-"]').click();
  await expect(page.getByTestId('drill-action-sheet')).toBeVisible();
  await page.getByTestId('drill-action-delete').click();
  await waitSaved(page);
  await expect(tempRow).toHaveCount(0);
  // Click Undo in toast -> drill returns!
  await page.locator('.toast button', { hasText: 'Undo' }).click();
  await waitSaved(page);
  await expect(tempRow).toBeVisible();

  // --- 4. Schedule a workout + Team practice for today so Home Hero & Train Today Timeline are rich ---
  await go(page, '/train/workouts');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Guard Shooting & Finishing');
  await page.getByTestId('create-workout-submit').click();
  await page.locator('[data-testid="qa-chip"][data-preset="p-cs3"]').click();
  await waitSaved(page);
  await page.getByTestId('qa-tab-finishing').click();
  await page.locator('[data-testid="qa-chip"][data-preset="p-mikan"]').click();
  await page.getByTestId('qa-tab-shooting').click();
  await waitSaved(page);
  await page.locator('[data-testid="qa-chip"][data-preset="p-ft"]').click();
  await waitSaved(page);
  await page.getByTestId('builder-save').click();
  await waitSaved(page);
  await page.getByTestId('workout-item').filter({ hasText: 'Guard Shooting & Finishing' }).locator('[data-testid^="schedule-tpl-"]').click();
  await page.getByTestId('sched-time').fill('18:30');
  await page.getByTestId('sched-save').click();
  await waitSaved(page);

  await go(page, '/train/today');
  await expect(page.getByTestId('today-timeline')).toBeVisible();
  await snap(page, '40-v3-02-train-today');

  // --- 5. One-tap MAKE/MISS logging + Repeat Last Spots + Sticky Finishing Toggles + FT Tired ---
  // Seed a prior day's 3PT session so Repeat Last Spots appears on today's quick session
  await go(page, '/track');
  await page.getByTestId('tracker-date').fill(daysAgo(2));
  await page.getByTestId('spot-sys-loc-3-left-corner').click();
  await page.getByTestId('make').click();
  await page.getByTestId('make').click();
  await page.getByTestId('miss').click();
  await waitSaved(page);

  // Switch back to today -> Repeat last spots button is visible & works!
  await page.getByTestId('tracker-date').fill(iso(new Date()));
  await expect(page.getByTestId('repeat-last-spots')).toBeVisible();
  await page.getByTestId('repeat-last-spots').click();
  await expect(page.getByTestId('qb-location')).toContainText(/Left corner/i);
  await page.getByTestId('shot-style-catch-shoot').click();
  await page.getByTestId('make').click();
  await page.getByTestId('make').click();
  await page.getByTestId('miss').click();
  await waitSaved(page);
  await expect(page.getByTestId('sum-made')).toHaveText('2');
  await expect(page.getByTestId('sum-att')).toHaveText('3');
  await snap(page, '40-v3-04-tracker-live');

  // Sticky Finishing toggles (hand R/L, 1-ft/2-ft, open/contested)
  await page.getByTestId('trk-cat-finishing').click();
  await expect(page.getByTestId('finishing-sticky-toggles')).toBeVisible();
  await page.getByTestId('fin-hand-r').click();
  await page.getByTestId('fin-takeoff-2').click();
  await page.getByTestId('fin-contested').click();
  await page.getByTestId('make').click();
  await page.getByTestId('make').click();
  await page.getByTestId('fin-takeoff-1').click();
  await page.getByTestId('miss').click();
  await waitSaved(page);
  await expect(page.getByTestId('finishing-live-splits')).toContainText('2-foot: 2/2');
  await expect(page.getByTestId('finishing-live-splits')).toContainText('1-foot R: 0/1');
  await snap(page, '40-v3-05-tracker-finishing');

  // Free Throws: 2-shot trip + Tired toggle
  await page.getByTestId('trk-cat-ft').click();
  await expect(page.getByTestId('ft-trip-bar')).toBeVisible();
  await page.getByTestId('ft-tired-toggle').click();
  await expect(page.getByTestId('ft-tired-toggle')).toContainText('Tired: ON');
  await page.getByTestId('make').click();
  await page.getByTestId('make').click();
  await waitSaved(page);
  await snap(page, '40-v3-06-tracker-ft');

  // --- 6. Game Log with Turnover Tags + Pre-Game Checklist + 2-Min Post-Game Check-in ---
  await go(page, '/stats/games/pregame');
  await page.getByTestId('pregame-wu-wu-dynamic').click();
  await page.getByTestId('pregame-save-btn').click();
  await waitSaved(page);

  // Log 2 games so the SVG trend chart renders!
  await go(page, '/stats/games/log');
  await page.getByTestId('glog-date').fill(daysAgo(7));
  await page.getByTestId('glog-opponent').fill('CSKA U16');
  await page.getByTestId('glog-result-l').click();
  await page.getByTestId('glog-min').fill('16');
  await page.getByTestId('glog-pts').fill('10');
  await page.getByTestId('glog-fgm').fill('4');
  await page.getByTestId('glog-fga').fill('9');
  await page.getByTestId('glog-ftm').fill('2');
  await page.getByTestId('glog-fta').fill('3');
  await page.getByTestId('glog-ast').fill('3');
  await page.getByTestId('glog-tov').fill('3');
  await page.getByTestId('glog-tag-bad-pass').click();
  await page.getByTestId('glog-tag-bad-pass').click();
  await page.getByTestId('glog-tag-lost-handle').click();
  await snap(page, '40-v3-07-log-game');
  await page.getByTestId('glog-save-btn').click();
  await waitSaved(page);

  await go(page, '/stats/games/log');
  await page.getByTestId('glog-date').fill(iso(new Date()));
  await page.getByTestId('glog-opponent').fill('Dynamo U16');
  await page.getByTestId('glog-result-w').click();
  await page.getByTestId('glog-min').fill('18');
  await page.getByTestId('glog-pts').fill('13');
  await page.getByTestId('glog-fgm').fill('5');
  await page.getByTestId('glog-fga').fill('9');
  await page.getByTestId('glog-ftm').fill('3');
  await page.getByTestId('glog-fta').fill('4');
  await page.getByTestId('glog-ast').fill('5');
  await page.getByTestId('glog-tov').fill('2');
  await page.getByTestId('glog-tag-bad-pass').click();
  await page.getByTestId('glog-tag-lost-handle').click();
  await page.getByTestId('glog-save-btn').click();
  await waitSaved(page);

  // Post-game check-in: score goals + attach film clip + save
  await expect(page.getByTestId('postgame-screen')).toBeVisible();
  await page.getByTestId('postgame-goal-0').click(); // Hit
  await page.getByTestId('postgame-goal-1').click(); // Hit
  await page.getByTestId('clip-label-input').fill('Two-foot L-hand finish vs help');
  await page.getByTestId('clip-ts-input').fill('04:18');
  await page.getByTestId('clip-url-input').fill('https://youtu.be/example123');
  await page.getByTestId('clip-add-btn').click();
  await waitSaved(page);
  await page.getByTestId('postgame-reflection').fill('Slowed down off PnR in Q3.');
  await snap(page, '40-v3-10-postgame-checkin');
  await page.getByTestId('postgame-save-btn').click();
  await waitSaved(page);

  // Stats > Games populated
  await go(page, '/stats/games');
  await expect(page.getByTestId('games-per20-hero')).toBeVisible();
  await expect(page.getByTestId('turnover-breakdown-card')).toContainText('Bad pass');
  await snap(page, '40-v3-08-stats-games');

  // Stats > Shooting populated (Finish with Open/Contested splits) + Share with APEX
  await go(page, '/stats/shooting');
  await page.getByRole('radio', { name: 'Finish' }).click();
  await expect(page.getByTestId('fin-split-contested')).toBeVisible();
  await snap(page, '40-v3-09b-stats-shooting-data');
  await page.getByRole('button', { name: /Share with APEX/i }).click();
  await expect(page.getByTestId('share-sheet')).toBeVisible();
  await snap(page, '40-v3-16-share-apex');
  await page.getByTestId('share-sheet').getByRole('button', { name: 'Close' }).click();

  // --- 7. Physical Testing ---
  await go(page, '/stats/physical');
  await page.getByTestId('physical-log-first-btn').click();
  await page.getByTestId('phys-weight').fill('71.4');
  await page.getByTestId('phys-vertical').fill('66.5');
  await page.getByTestId('phys-height').fill('184');
  await page.getByTestId('phys-save-btn').click();
  await waitSaved(page);
  await expect(page.getByTestId('stats-physical-view')).toContainText('71.4');
  await snap(page, '40-v3-11-stats-physical');

  // --- 8. Recovery (RESET) & Fuel (FUEL) + Unambiguous Soreness + Sleep Chart Legend ---
  await go(page, '/me/recovery');
  await page.getByTestId('sleep-bedtime').fill('23:15');
  await page.getByTestId('sleep-wake').fill('07:00');
  await page.getByTestId('sleep-quality-4').click();
  await page.getByTestId('sleep-soreness-2').click();
  await page.getByTestId('sleep-energy-4').click();
  await page.getByTestId('sleep-save').click();
  await waitSaved(page);
  await expect(page.getByTestId('soreness-clear-badge')).toContainText('Soreness: Low · 2/5');
  await expect(page.getByTestId('sleep-chart-legend')).toContainText('Hit 8h+ goal');
  await snap(page, '40-v3-14-recovery');
  await page.getByRole('button', { name: /Share with RESET/i }).first().click();
  await expect(page.getByTestId('reset-share-sheet')).toBeVisible();
  await snap(page, '40-v3-14b-share-reset');
  await page.getByTestId('reset-share-sheet').getByRole('button', { name: 'Close' }).click();

  await go(page, '/me/fuel');
  await page.getByTestId('fuel-quick-500').click();
  await page.getByTestId('fuel-quick-500').click();
  await page.getByTestId('meal-foods').fill('Tvorog (5%) + oats + banana + honey');
  await page.getByTestId('meal-save').click();
  await waitSaved(page);
  await snap(page, '40-v3-17-fuel');
  await page.getByRole('button', { name: /Share with FUEL/i }).first().click();
  await expect(page.getByTestId('fuel-share-sheet')).toBeVisible();
  await snap(page, '40-v3-17b-share-fuel');
  await page.getByTestId('fuel-share-sheet').getByRole('button', { name: 'Close' }).click();

  // --- 9. Me Hub & Scouting Profile ---
  await go(page, '/me');
  await expect(page.getByTestId('me-screen')).toBeVisible();
  await snap(page, '40-v3-15-me-hub');

  await go(page, '/me/scouting');
  await expect(page.getByTestId('scouting-card')).toContainText('Raman Kataria');
  await expect(page.getByTestId('scouting-initials')).toHaveText('RK');
  await snap(page, '40-v3-20-scouting-profile');

  // --- 10. Populated Home Screen screenshot ---
  await go(page, '/');
  await expect(page.getByTestId('home-hero-card')).toContainText('Guard Shooting & Finishing');
  await expect(page.getByTestId('home-recovery-pill')).toContainText('7h 45m');
  await snap(page, '40-v3-01-home');

  // --- 11. v3.1 L1 Workout Builder draft + inline Add drill + Unsaved drill prompt (screens 28 & 29) ---
  await go(page, '/train/workouts');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Evening 3PT & Handle');
  await page.getByTestId('create-workout-submit').click();
  await page.getByTestId('builder-add-drill').click();
  await expect(page.getByTestId('inline-new-drill-card')).toBeVisible();
  await page.getByTestId('node-name').fill('Corner 3s off relocation');
  await snap(page, '40-v3-28-builder-inline-drill');
  // Tap Save workout while inline drill is unsaved -> screen 29 prompt appears!
  await page.getByTestId('builder-save').click();
  await expect(page.getByTestId('unsaved-drill-prompt')).toBeVisible();
  await expect(page.getByTestId('unsaved-drill-prompt')).toContainText('Corner 3s off relocation');
  await snap(page, '40-v3-29-unsaved-drill-prompt');
  await page.getByTestId('unsaved-drill-add-and-save').click();
  await expect(page.getByTestId('global-toast')).toContainText('Workout saved to library');
  await expect(page.getByTestId('workout-item').filter({ hasText: 'Evening 3PT & Handle' })).toBeVisible();

  // --- 12. v3.1 L15/L16/L17 Meal delete undo, Water clear undo, Sleep delete undo & L20 validation no-leak ---
  await go(page, '/me/fuel');
  await page.getByTestId('meal-delete').first().click();
  await expect(page.getByTestId('meal-delete-toast')).toContainText('Meal deleted');
  await page.getByTestId('meal-delete-toast').getByRole('button', { name: 'Undo' }).click();
  await waitSaved(page);

  await page.getByTestId('water-clear').click();
  await expect(page.getByTestId('water-clear-toast')).toContainText('Water cleared');
  await page.getByTestId('water-clear-toast').getByRole('button', { name: 'Undo' }).click();
  await waitSaved(page);

  await go(page, '/me/recovery');
  await page.getByTestId('sleep-delete').click();
  await expect(page.getByTestId('sleep-delete-toast')).toContainText('Sleep log deleted');
  await page.getByTestId('sleep-delete-toast').getByRole('button', { name: 'Undo' }).click();
  await waitSaved(page);

  // L20: invalid sleep bedtime shows inline error and NEVER leaks global save-error to Log game
  await page.getByTestId('sleep-bedtime').fill('99:99');
  await page.getByTestId('sleep-save').click();
  await expect(page.getByTestId('sleep-error')).toBeVisible();
  await go(page, '/stats/games/log');
  await expect(page.getByTestId('save-error')).toHaveCount(0);
  await expect(page.getByTestId('glog-save-btn')).toBeDisabled();
  await expect(page.getByTestId('glog-save-hint')).toContainText('Enter the opponent');

  // --- 13. v3.1 Home Game-Day variant (01b) ---
  await go(page, '/train/schedule');
  await page.getByRole('button', { name: /Add activity/i }).click();
  await page.getByTestId('add-activity-title').fill('League Game vs Dynamo U16');
  await page.getByTestId('add-activity-time').fill('14:00');
  await page.getByTestId('add-activity-save').click();
  await waitSaved(page);
  await snap(page, '40-v3-03-train-schedule');
  await go(page, '/');
  await expect(page.getByTestId('home-gameday-hero')).toBeVisible();
  await expect(page.getByTestId('home-gameday-checklist')).toContainText('Water bottle and kit packed');
  await expect(page.getByTestId('home-pregame-pill')).toHaveCount(0);
  await snap(page, '40-v3-01b-home-gameday');
});
