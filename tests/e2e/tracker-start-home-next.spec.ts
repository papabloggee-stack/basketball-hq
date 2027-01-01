import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

test.use({ timezoneId: 'Europe/Moscow', viewport: { width: 412, height: 915 } });

const P = 'apex-2027-01-02:';
const when = (time: string, day = '02') => new Date('2027-01-' + day + 'T' + time + ':00+03:00');
const entry = (tpl: string, i: number, day = '02') => P + 'wo:' + day + ':' + tpl + ':e' + String(i).padStart(2, '0');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rows(page: Page, table: string): Promise<any[]> {
  return page.evaluate((name) => new Promise<unknown[]>((resolve, reject) => {
    const r = indexedDB.open('basketball-hq');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const db = r.result;
      const q = db.transaction(name).objectStore(name).getAll();
      q.onsuccess = () => { db.close(); resolve(q.result); };
      q.onerror = () => { db.close(); reject(q.error); };
    };
  }), table);
}
async function start(page: Page, tpl: string, day = '02') {
  const a = (await rows(page, 'activities')).find((x) => x.workoutId === P + 'wo:' + day + ':' + tpl);
  expect(a).toBeTruthy();
  await go(page, '/train/today');
  await page.getByTestId('today-start-' + a.id).click();
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: when('10:00') });
  await page.clock.setFixedTime(when('10:00'));
});

test('Start opens the shooting session at its warm-up; check-offs persist and shots still log', async ({ page }) => {
  await openApp(page, '/train/today');
  const before = await rows(page, 'drillEntries');
  await start(page, 't01');
  await expect(page.getByTestId('checkoff-tracker')).toBeVisible();
  await expect(page.getByTestId('tracker-title')).toHaveText('Warm-up');
  await expect(page.getByTestId('checkoff-tracker')).toContainText('Sat 2 AM: Harper Swerve + Euro');
  expect(await rows(page, 'drillEntries')).toEqual(before);

  const warm = page.getByRole('checkbox', { name: 'Mark Warm-up done' });
  await warm.click();
  await expect(warm).toBeChecked();
  await warm.click();
  await expect(warm).not.toBeChecked();
  await waitSaved(page);
  if (process.env.BHQ_FIX_SHOTS) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.screenshot({ path: '/workspace/raman-org/basketball-hq/app-screens/51-fix-start-tracker.png' });
  }

  await warm.click();
  await expect(warm).toBeChecked();
  await waitSaved(page);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Mark Warm-up done' })).toBeChecked();
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Mikan + Reverse Mikan');
  await expect(page.getByTestId('checkoff-tracker')).toHaveCount(0);

  await page.getByTestId('make').click();
  await page.getByTestId('miss').click();
  await expect(page.getByTestId('sum-att')).toHaveText('2');
  await expect(page.getByTestId('sum-made')).toHaveText('1');
  await waitSaved(page);
  const shots = (await rows(page, 'shotEntries')).filter((s) => !s.deletedAt);
  expect(shots.length).toBeGreaterThan(0);
  expect(shots.every((s) => s.drillEntryId === entry('t01', 1))).toBe(true);

  // Cooldown is also a checklist step in the same session.
  await go(page, '/track/' + entry('t01', 6));
  await expect(page.getByTestId('tracker-title')).toHaveText('Cooldown');
  await page.getByRole('checkbox', { name: 'Mark Cooldown done' }).click();
  await expect(page.getByRole('checkbox', { name: 'Mark Cooldown done' })).toBeChecked();
  await waitSaved(page);
  expect((await rows(page, 'shotEntries')).filter((s) => !s.deletedAt)).toEqual(shots);

  await start(page, 't01');
  await expect(page.getByTestId('tracker-title')).toHaveText('Mikan + Reverse Mikan');
});

test('Start opens the gym session; warm-up leads to lift logging and the finished session can be reviewed', async ({ page }) => {
  await openApp(page, '/train/today');
  await start(page, 't02');
  await expect(page.getByTestId('checkoff-tracker')).toContainText('GYM A');
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('lift-tracker')).toBeVisible();
  await expect(page.getByTestId('tracker-title')).toHaveText('Goblet Squat');
  await page.getByTestId('lift-reps').first().fill('8');
  await page.getByTestId('lift-reps').first().blur();
  await page.getByTestId('lift-check').first().click();
  await expect(page.getByTestId('lift-check').first()).toBeChecked();
  await waitSaved(page);
  await expect.poll(async () => (await rows(page, 'liftSets')).filter((s) => s.done).length).toBe(1);

  for (let i = 1; i <= 7; i++) {
    await expect(page.getByTestId('lift-tracker')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(entry('t02', i) + '$'));
    await page.getByTestId('drill-done-next').click();
  }
  await expect(page.getByTestId('tracker-title')).toHaveText('Cooldown');
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('today-timeline')).toBeVisible();

  await start(page, 't02');
  await expect(page.getByTestId('checkoff-tracker')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Mark Warm-up done' })).toBeChecked();
  expect((await rows(page, 'liftSets')).filter((s) => s.done)).toHaveLength(1);
});

test('an all check-off session stays in the tracker and saves skill stats; skipping writes nothing', async ({ page }) => {
  await page.clock.setFixedTime(when('10:00', '03'));
  await openApp(page, '/train/today');
  await start(page, 't04', '03');
  await expect(page.getByTestId('tracker-title')).toHaveText('Warm-up');
  await page.getByTestId('checkoff-skip').click();
  await expect(page.getByTestId('tracker-title')).toHaveText('Stationary Handle Series');
  const warm = (await rows(page, 'drillEntries')).find((e) => e.id === entry('t04', 0, '03'));
  expect(warm.completed).toBe(false);
  await page.getByTestId('stat-reps').fill('3');
  await page.getByTestId('stat-reps').blur();
  await waitSaved(page);
  await page.getByTestId('drill-done-next').click();
  await expect(page.getByTestId('tracker-title')).toContainText('Castle Pace Change');
  const saved = (await rows(page, 'drillEntries')).find((e) => e.id === entry('t04', 1, '03'));
  expect(saved.statValues.reps).toBe(3);
  expect(saved.completed).toBe(true);
  await start(page, 't04', '03');
  await expect(page.getByTestId('tracker-title')).toContainText('Castle Pace Change');
});

test('Home shows the next upcoming item, updates as time passes and says when nothing else is today', async ({ page }) => {
  await page.clock.setFixedTime(when('07:30'));
  await openApp(page, '/home');
  const hero = page.getByTestId('home-hero-card');
  await expect(hero).toContainText('Later today: Wake up · 08:00');

  await page.clock.setFixedTime(when('10:00'));
  await page.reload();
  await expect(hero).toContainText('Later today: Meal · Snack on arrival · 10:10');
  await expect(hero).not.toContainText('Wake up');
  if (process.env.BHQ_FIX_SHOTS) {
    await hero.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/workspace/raman-org/basketball-hq/app-screens/51-fix-home-next.png' });
  }

  // Time passes while Home stays open.
  await page.clock.setFixedTime(when('22:40'));
  await page.clock.runFor(61_000);
  await expect(hero).toContainText('Later today: Lights out · 23:00');

  await page.clock.setFixedTime(when('23:30'));
  await page.clock.runFor(61_000);
  await expect(hero).toContainText('Nothing else today');
  await expect(hero).not.toContainText('Later today:');
});
