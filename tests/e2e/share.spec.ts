import { expect, test, type Page } from '@playwright/test';
import { addSetAndWait, go, openApp } from './helpers';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

/** Stub Web Share + clipboard so we can see exactly what would be shared/copied. No real sharing happens. */
async function stubShareApis(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: unknown[]; __copied: string[] };
    w.__shared = []; w.__copied = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: ShareData) => { w.__shared.push({ title: d.title, text: d.text, files: (d.files ?? []).map((f) => f.name) }); } });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: ShareData) => !!d.files?.length });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
  });
}

test('Share with APEX: open from Stats and More, pick periods, preview, Copy and Share', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !r.url().startsWith('http://127.0.0.1')) requests.push(r.url()); });
  await stubShareApis(page);
  await openApp(page, '/');

  // Sample data entered through the real UI
  await addSetAndWait(page, { date: daysAgo(0), cat: 'three', loc: 'Left wing 3', makes: '12', attempts: '30' });
  await addSetAndWait(page, { date: daysAgo(0), cat: 'mid', loc: 'Left elbow', makes: '6', attempts: '10' });
  await addSetAndWait(page, { date: daysAgo(1), cat: 'ft', loc: 'Free throw', makes: '17', attempts: '20' });
  await addSetAndWait(page, { date: daysAgo(2), cat: 'finishing', loc: 'Paint middle', makes: '14', attempts: '20', contested: 'yes' });

  await go(page, '/stats/summary');
  await page.getByTestId('share-apex-stats').click();
  const sheet = page.getByTestId('share-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('share-privacy')).toHaveText('Only shared when you tap Share or Copy.');
  const preview = page.getByTestId('share-preview');
  await expect(preview).toContainText('BASKETBALL HQ — summary for APEX');
  await expect(preview).toContainText('FG% (no FTs): 53.3% (32/60)'); // 12+6+14 = 32 of 60; FT excluded
  await expect(preview).toContainText('FT%: 85.0% (17/20)');
  await expect(preview).toContainText('- Left elbow: 60.0% (6/10) · small sample');
  await expect(preview).toContainText('No game shots logged.');

  // Cross-check with the Stats screen "Month"? Compare preview numbers to unit-known values only.
  await page.getByTestId('share-today').click();
  await expect(preview).toContainText('FG% (no FTs): 45.0% (18/40)');
  await expect(preview).not.toContainText('FT%: 85.0%');
  await page.getByTestId('share-30d').click();
  await expect(preview).toContainText('FG% (no FTs): 53.3% (32/60)');
  await page.getByTestId('share-custom').click();
  await page.getByTestId('share-from').fill(daysAgo(1));
  await page.getByTestId('share-to').fill(daysAgo(1));
  await expect(preview).toContainText('FT%: 85.0% (17/20)');
  await expect(preview).toContainText('FG% (no FTs): —');
  await page.getByTestId('share-7d').click();
  await expect(preview).toContainText('FG% (no FTs): 53.3% (32/60)');

  // Copy
  const text = (await preview.textContent())!;
  await page.getByTestId('share-copy').click();
  await expect(page.getByTestId('share-status')).toContainText('Copied');
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([text]);

  // Share with CSV attached
  await page.getByTestId('share-attach-csv').check();
  await page.getByTestId('share-send').click();
  const shared = await page.evaluate(() => (window as unknown as { __shared: { text: string; files: string[] }[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0]!.text).toBe(text);
  expect(shared[0]!.files[0]).toMatch(/^basketball-hq-apex_.*\.csv$/);

  // Android Back closes the sheet
  await page.goBack();
  await expect(sheet).toHaveCount(0);

  // More entry point
  await go(page, '/more');
  await page.getByTestId('more-share-apex').click();
  await expect(page.getByTestId('share-sheet')).toBeVisible();
  await expect(page.getByTestId('share-preview')).toContainText('FG% (no FTs): 53.3% (32/60)');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('share-sheet')).toHaveCount(0);

  expect(requests, 'no network requests to other origins').toEqual([]);
});

test('Share with APEX: fallback when Web Share is not available (desktop)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
  });
  await openApp(page, '/stats');
  await page.getByTestId('share-apex-stats').click();
  await expect(page.getByTestId('share-send')).toHaveCount(0);
  await expect(page.getByTestId('share-unsupported')).toBeVisible();
  await expect(page.getByTestId('share-preview')).toContainText('No practice shots logged.');
  await page.getByTestId('share-copy').click();
  await expect(page.getByTestId('share-status')).toContainText('Copied');
  expect((await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied))[0]).toContain('BASKETBALL HQ — summary for APEX');
});
