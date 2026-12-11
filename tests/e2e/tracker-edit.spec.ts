import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { go, openApp } from './helpers';

const ROWS: [string, string, string][] = [
  ['sys-loc-3-left-corner', '3', '3'],
  ['sys-loc-3-left-wing', '3', '15'],
  ['sys-loc-3-top', '4', '12'],
  ['sys-loc-3-right-wing', '6', '19'],
  ['sys-loc-3-right-corner', '10', '11'],
];

/** Type like a phone keyboard: tap the field, clear it, then one digit at a time (no blur afterwards). */
async function typeInto(page: Page, testId: string, value: string) {
  const el = page.getByTestId(testId);
  await el.tap();
  await el.fill('');
  await el.pressSequentially(value, { delay: 40 });
}
async function typeAll(page: Page, rows = ROWS) {
  for (const [loc, m, a] of rows) {
    await typeInto(page, `pill-made-${loc}`, m);
    await typeInto(page, `pill-att-${loc}`, a);
  }
}
async function expectTotals(page: Page) {
  await expect(page.getByTestId('sum-made')).toHaveText('26');
  await expect(page.getByTestId('sum-att')).toHaveText('60');
  await expect(page.getByTestId('sum-pct')).toHaveText('43.3%');
  await expect(page.getByTestId('pct-sys-loc-3-left-corner')).toHaveText('100%');
  await expect(page.getByTestId('pct-sys-loc-3-left-wing')).toHaveText('20%');
  await expect(page.getByTestId('pct-sys-loc-3-top')).toHaveText('33%');
  await expect(page.getByTestId('pct-sys-loc-3-right-wing')).toHaveText('32%');
  await expect(page.getByTestId('pct-sys-loc-3-right-corner')).toHaveText('91%');
  await expect(page.getByTestId('spot-sys-loc-3-top')).toContainText('4/12');
}

test.describe('Tracker "Edit by location" table (phone bug: values not committed, Saving… stuck)', () => {
  test('digit-by-digit typing with NO blur at the end (keyboard just closes) commits everything and the pill returns to Saved', async ({ page }) => {
    await openApp(page, '/track');
    await page.getByTestId('trk-type').selectOption({ label: 'Catch-and-shoot' });
    await typeAll(page); // last field is never blurred
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 5000 });
    await expectTotals(page);
    await page.reload();
    await expect(page.getByTestId('sum-att')).toHaveText('60');
  });

  test('same on a 6x slower CPU, with the keyboard resizing the viewport and CDP-inserted text', async ({ page, context }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await openApp(page, '/track');
    for (const [loc, m, a] of ROWS) {
      for (const [f, v] of [['made', m], ['att', a]] as const) {
        const el = page.getByTestId(`pill-${f}-${loc}`);
        await el.tap();
        await page.setViewportSize({ width: 412, height: 520 }); // keyboard open
        await el.fill('');
        for (const ch of v) await cdp.send('Input.insertText', { text: ch });
        await page.setViewportSize({ width: 412, height: 915 }); // keyboard closed, no blur
      }
    }
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 8000 });
    await expectTotals(page);
  });

  test('made > attempts shows a clear inline message, saves nothing, keeps the typed text; fixing it saves', async ({ page }) => {
    await openApp(page, '/track');
    await typeInto(page, 'pill-made-sys-loc-3-top', '9');
    await typeInto(page, 'pill-att-sys-loc-3-top', '5');
    await expect(page.getByTestId('err-sys-loc-3-top')).toContainText("Makes can't be more than attempts.");
    await expect(page.getByTestId('pill-made-sys-loc-3-top')).toHaveValue('9');
    await expect(page.getByTestId('sum-att')).toHaveText('0');
    await typeInto(page, 'pill-att-sys-loc-3-top', '12');
    await expect(page.getByTestId('err-sys-loc-3-top')).toHaveCount(0);
    await expect(page.getByTestId('sum-att')).toHaveText('12');
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  });

  test('typing 15 after made=3 never rejects the in-between "1" (no error flash, one write of 3/15)', async ({ page }) => {
    await openApp(page, '/track');
    await typeInto(page, 'pill-made-sys-loc-3-left-wing', '3');
    const att = page.getByTestId('pill-att-sys-loc-3-left-wing');
    await att.tap();
    await att.pressSequentially('1', { delay: 10 });
    await att.pressSequentially('5', { delay: 10 });
    await expect(page.getByTestId('err-sys-loc-3-left-wing')).toHaveCount(0);
    await expect(page.getByTestId('sum-att')).toHaveText('15');
    await expect(page.getByTestId('pct-sys-loc-3-left-wing')).toHaveText('20%');
  });

  test('leaving the screen right after typing (Android back gesture) still saves the typed numbers', async ({ page }) => {
    await openApp(page, '/track');
    await typeInto(page, 'pill-made-sys-loc-3-top', '4');
    await typeInto(page, 'pill-att-sys-loc-3-top', '12');
    await go(page, '/train'); // unmounts the tracker immediately, before the debounce timer
    await go(page, '/track');
    await expect(page.getByTestId('pct-sys-loc-3-top')).toHaveText('33%');
  });

  test('editing the same row again replaces the numbers (never adds to them) and Make/Miss taps + Undo still work', async ({ page }) => {
    await openApp(page, '/track');
    await typeInto(page, 'pill-made-sys-loc-3-top', '4');
    await typeInto(page, 'pill-att-sys-loc-3-top', '12');
    await expect(page.getByTestId('sum-att')).toHaveText('12');
    await typeInto(page, 'pill-att-sys-loc-3-top', '10');
    await expect(page.getByTestId('sum-att')).toHaveText('10');
    await page.getByTestId('spot-sys-loc-3-top').click();
    for (let i = 0; i < 5; i++) await page.getByTestId('make').tap();
    await page.getByTestId('miss').tap();
    await page.getByTestId('undo').tap();
    await expect(page.getByTestId('sum-att')).toHaveText('15');
    await expect(page.getByTestId('sum-made')).toHaveText('9');
  });

  test('two copies of the app open on the same data (tab + installed app) do not freeze each other', async ({ page, context }) => {
    await openApp(page, '/track');
    const page2 = await context.newPage();
    await openApp(page2, '/track');
    for (let i = 0; i < 4; i++) { await page.getByTestId('make').tap(); await page2.getByTestId('miss').tap(); }
    await typeInto(page2, 'pill-made-sys-loc-3-top', '2');
    await typeInto(page2, 'pill-att-sys-loc-3-top', '4');
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
    await expect(page2.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 5000 });
    await page.reload();
    await expect(page.getByTestId('sum-att')).toHaveText('12');
  });

  test('a backup taken after table edits contains the edited values', async ({ page }, info) => {
    await openApp(page, '/track');
    await typeAll(page);
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 5000 });
    await expectTotals(page);
    await go(page, '/more/data');
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-json').click();
    const d = await dl;
    const path = info.outputPath('backup-after-edits.json');
    await d.saveAs(path);
    const file = JSON.parse(readFileSync(path, 'utf8'));
    const rows = (file.tables.shotEntries as { locationId: string; makes: number; attempts: number }[]).filter((r) => !('deletedAt' in r) || true);
    const by = Object.fromEntries(rows.map((r) => [r.locationId, `${r.makes}/${r.attempts}`]));
    expect(by).toMatchObject({
      'sys-loc-3-left-corner': '3/3', 'sys-loc-3-left-wing': '3/15', 'sys-loc-3-top': '4/12', 'sys-loc-3-right-wing': '6/19', 'sys-loc-3-right-corner': '10/11',
    });
  });
});
