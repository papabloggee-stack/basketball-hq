import Dexie, { type Table } from 'dexie';
import type { EditLogRow, SettingsRow, ShotEntry, ShotLocation, ShotType } from '../domain/types';
import type { LiftSet } from '../domain/lifts';
import { makeBackupFile, type BackupFile, type Tables } from '../backup/format';
import { APP_SCHEMA, DB_NAME, SAFETY_DB_NAME, TEST_BUMP_VERSION, mergedStores, primaryKeyOf, type SchemaVersion } from './schema';
import { NewerDatabaseError } from './errors';

export const APP_VERSION = '0.1.0';

export type BhqDb = Dexie & {
  settings: Table<SettingsRow, string>;
  shotEntries: Table<ShotEntry, string>;
  shotLocations: Table<ShotLocation, string>;
  shotTypes: Table<ShotType, string>;
  editLog: Table<EditLogRow, string>;
  /** schema v2+ (gym lifts) */
  liftSets: Table<LiftSet, string>;
  /** schema the db was created with (for backups) */
  bhqVersions: SchemaVersion[];
};

export function appSchemaVersions(): SchemaVersion[] {
  const bump = typeof import.meta !== 'undefined' && import.meta.env?.VITE_BHQ_TEST_SCHEMA_BUMP === '1';
  return bump ? [...APP_SCHEMA, TEST_BUMP_VERSION] : APP_SCHEMA;
}

export function latestVersion(versions: SchemaVersion[]): number {
  return Math.max(...versions.map((v) => v.version));
}

export function createDb(name: string, versions: SchemaVersion[]): BhqDb {
  const db = new Dexie(name) as BhqDb;
  for (const v of [...versions].sort((a, b) => a.version - b.version)) {
    const sv = db.version(v.version).stores(v.stores);
    if (v.upgrade) sv.upgrade(v.upgrade);
  }
  db.bhqVersions = versions;
  return db;
}

export function pkResolver(versions: SchemaVersion[]) {
  const stores = mergedStores(versions);
  return (table: string) => primaryKeyOf(stores, table);
}

/** Read every table in one read transaction (consistent snapshot). */
export async function dumpTables(db: Dexie): Promise<Tables> {
  const out: Tables = {};
  await db.transaction('r', db.tables, async () => {
    for (const t of db.tables) out[t.name] = await t.toArray();
  });
  return out;
}

// ---------- Safety snapshots (separate database) ----------
export interface SafetySnapshot {
  id: string;
  createdAt: string;
  reason: 'pre-migration' | 'pre-restore';
  backup: BackupFile;
}

export function openSafetyDb(name = SAFETY_DB_NAME) {
  const sdb = new Dexie(name) as Dexie & { snapshots: Table<SafetySnapshot, string> };
  sdb.version(1).stores({ snapshots: 'id, createdAt' });
  return sdb;
}

export const MAX_SAFETY_SNAPSHOTS = 5;

export async function saveSafetySnapshot(backup: BackupFile, reason: SafetySnapshot['reason'], safetyName = SAFETY_DB_NAME): Promise<SafetySnapshot> {
  const sdb = openSafetyDb(safetyName);
  try {
    const snap: SafetySnapshot = { id: `${new Date().toISOString()}_${reason}`, createdAt: new Date().toISOString(), reason, backup };
    await sdb.transaction('rw', sdb.snapshots, async () => {
      await sdb.snapshots.put(snap);
      const all = await sdb.snapshots.orderBy('createdAt').toArray();
      const extra = all.length - MAX_SAFETY_SNAPSHOTS;
      if (extra > 0) await sdb.snapshots.bulkDelete(all.slice(0, extra).map((s) => s.id));
    });
    // read back to be sure it is really stored
    const check = await sdb.snapshots.get(snap.id);
    if (!check) throw new Error('Safety snapshot could not be verified');
    return snap;
  } finally {
    sdb.close();
  }
}

export async function listSafetySnapshots(safetyName = SAFETY_DB_NAME): Promise<SafetySnapshot[]> {
  const sdb = openSafetyDb(safetyName);
  try {
    return (await sdb.snapshots.orderBy('createdAt').reverse().toArray());
  } finally {
    sdb.close();
  }
}

/**
 * Open the app database safely:
 *  1. refuse if IndexedDB is missing (never fall back to memory)
 *  2. if a schema upgrade is pending, snapshot ALL data to the safety DB first
 *  3. refuse to open data written by a newer schema (no silent "fixing")
 */
export async function openAppDb(opts: { name?: string; versions?: SchemaVersion[]; safetyName?: string } = {}): Promise<BhqDb> {
  const name = opts.name ?? DB_NAME;
  const versions = opts.versions ?? appSchemaVersions();
  const target = latestVersion(versions);
  if (typeof indexedDB === 'undefined') {
    const e = new Error('IndexedDB is not available in this browser.');
    e.name = 'MissingAPIError';
    throw e;
  }
  if (await Dexie.exists(name)) {
    const probe = new Dexie(name);
    await probe.open(); // dynamic mode: opens at whatever version is stored
    const stored = probe.verno;
    try {
      if (stored > target) throw new NewerDatabaseError(stored, target);
      if (stored < target) {
        const tables = await dumpTables(probe);
        const storedVersions = versions.filter((v) => v.version <= stored);
        const backup = await makeBackupFile(tables, stored, pkResolver(storedVersions.length ? storedVersions : versions), APP_VERSION);
        await saveSafetySnapshot(backup, 'pre-migration', opts.safetyName);
      }
    } finally {
      probe.close();
    }
  }
  const db = createDb(name, versions);
  await db.open();
  return db;
}
