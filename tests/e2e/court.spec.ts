import { expect, test } from '@playwright/test';
import { addSetAndWait, openApp, waitSaved, go } from './helpers';

test.describe('Half-court shot chart (built after Gate A)', () => {
  test('spots show % and makes/attempts, no-data is distinct, orientation correct, table edits save', async ({ page }, info) => {
    await openApp(page, '/court');
    // v3 single designed empty state when 0 shots logged
    await expect(page.getByTestId('stats-shooting-empty')).toBeVisible();
    // Log one spot so the half-court renders while right corner remains no-data
    await addSetAndWait(page, { cat: 'three', loc: 'Top of key 3', makes: '3', attempts: '5' });
    await go(page, '/court');
    const rc = page.getByTestId('spot-sys-loc-3-right-corner');
    const lc = page.getByTestId('spot-sys-loc-3-left-corner');
    await expect(rc).toHaveAttribute('data-band', 'none');
    await expect(rc).toContainText('—');
    await expect(page.getByTestId('court-orientation')).toContainText('hoop at top');

    // shooter's view: right corner on screen-right
    const [rb, lb, svg] = await Promise.all([rc.boundingBox(), lc.boundingBox(), page.getByTestId('court-svg').boundingBox()]);
    expect(rb!.x).toBeGreaterThan(svg!.x + svg!.width / 2);
    expect(lb!.x + lb!.width).toBeLessThan(svg!.x + svg!.width / 2);

    // edit via table: right corner 4/10
    await page.getByTestId('made-sys-loc-3-right-corner').fill('4');
    await page.getByTestId('att-sys-loc-3-right-corner').fill('10');
    await page.getByTestId('att-sys-loc-3-right-corner').blur();
    await waitSaved(page);
    await expect(rc).toContainText('40%');
    await expect(rc).toContainText('4/10');
    await expect(rc).toHaveAttribute('data-band', 'mid'); // 3PT workout bands (APEX): <35 low, 35–49 mid, ≥50 high
    await expect(rc).toHaveAttribute('data-state', 'small'); // 10 < 20 attempts: grey hatch, no colour rating (PIXEL v1.1)

    // a 0/5 spot is a real 0% (low), not the same as no data
    await page.getByTestId('made-sys-loc-3-left-wing').fill('0');
    await page.getByTestId('att-sys-loc-3-left-wing').fill('5');
    await page.getByTestId('att-sys-loc-3-left-wing').blur();
    await waitSaved(page);
    await expect(page.getByTestId('spot-sys-loc-3-left-wing')).toHaveAttribute('data-band', 'low');
    await expect(page.getByTestId('spot-sys-loc-3-left-wing')).toContainText('0%');
    await expect(lc).toHaveAttribute('data-band', 'none');

    // header totals = total makes / total attempts
    await expect(page.getByTestId('court-made')).toHaveText('4');
    await expect(page.getByTestId('court-attempts')).toHaveText('15');
    await expect(page.getByTestId('court-pct')).toHaveText('26.7%');

    // invalid edit rejected
    await page.getByTestId('made-sys-loc-3-top').fill('5');
    await page.getByTestId('att-sys-loc-3-top').fill('3');
    await page.getByTestId('att-sys-loc-3-top').blur();
    await expect(page.getByTestId('err-sys-loc-3-top')).toContainText("Makes can't be more than attempts.");
    await expect(page.getByTestId('spot-sys-loc-3-top')).toHaveAttribute('data-band', 'none');

    await page.screenshot({ path: info.outputPath('court.png'), fullPage: true });
    await page.reload();
    await expect(rc).toContainText('4/10');
    await expect(page.getByTestId('court-attempts')).toHaveText('15');
  });

  test('sets logged in Log appear on the chart; same-spot sets merge into one keyed entry', async ({ page }) => {
    await openApp(page);
    await addSetAndWait(page, { cat: 'mid', loc: 'Left elbow', makes: '3', attempts: '10' });
    await addSetAndWait(page, { cat: 'mid', loc: 'Left elbow', makes: '6', attempts: '10' }, 0);
    await expect(page.getByTestId('entry')).toContainText('45.0%'); // 9/20 merged
    await go(page, '/court');
    await page.getByTestId('court-view-mid').click();
    await expect(page.getByTestId('spot-sys-loc-mid-left-elbow')).toContainText('9/20');
    await expect(page.getByTestId('spot-sys-loc-mid-left-elbow')).toHaveAttribute('data-band', 'mid'); // 45%: mid band 40–54
    await expect(page.getByTestId('spot-sys-loc-mid-left-elbow')).toHaveAttribute('data-state', 'mid'); // 20 attempts = reliable
    await page.getByTestId('court-view-fg').click();
    await expect(page.getByTestId('court-pct')).toHaveText('45.0%');
  });
});

test('tracker header: Open/Contested toggle (one tap), "+ Set of N", header "+ Log" pill hidden on tracker and builder', async ({ page }) => {
  await openApp(page, '/');
  await expect(page.getByTestId('log-pill')).toBeVisible();
  await expect(page.getByTestId('fab-log')).toHaveCount(0);
  for (const t of ['schedule', 'train', 'stats', 'more']) { await page.getByTestId(`tab-${t}`).click(); await expect(page.getByTestId('log-pill')).toBeVisible(); }
  await go(page, '/track');
  await expect(page.getByTestId('log-pill')).toHaveCount(0);
  await expect(page.getByTestId('trk-open')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('enter-set')).toContainText(/\+ Set of \d+/);
  // 3 open makes, then ONE tap to Contested and 2 more shots: separate keyed entries
  await page.getByTestId('make').click(); await page.getByTestId('make').click(); await page.getByTestId('miss').click();
  await waitSaved(page);
  await page.getByTestId('trk-contested-on').click();
  await expect(page.getByTestId('trk-contested-on')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('miss').click(); await page.getByTestId('make').click();
  await waitSaved(page);
  await go(page, '/log');
  await expect(page.getByTestId('entries')).toContainText('contested');
  await expect(page.getByTestId('entries')).toContainText('66.7%');
  await expect(page.getByTestId('entries')).toContainText('50.0%');
  // builder hides the pill too
  await go(page, '/train/workouts');
  await page.getByTestId('add-workout').click();
  await expect(page.getByTestId('log-pill')).toHaveCount(0);
});
