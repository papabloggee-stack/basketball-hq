import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

/**
 * FSE-5 (11 Dec 2026): workout categories with their own icons, the faster drill builder (quick-add / custom / inline edit),
 * and gym lifts (sets × reps × kg) through the real UI on an emulated Pixel 7. Also writes screenshots 34–36.
 */
test.use({ viewport: { width: 390, height: 844 } });
const OUT = '../app-screens';
const shot = async (page: Page, name: string, fullPage = false) => { await page.waitForTimeout(200); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage }); };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const catsOf = (page: Page, testId: string) => page.getByTestId(testId).evaluateAll((els) => els.map((e) => e.getAttribute('data-category') ?? '').sort());

async function newWorkout(page: Page, name: string, cat: 'shooting' | 'handling' | 'gym' | 'finishing', presets: string[]) {
  await go(page, '/train/workouts');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill(name);
  await page.getByTestId('create-workout-submit').click();
  await page.getByTestId(`builder-cat-${cat}`).click();
  await expect(page.getByTestId(`builder-cat-${cat}`)).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('qa-chips')).toHaveAttribute('data-group', cat); // quick-add opens on the workout's category
  for (const p of presets) {
    await page.locator(`[data-testid="qa-chip"][data-preset="${p}"]`).click();
  }
  await expect(page.getByTestId('builder-node')).toHaveCount(presets.length);
}
async function saveAndSchedule(page: Page, name: string) {
  await page.getByTestId('builder-save').click();
  await waitSaved(page);
  const item = page.getByTestId('workout-item').filter({ hasText: name });
  await item.getByTestId('workout-menu').click(); await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(iso(new Date()));
  await page.getByTestId('sched-save').click();
  await waitSaved(page);
}

test('four workout types with distinct icons on Train, Home, Schedule; faster builder (quick-add, custom drill, inline edit / reorder / duplicate / remove)', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, '/');

  // Gym workout via quick-add chips + inline editing
  await newWorkout(page, 'Gym — legs & pull', 'gym', ['p-squat', 'p-bench']);
  const drills = page.getByTestId('builder-node');
  await expect(drills.first()).toHaveAttribute('data-kind', 'lift');
  await expect(drills.first().getByTestId('node-icon')).toHaveAttribute('data-category', 'gym');
  await drills.nth(1).getByTestId('node-toggle').click();
  await expect(page.getByTestId('drill-editor')).toHaveCount(1); // inline, no sheet
  await expect(page.getByTestId('node-sheet')).toHaveCount(0);
  await page.getByTestId('node-lift-reps').fill('5');
  await page.getByTestId('node-lift-weight').fill('60');
  await page.getByTestId('node-save').click();
  await waitSaved(page);
  await expect(drills.nth(1)).toContainText('3 × 5 · 60 kg');
  await drills.nth(1).getByTestId('node-sets-plus').click(); // inline sets stepper
  await expect(drills.nth(1).getByTestId('node-sets-val')).toHaveText('4×5');
  // custom drill (L8: opens inline new-drill card without creating a placeholder)
  await page.getByTestId('qa-custom').click();
  await expect(page.getByTestId('inline-new-drill-card')).toBeVisible();
  await expect(drills).toHaveCount(2);
  await page.getByTestId('node-name').fill('Copenhagen plank');
  await page.getByTestId('node-kind-dribbling').click();
  await page.getByTestId('node-minutes').fill('4');
  await page.getByTestId('node-save').click();
  await expect(drills).toHaveCount(3);
  await expect(drills.nth(2)).toContainText('Copenhagen plank');
  await expect(drills.nth(2)).toContainText('4 min');
  // inline reorder / duplicate / remove
  await drills.nth(2).getByTestId('node-toggle').click();
  await page.getByTestId('node-inline-up').click();
  await expect(drills.nth(1)).toContainText('Copenhagen plank');
  await page.getByTestId('node-cancel').click();
  await drills.nth(0).getByTestId('node-toggle').click();
  await page.getByTestId('node-inline-dup').click();
  await expect(drills).toHaveCount(4);
  await expect(drills.nth(1)).toContainText('Back Squat (copy)');
  await drills.nth(1).getByTestId('node-toggle').click();
  await page.getByTestId('node-inline-del').click();
  await page.getByTestId('confirm-ok').click();
  await expect(drills).toHaveCount(3);
  // quick-add from another category inside a gym workout (mixed workout), then Undo it
  await page.getByTestId('qa-tab-handling').click();
  await page.locator('[data-testid="qa-chip"][data-preset="p-pound"]').click();
  await expect(drills).toHaveCount(4);
  await page.getByTestId('builder-toast').getByRole('button', { name: 'Undo' }).click();
  await expect(drills).toHaveCount(3);
  await saveAndSchedule(page, 'Gym — legs & pull');

  // Shooting workout: screenshot of the builder with type picker + quick add
  await newWorkout(page, 'Game-speed shooting', 'shooting', ['p-cs3', 'p-corner3', 'p-pullup', 'p-ft']);
  await expect(page.getByTestId('builder-node').first()).toHaveAttribute('data-kind', 'shooting');
  await saveAndSchedule(page, 'Game-speed shooting');
  // Screenshot: reopen the builder (no toast), tall phone viewport so picker, drills and quick-add are all in one picture
  await page.getByTestId('workout-item').filter({ hasText: 'Game-speed shooting' }).getByTestId('workout-menu').click(); await page.getByTestId('edit-workout').click();
  await page.setViewportSize({ width: 390, height: 1400 });
  await page.evaluate(() => { window.scrollTo(0, 0); (document.activeElement as HTMLElement | null)?.blur(); });
  await shot(page, '35-easy-drill-builder');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByTestId('builder-save').click();

  await newWorkout(page, 'Handles', 'handling', ['p-pound', 'p-twoball', 'p-cone']);
  await page.getByTestId('builder-save').click();
  await newWorkout(page, 'Finishing package', 'finishing', ['p-mikan', 'p-euro', 'p-contact']);
  await page.getByTestId('builder-save').click();

  // Train → Workouts: one card per type, four different icons
  await expect(page.getByTestId('workout-item')).toHaveCount(24); // 4 created + 20 from the preloaded APEX plan
  await expect.poll(async () => [...new Set(await catsOf(page, 'workout-cat'))].sort()).toEqual(['finishing', 'gym', 'handling', 'shooting']); // 4 created + 20 APEX plan templates
  const icons = await page.getByTestId('workout-cat').evaluateAll((els) => els.map((e) => e.querySelector('svg')!.innerHTML));
  expect(new Set(icons).size).toBe(4); // four different drawings, not one icon recoloured
  
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, '34-workout-categories');
  await page.getByTestId('filter-gym').click();
  await expect(page.getByTestId('workout-item')).toHaveCount(4); // 1 created + 3 APEX gym templates;
  await expect(page.getByTestId('workout-item').filter({ hasText: 'Gym — legs & pull' })).toHaveCount(1);
  await page.getByTestId('filter-all').click();

  // Home hero shows the icon of the workout it points at; the Today widget shows each workout's icon
  await go(page, '/');
  await page.waitForTimeout(1500);
  console.log('DEBUG', await page.getByTestId('home-gameday-hero').count(), await page.getByTestId('home-hero-card').count(), (await page.locator('main').innerText()).slice(0, 300).replace(/\n/g, ' | '));
  await expect(page.getByTestId('home-hero-card')).toContainText('Gym — legs & pull');
  // Schedule (timetable)
  await go(page, `/schedule/${iso(new Date())}`);
  await expect.poll(() => catsOf(page, 'activity-cat')).toEqual(['gym', 'shooting']);
  // Train → Today
  await go(page, '/train/today');
  await expect(page.getByTestId('today-timeline')).toContainText('Gym — legs & pull');
  await expect(page.getByTestId('today-timeline')).toContainText('Game-speed shooting');

  // survives reload
  await page.reload();
  await go(page, '/train/workouts');
  await expect(page.getByTestId('workout-item')).toHaveCount(24); // 4 created + 20 from the preloaded APEX plan
  // horizontal overflow check at 390 px on the builder
  await page.getByTestId('workout-item').filter({ hasText: 'Gym — legs & pull' }).getByTestId('workout-menu').click(); await page.getByTestId('edit-workout').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('gym lift: log sets (reps × kg, BW), Resume knows the lift, "Done with this drill → next", Stats + Share with APEX', async ({ page }) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !r.url().startsWith('http://127.0.0.1')) requests.push(r.url()); });
  await openApp(page, '/');
  await newWorkout(page, 'Leg day', 'gym', ['p-squat', 'p-pullups']);
  const drills = page.getByTestId('builder-node');
  await drills.first().getByTestId('node-toggle').click();
  await page.getByTestId('node-lift-weight').fill('60');
  await page.getByTestId('node-save').click();
  await waitSaved(page);
  await expect(drills.first()).toContainText('4 × 6 · 60 kg');
  await saveAndSchedule(page, 'Leg day');

  await go(page, '/');
  await expect(page.getByTestId('home-log-session-btn')).toContainText(/Start session/);
  await page.getByTestId('home-log-session-btn').click();
  await expect(page.getByTestId('lift-tracker')).toBeVisible();
  await expect(page.getByTestId('tracker-title')).toHaveText('Back Squat');
  const rows = page.getByTestId('lift-row');
  await expect(rows).toHaveCount(4); // target 4 sets
  await expect(rows.first().getByTestId('lift-weight')).toHaveValue('60');
  await expect(rows.first().getByTestId('lift-reps')).toHaveValue('6');
  await rows.nth(0).getByTestId('lift-check').click();
  await waitSaved(page);
  await expect(rows.nth(0)).toHaveAttribute('data-done', 'true');
  await rows.nth(1).getByTestId('lift-weight').fill('62.5');
  await rows.nth(1).getByTestId('lift-check').click();
  await waitSaved(page);
  await expect(rows.nth(2).getByTestId('lift-weight')).toHaveValue('62.5'); // pre-filled from the previous set
  await rows.nth(2).getByTestId('lift-check').click();
  await waitSaved(page);
  // reps required before ticking
  await rows.nth(3).getByTestId('lift-reps').fill('');
  await rows.nth(3).getByTestId('lift-check').click();
  await expect(page.getByTestId('tracker-error')).toContainText('Enter the reps');
  await rows.nth(3).getByTestId('lift-reps').fill('6');
  // add + remove a set
  await page.getByTestId('lift-add-set').click();
  await expect(rows).toHaveCount(5);
  await rows.nth(4).getByTestId('lift-remove').click();
  await expect(rows).toHaveCount(4);
  await expect(page.getByTestId('lift-sum-sets')).toHaveText('3/4');
  await expect(page.getByTestId('lift-sum-reps')).toHaveText('18');
  await expect(page.getByTestId('lift-sum-volume')).toHaveText('1,110 kg'); // 6×60 + 6×62.5 + 6×62.5
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await shot(page, '36-gym-lift-tracker');

  // Resume: navigate back to Home and verify Back Squat sets persisted, then finish into Pull-ups
  await go(page, '/');
  await expect(page.getByTestId('home-hero-card')).toContainText('Leg day');
  await page.getByTestId('home-log-session-btn').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Pull-ups');
  await expect(page.getByTestId('tracker-title')).toHaveText('Pull-ups');
  const pr = page.getByTestId('lift-row');
  await expect(pr).toHaveCount(3);
  await expect(pr.first().getByTestId('lift-weight')).toHaveValue(''); // bodyweight
  await expect(pr.first().getByTestId('lift-bw')).toHaveAttribute('aria-pressed', 'true');
  await expect(pr.first().getByTestId('lift-reps')).toHaveValue('6'); // "6-8" -> 6
  await pr.first().getByTestId('lift-reps').fill('8');
  await pr.first().getByTestId('lift-check').click();
  await waitSaved(page);
  await expect(page.getByTestId('lift-sum-volume')).toHaveText('0 kg');
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Back Squat');
  await expect(page.getByTestId('drill-done-next')).toContainText('finish');
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('home-hero-card')).toBeVisible();

  // Stats: shooting untouched (no shots = "—"), Gym lifts section with the sets
  await go(page, '/stats/summary');
  await page.getByTestId('period-day').click();
  await expect(page.getByTestId('stat-fg')).toContainText('—');
  await expect(page.getByTestId('gym-stats')).toBeVisible();
  await expect(page.getByTestId('gym-sets')).toHaveText('4');
  await expect(page.getByTestId('gym-volume')).toHaveText('1,110 kg');
  await expect(page.getByTestId('gym-row').filter({ hasText: 'Back Squat' })).toContainText('6×60, 6×62.5, 6×62.5 kg');
  await expect(page.getByTestId('gym-row').filter({ hasText: 'Pull-ups' })).toContainText('BW');

  // Share with APEX includes the lifts (text built on the phone; no network)
  await page.getByTestId('share-apex-stats').click();
  await page.getByTestId('share-today').click();
  const preview = page.getByTestId('share-preview');
  await expect(preview).toContainText('GYM LIFTS');
  await expect(preview).toContainText('4 sets · 26 reps · volume 1,110 kg · 2 exercises · 1 session');
  await expect(preview).toContainText('- Back Squat: 3 sets — 6×60, 6×62.5, 6×62.5 kg (top 62.5 kg)');
  await expect(preview).toContainText('- Pull-ups: 1 set — 8 reps (BW)');
  await expect(preview).toContainText('No practice shots logged.');
  await expect(preview).toContainText('Leg day [Gym lifts]');
  expect(requests).toEqual([]);

  // Schedule shows the lift result on the drill
  await page.keyboard.press('Escape');
  await go(page, `/schedule/${iso(new Date())}`);
  await page.getByTestId('activity-open').click();
  await expect(page.getByTestId('inst-drill').filter({ hasText: 'Back Squat' }).getByTestId('inst-lift-res')).toContainText('3 sets');
});
