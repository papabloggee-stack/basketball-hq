import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

test.use({ viewport: { width: 390, height: 844 } });

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const SHOTS = process.env.BHQ_SHOTS_DIR; // when set, screenshots are saved there (used for the before/after pictures)
const snap = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/** Raman's real workout: "Shooting Workout" with "3 point shots" (3PT, 20/spot) and "Free throws" (10/spot), scheduled today. */
async function ramansWorkout(page: Page) {
  await openApp(page, '/train/workouts');
  await page.getByTestId('add-workout').click();
  await page.getByTestId('builder-name').fill('Shooting Workout');
  for (const [name, cat, size] of [['3 point shots', 'three', '20'], ['Free throws', 'ft', '10']] as const) {
    await page.getByTestId('builder-add-drill').click();
    await page.getByTestId('picker-blank').click();
    await page.getByTestId('node-name').fill(name);
    await page.getByTestId('node-category').selectOption(cat);
    await page.getByTestId('node-setsize').getByRole('button', { name: size }).click();
    await page.getByTestId('node-save').click();
    await waitSaved(page);
  }
  await page.getByTestId('builder-save').click();
  await page.getByTestId('workout-menu').click(); await page.getByTestId('schedule-workout').click();
  await page.getByTestId('sched-date').fill(iso(new Date()));
  await page.getByTestId('sched-save').click();
  await waitSaved(page);
}

/** His 3PT numbers, typed into the "Edit by location" table exactly like he did (total 51/108). */
async function logThreePointTable(page: Page) {
  await go(page, '/');
  await page.getByTestId('hero-resume').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('3 point shots');
  for (const [loc, m, a] of [['left-corner', '12', '20'], ['left-wing', '10', '20'], ['top', '9', '20'], ['right-wing', '11', '20'], ['right-corner', '9', '28']] as const) {
    await page.getByTestId(`pill-made-sys-loc-3-${loc}`).fill(m);
    await page.getByTestId(`pill-att-sys-loc-3-${loc}`).fill(a);
    await page.getByTestId(`pill-att-sys-loc-3-${loc}`).blur();
    await waitSaved(page);
  }
  await expect(page.getByTestId('sum-att')).toHaveText('108');
  await expect(page.getByTestId('sum-made')).toHaveText('51');
}

test("Resume opens the drill he is on: 3PT logged 51/108 (not ticked), Free throws untouched -> Resume = Free throws; Home text agrees", async ({ page }) => {
  await ramansWorkout(page);
  await logThreePointTable(page);
  await go(page, '/');
  const hero = page.getByTestId('w-hero');
  await expect(hero).toContainText('0 of 2 drills');
  await page.evaluate(() => window.scrollTo(0, 0));
  await snap(page, '31-resume-fixed');
  await expect(hero).toContainText('drill 2 of 2');
  await expect(hero).toContainText('Next: Free throws');
  // nothing ticked, exactly like his screenshot (0 of 2 drills)
  await page.getByTestId('hero-resume').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Free throws');
  // the shortcut back to the half-done drill
  await go(page, '/');
  await page.getByTestId('hero-back').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('3 point shots');
  await expect(page.getByTestId('sum-att')).toHaveText('108'); // numbers still there
  // survives a reload
  await page.reload();
  await go(page, '/');
  await expect(page.getByTestId('w-hero')).toContainText('Next: Free throws');
});

test('"Done with this drill -> next" ticks the drill and opens the next one; the checkbox still untick it; last drill returns Home', async ({ page }) => {
  await ramansWorkout(page);
  await logThreePointTable(page);
  const done = page.getByTestId('drill-done-next');
  await expect(done).toContainText('Free throws');
  expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await snap(page, '31b-done-next-button');
  await done.click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Free throws');
  await waitSaved(page);
  // Home now: 1 of 2 drills, still on Free throws
  await go(page, '/');
  await expect(page.getByTestId('w-hero')).toContainText('1 of 2 drills');
  await expect(page.getByTestId('w-hero')).toContainText('Next: Free throws');
  // the tracker for the ticked drill offers Untick (existing checkbox behaviour kept)
  await go(page, '/schedule');
  await page.getByTestId('activity-open').click();
  const three = page.getByTestId('inst-drill').filter({ hasText: '3 point shots' });
  await expect(three.getByTestId('inst-check')).toHaveAttribute('aria-checked', 'true');
  await three.getByTestId('inst-check').click();
  await waitSaved(page);
  await expect(three.getByTestId('inst-check')).toHaveAttribute('aria-checked', 'false');
  await three.getByTestId('inst-check').click(); // tick again so the last drill below finishes the workout
  await waitSaved(page);
  // finishing the last drill goes Home with nothing left to resume
  await go(page, '/');
  await page.getByTestId('hero-resume').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Free throws');
  await expect(page.getByTestId('drill-done-next')).not.toContainText('→');
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('w-hero')).toContainText("Today's workout is done");
});

test('logging shots does not tick a drill by itself; "Untick" appears only after it was ticked', async ({ page }) => {
  await ramansWorkout(page);
  await go(page, '/');
  await page.getByTestId('hero-resume').click();
  await page.getByTestId('make').click();
  await page.getByTestId('miss').click();
  await waitSaved(page);
  await expect(page.getByTestId('drill-untick')).toHaveCount(0);
  await go(page, '/');
  await expect(page.getByTestId('w-hero')).toContainText('0 of 2 drills');
  await page.getByTestId('hero-resume').click(); // 2 shots logged on drill 1, drill 2 untouched -> Free throws
  await expect(page.getByTestId('tracker-title')).toHaveText('Free throws');
});

test('Stats > By spot: every spot once, never "Unknown", even when the spot names load late (slow phone); totals not doubled', async ({ page }) => {
  // Delay only the answer to "list all spot names", so the shots arrive first (what a slow phone does).
  await page.addInitScript(() => {
    const orig = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...a: []) {
      const req = orig.apply(this, a);
      if (this.name !== 'shotLocations' || !(window as unknown as { __slowNames?: boolean }).__slowNames) return req;
      let handler: ((e: Event) => void) | null = null;
      Object.defineProperty(req, 'onsuccess', { configurable: true, get: () => handler, set: (fn) => { handler = fn; req.addEventListener('success', (e) => { setTimeout(() => handler?.call(req, e), 400); }); } });
      return req;
    };
  });
  await openApp(page, '/log');
  const spots: [string, string, string, string][] = [
    ['Paint right side', 'finishing', '94', '100'], ['Paint left side', 'finishing', '88', '100'], ['Paint middle', 'finishing', '92', '100'],
    ['Right corner 3', 'three', '39', '78'], ['Right wing 3', 'three', '43', '70'], ['Left corner 3', 'three', '46', '70'], ['Left wing 3', 'three', '28', '70'], ['Top of the key 3', 'three', '27', '70'],
  ];
  for (const [loc, cat, m, a] of spots) {
    await go(page, '/log');
    await page.getByTestId(`cat-${cat}`).click();
    await page.getByTestId('log-location').selectOption({ label: loc });
    await page.getByTestId('log-makes').fill(m);
    await page.getByTestId('log-attempts').fill(a);
    await page.getByTestId('log-save').click();
    await waitSaved(page);
  }
  await page.evaluate(() => { (window as unknown as { __slowNames: boolean }).__slowNames = true; });
  await go(page, '/stats/summary');
  await page.getByTestId('period-week').click();
  await expect(page.getByTestId('by-location')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('by-location')).toContainText('Top of the key 3');
  await page.waitForTimeout(800); // give a stale/ghost row time to show up if the bug were still there
  const rows = page.getByTestId('by-location').locator('tbody tr');
  await page.getByTestId('by-location').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 200));
  await snap(page, '32-stats-by-spot-fixed');
  await expect(rows).toHaveCount(8);
  await expect(page.getByTestId('by-location')).not.toContainText('Unknown');
  await expect(page.getByTestId('by-location')).toContainText('94/100');
  await expect(page.getByTestId('stat-three')).toContainText('183/358');
  await expect(page.getByTestId('stat-finishing')).toContainText('274/300');
  await expect(page.getByTestId('stat-volume')).toContainText('658');
});
