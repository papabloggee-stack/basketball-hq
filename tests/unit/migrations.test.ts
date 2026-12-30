import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { buildBackup } from '../../src/backup/backup';
import { listSafetySnapshots, openAppDb } from '../../src/db/db';
import { addShot } from '../../src/db/repo/shots';
import { saveSleepLog, addMeal } from '../../src/db/repo/wellbeing';
import { seedDefaults } from '../../src/db/repo/vocab';
import { APP_SCHEMA, TEST_BUMP_VERSION, V1_STORES, V2_STORES, V3_STORES } from '../../src/db/schema';
import { NewerDatabaseError } from '../../src/db/errors';
import { createSaveTracker } from '../../src/db/saveTracker';
import { uniqueName } from './helpers';

describe('versioned additive migrations', () => {
  it('current schema (v4) -> test bump (v5) keeps every row, runs the upgrade, and snapshots data first', async () => {
    const name = uniqueName('mig');
    const safetyName = `${name}-safety`;
    const t = createSaveTracker();
    const v1 = await openAppDb({ name, versions: APP_SCHEMA, safetyName });
    await seedDefaults(v1);
    for (let i = 0; i < 50; i++) await addShot(v1, { date: '2026-12-10', category: 'three', locationId: 'sys-loc-3-top', shotTypeId: null, makes: i % 7, attempts: 10 }, t);
    const before = await buildBackup(v1);
    v1.close();

    const v2 = await openAppDb({ name, versions: [...APP_SCHEMA, TEST_BUMP_VERSION], safetyName });
    expect(v2.verno).toBe(5);
    expect(await v2.table('migrationProbe').get('probe')).toMatchObject({ note: 'v5 additive migration ran' });
    const after = await buildBackup(v2);
    for (const [table, rows] of Object.entries(before.tables)) expect(after.tables[table]).toEqual(rows);
    const snaps = await listSafetySnapshots(safetyName);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ reason: 'pre-migration' });
    expect(snaps[0]!.backup.checksum.value).toBe(before.checksum.value);
    expect(snaps[0]!.backup.schemaVersion).toBe(4);
    v2.close();

    // re-opening at the same version does NOT create more snapshots
    const again = await openAppDb({ name, versions: [...APP_SCHEMA, TEST_BUMP_VERSION], safetyName });
    expect(await listSafetySnapshots(safetyName)).toHaveLength(1);
    again.close();
  });

  it('v2 and v3 data survive the additive upgrade to v4 unchanged', async () => {
    // v2 -> v4
    const n2 = uniqueName('v2-to-v4');
    const s2 = `${n2}-s`;
    const t = createSaveTracker();
    const db2 = await openAppDb({ name: n2, versions: [{ version: 1, stores: V1_STORES }, { version: 2, stores: V2_STORES }], safetyName: s2 });
    await seedDefaults(db2);
    await addShot(db2, { date: '2026-12-12', category: 'three', locationId: 'sys-loc-3-top', shotTypeId: null, makes: 6, attempts: 10 }, t);
    const before2 = await buildBackup(db2);
    db2.close();

    const db4From2 = await openAppDb({ name: n2, versions: APP_SCHEMA, safetyName: s2 });
    expect(db4From2.verno).toBe(4);
    const after4From2 = await buildBackup(db4From2);
    for (const [table, rows] of Object.entries(before2.tables)) expect(after4From2.tables[table]).toEqual(rows);
    db4From2.close();

    // v3 -> v4 (preserves Phase 2 sleepLogs & meals)
    const n3 = uniqueName('v3-to-v4');
    const s3 = `${n3}-s`;
    const db3 = await openAppDb({ name: n3, versions: [{ version: 1, stores: V1_STORES }, { version: 2, stores: V2_STORES }, { version: 3, stores: V3_STORES }], safetyName: s3 });
    await seedDefaults(db3);
    await saveSleepLog(db3, { date: '2026-12-29', bedtime: '23:15', wakeTime: '07:00', quality: 4, energy: 4, soreness: 2 }, t);
    await addMeal(db3, { date: '2026-12-29', time: '08:00', mealType: 'breakfast', foods: 'Tvorog + oats' }, t);
    const before3 = await buildBackup(db3);
    db3.close();

    const db4From3 = await openAppDb({ name: n3, versions: APP_SCHEMA, safetyName: s3 });
    expect(db4From3.verno).toBe(4);
    const after4From3 = await buildBackup(db4From3);
    for (const [table, rows] of Object.entries(before3.tables)) expect(after4From3.tables[table]).toEqual(rows);
    expect(await db4From3.table('sleepLogs').count()).toBe(1);
    expect(await db4From3.table('meals').count()).toBe(1);
    db4From3.close();
  });

  it('refuses to open data written by a newer schema (no silent changes)', async () => {
    const name = uniqueName('newer');
    const v2 = await openAppDb({ name, versions: [...APP_SCHEMA, TEST_BUMP_VERSION], safetyName: `${name}-s` });
    v2.close();
    await expect(openAppDb({ name, versions: APP_SCHEMA, safetyName: `${name}-s` })).rejects.toBeInstanceOf(NewerDatabaseError);
    expect(await Dexie.exists(name)).toBe(true);
  });

  it('an older backup restores into a newer app (migrated in memory)', async () => {
    const { validateBackupText, applyRestore, exportBackup } = await import('../../src/backup/backup');
    const n1 = uniqueName('old');
    const v1 = await openAppDb({ name: n1, versions: APP_SCHEMA, safetyName: `${n1}-s` });
    await seedDefaults(v1);
    await addShot(v1, { date: '2026-12-10', category: 'ft', locationId: 'sys-loc-ft', shotTypeId: null, makes: 7, attempts: 10 }, createSaveTracker());
    const { text } = await exportBackup(v1);
    const n2 = uniqueName('new');
    const v2 = await openAppDb({ name: n2, versions: [...APP_SCHEMA, TEST_BUMP_VERSION], safetyName: `${n2}-s` });
    const v = await validateBackupText(text, v2);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.preview.migratedFrom).toBe(4);
    const r = await applyRestore(v2, v.backup, { safetyName: `${n2}-s` }, createSaveTracker());
    expect(r.ok).toBe(true);
    expect(await v2.shotEntries.count()).toBe(1);
  });
});
