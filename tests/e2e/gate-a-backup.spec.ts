import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { canonicalJson } from '../../src/backup/format';
import { addSetAndWait, openApp } from './helpers';

async function exportJson(page: Page, path: string) {
  await page.getByTestId('tab-data').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('export-json').click();
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/^basketball-hq-backup_\d{4}-\d{2}-\d{2}_\d{4}\.json$/);
  await d.saveAs(path);
  await expect(page.getByTestId('export-msg')).toContainText('Backup created');
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function restore(page: Page, path: string) {
  await page.getByTestId('tab-data').click();
  await page.getByTestId('restore-file').setInputFiles(path);
  await expect(page.getByTestId('restore-preview')).toBeVisible();
  await expect(page.getByTestId('restore-apply')).toBeDisabled();
  await page.getByTestId('restore-confirm').fill('RESTORE');
  await page.getByTestId('restore-apply').click();
  await expect(page.getByTestId('restore-result')).toContainText('Restored and verified');
}

async function seedData(page: Page) {
  await openApp(page);
  await addSetAndWait(page, { date: '2026-12-08', cat: 'three', loc: 'Right corner 3', makes: '4', attempts: '10' });
  await addSetAndWait(page, { date: '2026-12-08', cat: 'finishing', loc: 'Paint middle', makes: '5', attempts: '9', contested: 'no' });
  await addSetAndWait(page, { date: '2026-12-09', cat: 'ft', loc: 'Free throw', makes: '17', attempts: '20' });
}

test.describe('Gate A — backup & restore', () => {
  test('export -> WIPE site data -> restore round-trips exactly', async ({ page, context }, info) => {
    await seedData(page);
    const p1 = info.outputPath('backup1.json');
    const b1 = await exportJson(page, p1);
    expect(b1.format).toBe('basketball-hq-backup');
    expect(b1.schemaVersion).toBe(1);
    expect(b1.checksum.value).toMatch(/^[0-9a-f]{64}$/);
    expect(b1.counts.shotEntries).toBe(3);

    // Wipe: clear ALL IndexedDB data for the origin while no app page is open
    await page.goto('about:blank');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Storage.clearDataForOrigin', { origin: 'http://localhost:4173', storageTypes: 'indexeddb' });
    await openApp(page, '/log');
    await page.getByTestId('log-date').fill('2026-12-08');
    await expect(page.getByTestId('entries-empty')).toBeVisible(); // really empty

    await restore(page, p1);
    await page.getByTestId('tab-log').click();
    await page.getByTestId('log-date').fill('2026-12-08');
    await expect(page.getByTestId('entry')).toHaveCount(2);

    const b2 = await exportJson(page, info.outputPath('backup2.json'));
    expect(canonicalJson(b2.tables)).toBe(canonicalJson(b1.tables));
    expect(b2.checksum.value).toBe(b1.checksum.value);
    await expect(page.getByTestId('safety-count')).toHaveText('1 safety copy'); // pre-restore copy
  });

  test('restore into a fresh browser ("new phone") and reject a tampered file', async ({ page, browser }, info) => {
    await seedData(page);
    const p1 = info.outputPath('backup.json');
    const b1 = await exportJson(page, p1);

    const ctx2 = await browser.newContext({ ...test.info().project.use, baseURL: 'http://localhost:4173' });
    const page2 = await ctx2.newPage();
    await openApp(page2, '/data');

    // tampered: change one number -> checksum mismatch, nothing changes
    const tampered = info.outputPath('tampered.json');
    writeFileSync(tampered, readFileSync(p1, 'utf8').replace('"makes": 17', '"makes": 18'));
    await page2.getByTestId('restore-file').setInputFiles(tampered);
    await expect(page2.getByTestId('restore-errors')).toContainText('Checksum mismatch');
    await expect(page2.getByTestId('restore-preview')).toHaveCount(0);

    // not a backup at all
    const junk = info.outputPath('junk.json');
    writeFileSync(junk, '{"hello": 1}');
    await page2.getByTestId('restore-file').setInputFiles(junk);
    await expect(page2.getByTestId('restore-errors')).toContainText('not a Basketball HQ backup');

    await restore(page2, p1);
    const b2 = await exportJson(page2, info.outputPath('backup-new-phone.json'));
    expect(b2.checksum.value).toBe(b1.checksum.value);
    await page2.getByTestId('tab-stats').click();
    await page2.getByTestId('period-week').click();
    await page2.locator('input[type=date]').fill('2026-12-08');
    await expect(page2.getByTestId('stat-ft')).toContainText('85.0%');
    await expect(page2.getByTestId('stat-fin-open')).toContainText('5/9');
    await ctx2.close();
  });

  test('CSV export of shooting stats downloads with correct rows', async ({ page }, info) => {
    await seedData(page);
    await page.getByTestId('tab-data').click();
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-csv').click();
    const p = info.outputPath('shots.csv');
    await (await dl).saveAs(p);
    const csv = readFileSync(p, 'utf8');
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('entry_id,date,week_start,month,context,category,location,shot_type,contested,makes,attempts,pct,workout_id,drill_entry_id,note,created_at,updated_at,deleted');
    expect(lines).toHaveLength(4);
    expect(csv).toContain('2026-12-09,2026-12-07,2026-12,practice,ft,Free throw,');
    expect(csv).toContain(',17,20,85.0,');
    expect(csv).toContain('finishing,Paint middle,,no,5,9,55.6,');
  });
});
