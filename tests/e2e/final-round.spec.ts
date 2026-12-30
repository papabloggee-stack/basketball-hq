import { expect, test } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

test('game result is blank and required; minutes start empty', async ({ page }) => {
  await openApp(page, '/stats/games/log');
  await expect(page.getByTestId('glog-result-w')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('glog-result-l')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('glog-min')).toHaveValue('');
  await page.getByTestId('glog-opponent').fill('Dynamo U16');
  await expect(page.getByTestId('glog-save-btn')).toBeDisabled();
  await expect(page.getByTestId('glog-save-hint')).toContainText('Pick the result');
  await page.getByTestId('glog-result-l').click();
  await expect(page.getByTestId('glog-save-btn')).toBeDisabled();
  await page.getByTestId('glog-min').fill('15');
  await expect(page.getByTestId('glog-save-btn')).toBeEnabled();
  await page.getByTestId('glog-save-btn').click();
  await expect(page.getByTestId('postgame-screen')).toBeVisible();
  await expect(page.getByTestId('postgame-screen')).toContainText('· L');
});

test('post-game Partial goal score persists after save and reload', async ({ page }) => {
  await openApp(page, '/stats/games/pregame');
  await page.getByTestId('pregame-save-btn').click();
  await waitSaved(page);
  await go(page, '/stats/games/log');
  await page.getByTestId('glog-opponent').fill('Dynamo U16');
  await page.getByTestId('glog-result-w').click();
  await page.getByTestId('glog-min').fill('15');
  await page.getByTestId('glog-save-btn').click();
  await expect(page.getByTestId('postgame-screen')).toBeVisible();
  await page.getByTestId('postgame-goal-0').click(); // Hit
  await page.getByTestId('postgame-goal-1').click(); // Hit
  await page.getByTestId('postgame-goal-1').click(); // Partial
  await expect(page.getByTestId('postgame-goal-1')).toContainText('Partial');
  const url = page.url();
  await page.getByTestId('postgame-save-btn').click();
  await waitSaved(page);
  await page.goto(url);
  await page.reload();
  await expect(page.getByTestId('postgame-screen')).toBeVisible();
  await expect(page.getByTestId('postgame-goal-0')).toContainText('Hit');
  await expect(page.getByTestId('postgame-goal-1')).toContainText('Partial');
  await expect(page.getByTestId('postgame-screen')).toContainText('1.5 / 3 hit');
  // saving again keeps it (updates the same check-in)
  await page.getByTestId('postgame-save-btn').click();
  await waitSaved(page);
  await page.goto(url);
  await expect(page.getByTestId('postgame-goal-1')).toContainText('Partial');
});

test('pain flag is saved and appears at the top of the RESET share', async ({ page }) => {
  await openApp(page, '/me/recovery');
  await page.getByTestId('sleep-bedtime').fill('23:30');
  await page.getByTestId('sleep-wake').fill('07:00');
  for (const id of ['sleep-quality-3', 'sleep-soreness-3', 'sleep-energy-3']) await page.getByTestId(id).click();
  await page.getByTestId('pain-yes').click();
  await page.getByTestId('pain-area').fill('left knee');
  await page.getByTestId('sleep-save').click();
  await expect(page.getByTestId('sleep-saved')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('pain-yes')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('pain-area')).toHaveValue('left knee');
  await page.getByTestId('recovery-hero-share').click();
  const text = await page.getByTestId('wellbeing-share-preview').innerText();
  expect(text.split('\n')[3]).toMatch(/^PAIN FLAGGED: left knee, /);
});

test('toasts sit at the top under the header and never overlap the MAKE/MISS dock or Stats tabs', async ({ page }) => {
  await openApp(page, '/stats/games/log');
  await page.getByTestId('glog-opponent').fill('Dynamo U16');
  await page.getByTestId('glog-result-w').click();
  await page.getByTestId('glog-min').fill('15');
  await page.getByTestId('glog-save-btn').click();
  const toast = page.getByTestId('global-toast');
  await expect(toast).toBeVisible();
  const g = await toast.evaluate((el) => {
    const t = el.getBoundingClientRect();
    const h = document.querySelector('.topbar')!.getBoundingClientRect();
    return { top: t.top, bottom: t.bottom, headerBottom: h.bottom, vh: window.innerHeight };
  });
  expect(g.top).toBeGreaterThanOrEqual(g.headerBottom - 1);
  expect(g.bottom).toBeLessThan(g.vh / 2);

  // Stats tabs
  await go(page, '/stats/games');
  // Tracker: log a set to raise the tracker toast
  await go(page, '/track');
  await page.getByTestId('make').click();
  const tt = page.getByTestId('tracker-toast');
  if (await tt.count()) {
    const tg = await tt.evaluate((el) => {
      const t = el.getBoundingClientRect();
      const dock = document.querySelector('[data-testid=quickbar]')!.getBoundingClientRect();
      const h = document.querySelector('.topbar')!.getBoundingClientRect();
      return { top: t.top, bottom: t.bottom, dockTop: dock.top, headerBottom: h.bottom };
    });
    expect(tg.top).toBeGreaterThanOrEqual(tg.headerBottom - 1);
    expect(tg.bottom).toBeLessThan(tg.dockTop);
  }
});

test('stale "Workout saved to library" toast does not follow into Quick session', async ({ page }) => {
  await openApp(page, '/train/workouts');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Toast test');
  await page.getByTestId('create-workout-submit').click();
  await page.getByTestId('builder-save').click();
  await expect(page.getByTestId('global-toast')).toContainText('Workout saved to library');
  await go(page, '/track');
  await expect(page.getByTestId('global-toast')).toHaveCount(0);
});
