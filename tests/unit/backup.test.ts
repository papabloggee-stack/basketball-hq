import { describe, expect, it } from 'vitest';
import { applyRestore, buildBackup, exportBackup, replaceAllTables, validateBackupText } from '../../src/backup/backup';
import { canonicalJson } from '../../src/backup/format';
import { csvCell, shotsToCsv } from '../../src/backup/csv';
import { listSafetySnapshots } from '../../src/db/db';
import { addShot, softDeleteShot } from '../../src/db/repo/shots';
import { seedDefaults } from '../../src/db/repo/vocab';
import { getSettings } from '../../src/db/repo/settings';
import { freshDb } from './helpers';

async function seeded() {
  const ctx = await freshDb();
  await seedDefaults(ctx.db);
  const { db, tracker } = ctx;
  await addShot(db, { date: '2026-12-07', category: 'three', locationId: 'sys-loc-3-right-corner', shotTypeId: 'sys-type-catch-shoot', makes: 4, attempts: 10, note: 'felt good, "smooth"' }, tracker);
  await addShot(db, { date: '2026-12-08', category: 'ft', locationId: 'sys-loc-ft', shotTypeId: 'sys-type-free-throw', makes: 8, attempts: 10 }, tracker);
  await addShot(db, { date: '2026-12-09', category: 'finishing', locationId: 'sys-loc-fin-left', shotTypeId: 'sys-type-layup-left', makes: 2, attempts: 6, contested: true }, tracker);
  const del = await addShot(db, { date: '2026-12-09', category: 'mid', locationId: null, shotTypeId: null, makes: 0, attempts: 0 }, tracker);
  await softDeleteShot(db, del.id, tracker);
  return ctx;
}

describe('JSON backup round-trip', () => {
  it('export -> wipe -> restore reproduces every table exactly (checksum identical)', async () => {
    const a = await seeded();
    const { file, text } = await exportBackup(a.db);
    expect(file.schemaVersion).toBe(1);
    expect(file.checksum.value).toMatch(/^[0-9a-f]{64}$/);
    expect(file.counts.shotEntries).toBe(4);
    expect((await getSettings(a.db)).lastBackupAt).toBe(file.exportedAt);

    const b = await freshDb(); // empty "new phone"
    const v = await validateBackupText(text, b.db);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.preview.counts.shotEntries).toBe(4);
    expect(v.preview.currentCounts.shotEntries).toBe(0);
    expect(v.preview.shotDateRange).toEqual(['2026-12-07', '2026-12-09']);
    const res = await applyRestore(b.db, v.backup, { safetyName: b.safetyName }, b.tracker);
    expect(res.ok).toBe(true);
    const again = await buildBackup(b.db);
    expect(canonicalJson(again.tables)).toBe(canonicalJson(file.tables));
    expect(again.checksum.value).toBe(file.checksum.value);
  });

  it('restoring over existing data replaces it and keeps a pre-restore safety snapshot', async () => {
    const a = await seeded();
    const { text } = await exportBackup(a.db);
    const b = await seeded();
    await addShot(b.db, { date: '2026-12-10', category: 'mid', locationId: null, shotTypeId: null, makes: 1, attempts: 1 }, b.tracker);
    const beforeRestore = await buildBackup(b.db);
    const v = await validateBackupText(text, b.db);
    if (!v.ok) throw new Error(v.errors.join());
    await applyRestore(b.db, v.backup, { safetyName: b.safetyName }, b.tracker);
    expect(await b.db.shotEntries.count()).toBe(4);
    const snaps = await listSafetySnapshots(b.safetyName);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]!.reason).toBe('pre-restore');
    expect(snaps[0]!.backup.checksum.value).toBe(beforeRestore.checksum.value);
  });

  it('rejects a tampered file (one number changed) without touching data', async () => {
    const a = await seeded();
    const { text } = await exportBackup(a.db);
    const bad = text.replace('"makes": 4', '"makes": 9');
    expect(bad).not.toBe(text);
    const v = await validateBackupText(bad, a.db);
    expect(v).toMatchObject({ ok: false });
    expect(!v.ok && v.errors[0]).toMatch(/Checksum mismatch/);
  });

  it('rejects junk, wrong format, newer schema, and invalid rows', async () => {
    const a = await seeded();
    expect(await validateBackupText('not json', a.db)).toMatchObject({ ok: false });
    expect(await validateBackupText('{"format":"other"}', a.db)).toMatchObject({ ok: false, errors: ['This is not a Basketball HQ backup file.'] });
    const { file } = await exportBackup(a.db);
    const newer = { ...file, schemaVersion: 99 };
    const vn = await validateBackupText(JSON.stringify(newer), a.db);
    expect(!vn.ok && vn.errors[0]).toMatch(/newer app version/);
    // invalid row with a CORRECT checksum (i.e. a buggy exporter) is still rejected by row validation
    const { makeBackupFile } = await import('../../src/backup/format');
    const { pkResolver } = await import('../../src/db/db');
    const tables = structuredClone(file.tables);
    (tables.shotEntries![0] as { makes: number }).makes = 99;
    const evil = await makeBackupFile(tables, 1, pkResolver(a.db.bhqVersions), '0.1.0');
    const vi = await validateBackupText(JSON.stringify(evil), a.db);
    expect(!vi.ok && vi.errors.join()).toMatch(/makes can't exceed attempts/);
  });

  it('restore is all-or-nothing: a failure mid-way leaves the original data intact', async () => {
    const a = await seeded();
    const before = await buildBackup(a.db);
    const tables = structuredClone(before.tables);
    // duplicate primary key in the LAST table written -> ConstraintError inside the transaction
    tables.shotTypes = [...tables.shotTypes!, tables.shotTypes![0]!];
    tables.shotEntries = [];
    await expect(replaceAllTables(a.db, tables)).rejects.toThrow();
    const after = await buildBackup(a.db);
    expect(after.checksum.value).toBe(before.checksum.value);
    expect(await a.db.shotEntries.count()).toBe(4);
  });
});

describe('CSV export', () => {
  it('one row per live entry; blank pct for 0 attempts; quoting; BOM; formula guard', async () => {
    const a = await seeded();
    await addShot(a.db, { date: '2026-12-10', category: 'mid', locationId: null, shotTypeId: null, makes: 0, attempts: 0, note: '=HYPERLINK("x")' }, a.tracker);
    const rows = await a.db.shotEntries.toArray();
    const csv = shotsToCsv(rows, await a.db.shotLocations.toArray(), await a.db.shotTypes.toArray());
    expect(csv.startsWith('\uFEFFentry_id,date,week_start')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(1 + 4); // header + 4 live rows (deleted excluded)
    expect(csv).toContain('Right corner 3');
    expect(csv).toContain(',4,10,40.0,');
    expect(csv).toContain(',0,0,,'); // no data => blank pct, not 0
    expect(csv).toContain('"felt good, ""smooth"""');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(',yes,2,6,33.3,');
    expect(csvCell('-5')).toBe("'-5");
  });
});
