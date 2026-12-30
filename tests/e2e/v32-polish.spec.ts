import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

/** Tap the scrim above a bottom sheet (outside tap). */
async function tapScrim(page: Page, scrimTestId: string) {
  const scrim = page.getByTestId(scrimTestId);
  await scrim.click({ position: { x: 10, y: 10 } });
}

test('unsaved typed input: sheets prompt on outside tap / X / back and restore kept drafts', async ({ page }) => {
  // L10 New drill
  await openApp(page, '/train/drills');
  await page.getByTestId('drill-new-btn').click();
  await page.getByTestId('drill-create-name').fill('Draft drill name');
  await tapScrim(page, 'drill-create-sheet-scrim');
  await expect(page.getByTestId('unsaved-sheet-prompt')).toBeVisible();
  await page.getByTestId('unsaved-keep-draft').click();
  await expect(page.getByTestId('drill-create-sheet')).toHaveCount(0);
  await page.getByTestId('drill-new-btn').click();
  await expect(page.getByTestId('drill-create-name')).toHaveValue('Draft drill name');
  await expect(page.getByText('Draft restored')).toBeVisible();
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('unsaved-sheet-prompt')).toBeVisible();
  await page.getByTestId('unsaved-discard').click();

  // L11 Add activity (Android back)
  await go(page, '/train/schedule');
  await page.getByTestId('day-add').click();
  await page.getByTestId('add-activity-title').fill('Mobility draft');
  await page.goBack();
  await expect(page.getByTestId('unsaved-sheet-prompt')).toBeVisible();
  await page.getByTestId('unsaved-keep-editing').click();
  await expect(page.getByTestId('add-activity-title')).toHaveValue('Mobility draft');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('unsaved-keep-draft').click();
  await page.getByTestId('day-add').click();
  await expect(page.getByTestId('add-activity-title')).toHaveValue('Mobility draft');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('unsaved-discard').click();

  // L13 Log game
  await go(page, '/stats/games/log');
  await page.getByTestId('glog-opponent').fill('Dynamo draft');
  // Result (W/L) and minutes are required now, so Save stays disabled until both are set.
  await expect(page.getByTestId('glog-save-btn')).toBeDisabled();
  await page.getByTestId('glog-result-w').click();
  await page.getByTestId('glog-min').fill('16');
  await expect(page.getByTestId('glog-save-btn')).toBeEnabled();
  await page.getByTestId('back').click();
  // L13: Back with typed input asks Keep draft / Keep editing / Discard changes.
  await expect(page.getByTestId('unsaved-sheet-prompt')).toBeVisible();
  await page.getByTestId('unsaved-keep-draft').click();
  await go(page, '/stats/games/log');
  await expect(page.getByTestId('glog-opponent')).toHaveValue('Dynamo draft');
  await expect(page.getByText('Draft restored')).toBeVisible();

  // L13 empty opponent: Save disabled with a reason
  await page.getByTestId('glog-opponent').fill('');
  await expect(page.getByTestId('glog-save-btn')).toBeDisabled();
  await expect(page.getByTestId('glog-save-hint')).toContainText('Enter the opponent');

  // L19 Scouting edit
  await go(page, '/me/scouting');
  await page.getByTestId('scouting-edit-btn').click();
  const nameInput = page.getByTestId('scouting-edit-sheet').getByLabel('Full name');
  await nameInput.fill('Raman Draft');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('unsaved-sheet-prompt')).toBeVisible();
  await page.getByTestId('unsaved-keep-draft').click();
  await page.getByTestId('scouting-edit-btn').click();
  await expect(page.getByTestId('scouting-edit-sheet').getByLabel('Full name')).toHaveValue('Raman Draft');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('unsaved-discard').click();

  // L18 Recovery routine Cancel asks
  await go(page, '/me/recovery');
  await page.getByTestId('routine-edit').click();
  await page.getByTestId('routine-list').fill('Foam roll\nStretch hips');
  await page.getByTestId('routine-edit').click();
  await expect(page.getByTestId('routine-cancel-prompt')).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByTestId('routine-list')).toHaveValue('Foam roll\nStretch hips');
});

test('L15/L16: meal delete and water clear are undoable', async ({ page }) => {
  await openApp(page, '/me/fuel');
  await page.getByTestId('meal-foods').fill('Oats and banana');
  await page.getByTestId('meal-save').click();
  await waitSaved(page);
  await expect(page.getByTestId('meal-row')).toHaveCount(1);
  await page.getByTestId('meal-delete').click();
  await expect(page.getByTestId('meal-row')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('meal-row')).toHaveCount(1);
  await expect(page.getByTestId('meal-row')).toContainText('Oats and banana');

  await page.getByTestId('water-plus').click();
  await page.getByTestId('water-plus').click();
  await waitSaved(page);
  const before = (await page.getByTestId('water-amount').textContent())!.split(' (')[0];
  expect(before).not.toMatch(/^0\b/);
  await page.getByTestId('water-unit-ml').click();
  await page.getByTestId('water-clear').click();
  await expect(page.getByTestId('water-clear-toast')).toBeVisible();
  await page.getByTestId('water-clear-toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('water-amount')).toContainText(before ?? '');
});

test('small-sample grey % on tracker summary, spot list and Stats; builder chip says Draft saved', async ({ page }) => {
  await openApp(page, '/track');
  await page.getByTestId('trk-cat-three').click();
  await page.getByTestId('spot-sys-loc-3-left-corner').click();
  await page.getByTestId('enter-set').click();
  await page.getByTestId('grid-7').click();
  await waitSaved(page);
  const sum = page.getByTestId('sum-pct');
  await expect(sum).toHaveAttribute('data-state', 'small');
  await expect(page.getByTestId('sum-pct-small')).toHaveText('small sample');
  const color = await sum.evaluate((el) => getComputedStyle(el).color);
  expect(color).not.toBe('rgb(134, 239, 172)');
  expect(color).not.toBe('rgb(34, 197, 94)');
  await expect(page.locator('[data-testid="spot-list-row-sys-loc-3-left-corner"] .sum-pct-small')).toHaveCount(1);

  // dock reserves space: scroll content ends above the dock
  const geom = await page.evaluate(() => {
    const sc = document.querySelector('[data-testid=tracker-scroll]')!.getBoundingClientRect();
    const dock = document.querySelector('[data-testid=quickbar]')!.getBoundingClientRect();
    const toast = document.querySelector('[data-testid=tracker-toast]')?.getBoundingClientRect();
    return { scBottom: sc.bottom, dockTop: dock.top, toastTop: toast?.top ?? -1, toastBottom: toast?.bottom ?? -1, headerBottom: document.querySelector('.topbar')!.getBoundingClientRect().bottom };
  });
  expect(geom.scBottom).toBeLessThanOrEqual(geom.dockTop + 1);
  expect(geom.toastTop).toBeGreaterThanOrEqual(geom.headerBottom - 1);
  expect(geom.toastBottom).toBeLessThan(geom.dockTop);
  await expect(page.getByTestId('qb-location')).toContainText('NOW:');

  await go(page, '/stats/shooting');
  await expect(page.getByTestId('court-pct')).toHaveAttribute('data-state', 'small');

  // L7 builder chip
  await go(page, '/train/workouts');
  await page.getByTestId('new-workout-btn').click();
  await page.getByTestId('new-workout-name').fill('Chip check');
  await page.getByTestId('create-workout-submit').click();
  await page.getByTestId('builder-add-drill').click();
  await page.getByTestId('node-name').fill('Form shooting');
  await page.getByTestId('node-save').click();
  await expect(page.getByTestId('builder-draft-chip')).toHaveText('Draft saved');
});

test('auto-advance highlights the new spot; Next spot is guarded for 800ms then moves one spot', async ({ page }) => {
  await openApp(page, '/track');
  await page.getByTestId('trk-cat-three').click();
  await page.getByTestId('spot-sys-loc-3-left-corner').click();
  await page.getByTestId('enter-set').click();
  await page.getByTestId('grid-7').click();
  await waitSaved(page);
  await expect(page.getByTestId('spot-sys-loc-3-left-wing')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('spot-flash')).toHaveCount(1);
  await expect(page.getByTestId('next-spot')).toHaveAttribute('data-guarded', 'true');
  await expect(page.getByTestId('next-spot')).toContainText('Moved to Left wing 3');
  await page.getByTestId('next-spot').click();
  await expect(page.getByTestId('spot-sys-loc-3-left-wing')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('spot-flash')).toHaveCount(0, { timeout: 2000 });
  await expect(page.getByTestId('next-spot')).toHaveAttribute('data-guarded', 'false', { timeout: 2000 });
  await page.getByTestId('next-spot').click();
  await expect(page.getByTestId('spot-sys-loc-3-left-wing')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('qb-location')).toContainText('NOW:');
});

test('Stats Finish shows Open vs Contested hero first', async ({ page }) => {
  await openApp(page, '/track');
  await page.getByTestId('trk-cat-finishing').click();
  await page.getByTestId('make').click();
  await waitSaved(page);
  await go(page, '/stats/shooting');
  await page.getByRole('radio', { name: 'Finish' }).click();
  const hero = page.getByTestId('fin-hero-split');
  await expect(hero).toBeVisible();
  await expect(hero.getByTestId('fin-split-open')).toBeVisible();
  const order = await page.evaluate(() => {
    const ids = ['fin-hero-split', 'fin-by-hand', 'fin-by-takeoff'];
    return ids.map((id) => document.querySelector('[data-testid=' + id + ']')?.getBoundingClientRect().top ?? -1);
  });
  expect(order[0]).toBeLessThan(order[1]!);
  expect(order[1]).toBeLessThan(order[2]!);
  await expect(page.getByTestId('paint-heading')).toHaveCount(0);
});

for (const width of [360, 412]) {
  test('no horizontal overflow and edge controls visible at ' + width + 'px (builder editor, Train timeline, finishing labels)', async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 800 : 915 });
    await openApp(page, '/train/workouts');
    await page.getByTestId('new-workout-btn').click();
    await page.getByTestId('new-workout-name').fill('Overflow check workout with a very long name');
    await page.getByTestId('create-workout-submit').click();
    await page.getByTestId('builder-add-drill').click();
    await page.getByTestId('node-name').fill('Long drill name for overflow checking');
    await page.getByTestId('node-save').click();
    await page.locator('[data-testid="builder-node"]').first().getByTestId('node-toggle').click();
    const ed = (await page.locator('[data-testid="builder-node"].open [data-testid="drill-editor"]').boundingBox())!;
    expect(ed.x).toBeGreaterThanOrEqual(0);
    expect(ed.x + ed.width).toBeLessThanOrEqual(width);
    const save = (await page.getByTestId('node-save').boundingBox())!;
    expect(save.x + save.width).toBeLessThanOrEqual(width);
    await page.getByTestId('node-cancel').click();
    await page.getByTestId('builder-save').click();
    await waitSaved(page);

    const check = async (route: string) => {
      await go(page, route);
      const m = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        vv: window.visualViewport?.width ?? window.innerWidth,
        past: [...document.querySelectorAll('button, input, select, .card')].filter((el) => {
          const r = el.getBoundingClientRect();
          if (!(r.width > 0 && r.right > window.innerWidth + 0.5) || el.closest('.cat-filter, .table-card')) return false;
          // chips inside a horizontally scrollable strip are reachable by swiping the strip
          for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.scrollWidth > p.clientWidth) return false; }
          return true;
        }).length,
      }));
      expect(m.sw, route + ' scrollWidth').toBeLessThanOrEqual(m.iw);
      expect(m.iw, route + ' innerWidth vs visualViewport').toBe(Math.round(m.vv));
      expect(m.past, route + ' elements past right edge').toBe(0);
    };
    for (const r of ['/home', '/train/today', '/train/schedule', '/train/workouts', '/train/drills', '/track', '/stats/shooting', '/stats/games', '/me', '/me/recovery', '/me/fuel', '/me/scouting']) await check(r);

    await go(page, '/track');
    await page.getByTestId('trk-cat-finishing').click();
    await expect(page.getByTestId('paint-heading')).toHaveText('PAINT');
    const labels = await page.evaluate(() => [...document.querySelectorAll('.court text.spot-name')].map((t) => {
      const r = t.getBoundingClientRect();
      return { text: t.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }));
    expect(labels.map((l) => l.text).sort()).toEqual(['Left', 'Middle', 'Right']);
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i]!; const b = labels[j]!;
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, 'finishing labels overlap').toBe(true);
    }
  });
}
