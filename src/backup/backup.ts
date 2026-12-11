import { z } from 'zod';
import { APP_VERSION, dumpTables, latestVersion, pkResolver, saveSafetySnapshot, type BhqDb, type SafetySnapshot } from '../db/db';
import { mergedStores, type SchemaVersion } from '../db/schema';
import { saveTracker } from '../db/saveTracker';
import { updateSettings } from '../db/repo/settings';
import {
  editLogSchema, keyedLooseSchema, liftSetSchema, looseRecordSchema, settingsRowSchema, shotEntrySchema, shotLocationSchema, vocabSchema,
} from '../domain/validation';
import { BACKUP_FORMAT, makeBackupFile, normalizeTables, tablesChecksum, type BackupFile, type Tables } from './format';

// ---------------- Export ----------------
export function backupFilename(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `basketball-hq-backup_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.json`;
}

export async function buildBackup(db: BhqDb): Promise<BackupFile> {
  const tables = await dumpTables(db);
  return makeBackupFile(tables, db.verno, pkResolver(db.bhqVersions), APP_VERSION);
}

/** Build a full backup and record lastBackupAt (after the file content is fixed). */
export async function exportBackup(db: BhqDb): Promise<{ file: BackupFile; text: string; filename: string }> {
  const file = await buildBackup(db);
  const text = JSON.stringify(file, null, 1);
  await updateSettings(db, { lastBackupAt: file.exportedAt });
  return { file, text, filename: backupFilename() };
}

// ---------------- Validation ----------------
const envelope = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int().min(1),
  appVersion: z.string(),
  exportedAt: z.string(),
  counts: z.record(z.string(), z.number().int().min(0)),
  tables: z.record(z.string(), z.array(z.unknown())),
  checksum: z.object({ algo: z.literal('SHA-256'), value: z.string().regex(/^[0-9a-f]{64}$/) }),
});

type RowSchema = { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string; path: PropertyKey[] }[] } } };

function schemaFor(table: string, pk: string): RowSchema {
  switch (table) {
    case 'shotEntries': return shotEntrySchema;
    case 'shotLocations': return shotLocationSchema;
    case 'shotTypes':
    case 'activityTypes': return vocabSchema;
    case 'settings': return settingsRowSchema;
    case 'editLog': return editLogSchema;
    case 'liftSets': return liftSetSchema;
    default: return pk === 'id' ? looseRecordSchema : keyedLooseSchema(pk);
  }
}

export interface RestorePreview {
  exportedAt: string;
  schemaVersion: number;
  appVersion: string;
  counts: Record<string, number>;
  currentCounts: Record<string, number>;
  shotDateRange: [string, string] | null;
  backupLatestUpdate: string | null;
  currentLatestUpdate: string | null;
  backupLooksOlder: boolean;
  migratedFrom: number | null;
}

export type ValidationResult =
  | { ok: true; backup: BackupFile; preview: RestorePreview; warnings: string[] }
  | { ok: false; errors: string[] };

function latestUpdate(tables: Tables): string | null {
  let max: string | null = null;
  for (const rows of Object.values(tables))
    for (const r of rows) {
      const u = (r as { updatedAt?: unknown }).updatedAt;
      if (typeof u === 'string' && (max === null || u > max)) max = u;
    }
  return max;
}

/** Upgrade an older backup in memory. Additive versions just gain empty tables. */
export function migrateBackupTables(tables: Tables, from: number, versions: SchemaVersion[]): Tables {
  const out: Tables = { ...tables };
  const target = mergedStores(versions);
  for (const t of Object.keys(target)) if (!(t in out)) out[t] = [];
  void from; // no data transforms needed yet (all versions additive)
  return out;
}

export async function validateBackupText(text: string, db: BhqDb): Promise<ValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['This file is not valid JSON (not a Basketball HQ backup, or it is damaged).'] };
  }
  const env = envelope.safeParse(raw);
  if (!env.success) {
    const fmt = (raw as { format?: unknown })?.format;
    return { ok: false, errors: [fmt !== BACKUP_FORMAT ? 'This is not a Basketball HQ backup file.' : `Backup file structure is invalid: ${env.error.issues[0]?.path.join('.')} ${env.error.issues[0]?.message}`] };
  }
  const b = env.data as BackupFile;
  const appVersions = db.bhqVersions;
  const current = latestVersion(appVersions);
  if (b.schemaVersion > current) {
    return { ok: false, errors: [`This backup was made by a newer app version (schema v${b.schemaVersion}; this app supports v${current}). Update the app first. Nothing was changed.`] };
  }
  // Checksum over the tables exactly as stored in the file (normalised).
  const versionsAtBackup = appVersions.filter((v) => v.version <= b.schemaVersion);
  const pkAtBackup = pkResolver(versionsAtBackup);
  const sum = await tablesChecksum(normalizeTables(b.tables, pkAtBackup));
  if (sum !== b.checksum.value) {
    return { ok: false, errors: ['Checksum mismatch: the file was changed or damaged after it was exported. Nothing was changed.'] };
  }
  for (const [t, n] of Object.entries(b.counts)) {
    if ((b.tables[t]?.length ?? -1) !== n) errors.push(`Table "${t}": expected ${n} rows, found ${b.tables[t]?.length ?? 0}.`);
  }
  const storesAtBackup = mergedStores(versionsAtBackup);
  for (const t of Object.keys(b.tables)) if (!(t in storesAtBackup)) errors.push(`Unknown table "${t}" for schema v${b.schemaVersion}.`);
  // Row validation
  for (const [t, rows] of Object.entries(b.tables)) {
    if (!(t in storesAtBackup)) continue;
    const pk = pkAtBackup(t);
    const schema = schemaFor(t, pk);
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (errors.length > 20) return;
      const r = schema.safeParse(row);
      if (!r.success) {
        const iss = r.error?.issues[0];
        errors.push(`${t} row ${i + 1}: ${iss?.path.join('.') ?? ''} ${iss?.message ?? 'invalid'}`.trim());
        return;
      }
      const key = String((row as Record<string, unknown>)[pk]);
      if (seen.has(key)) errors.push(`${t}: duplicate id ${key}.`);
      seen.add(key);
    });
  }
  if (errors.length) return { ok: false, errors };

  // Integrity warnings (do not block)
  const locIds = new Set((b.tables.shotLocations ?? []).map((r) => (r as { id: string }).id));
  const typeIds = new Set((b.tables.shotTypes ?? []).map((r) => (r as { id: string }).id));
  let badLoc = 0;
  let badType = 0;
  for (const s of (b.tables.shotEntries ?? []) as { locationId: string | null; shotTypeId: string | null }[]) {
    if (s.locationId && !locIds.has(s.locationId)) badLoc++;
    if (s.shotTypeId && !typeIds.has(s.shotTypeId)) badType++;
  }
  if (badLoc) warnings.push(`${badLoc} shot entries point to a location that is not in the backup (stats still count; location shows as unknown).`);
  if (badType) warnings.push(`${badType} shot entries point to a shot type that is not in the backup.`);

  let tables = b.tables;
  let migratedFrom: number | null = null;
  if (b.schemaVersion < current) {
    tables = migrateBackupTables(b.tables, b.schemaVersion, appVersions);
    migratedFrom = b.schemaVersion;
    warnings.push(`Backup is from schema v${b.schemaVersion}; it will be upgraded to v${current} during restore.`);
  }
  const migrated: BackupFile =
    migratedFrom === null ? b : await makeBackupFile(tables, current, pkResolver(appVersions), b.appVersion, b.exportedAt);

  const cur = await dumpTables(db);
  const currentCounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(cur)) currentCounts[k] = v.length;
  const dates = ((tables.shotEntries ?? []) as { date: string; deletedAt: string | null }[]).filter((s) => !s.deletedAt).map((s) => s.date).sort();
  const backupLatestUpdate = latestUpdate(tables);
  const currentLatestUpdate = latestUpdate(cur);
  return {
    ok: true,
    backup: migrated,
    warnings,
    preview: {
      exportedAt: b.exportedAt,
      schemaVersion: b.schemaVersion,
      appVersion: b.appVersion,
      counts: migrated.counts,
      currentCounts,
      shotDateRange: dates.length ? [dates[0]!, dates[dates.length - 1]!] : null,
      backupLatestUpdate,
      currentLatestUpdate,
      backupLooksOlder: !!currentLatestUpdate && (!backupLatestUpdate || backupLatestUpdate < currentLatestUpdate),
      migratedFrom,
    },
  };
}

// ---------------- Restore ----------------
/** Replace every table in ONE transaction: if anything fails, nothing changes. */
export async function replaceAllTables(db: BhqDb, tables: Tables): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) {
      await t.clear();
      const rows = tables[t.name] ?? [];
      if (rows.length) await t.bulkAdd(rows as never[]);
    }
  });
}

export interface RestoreResult {
  ok: boolean;
  message: string;
  safety: SafetySnapshot;
  restoredCounts: Record<string, number>;
}

/**
 * Restore a VALIDATED backup:
 *   1) safety snapshot of current data (must succeed, else abort)
 *   2) all-or-nothing replace
 *   3) verify by re-reading and comparing the checksum
 */
export async function applyRestore(db: BhqDb, backup: BackupFile, opts: { safetyName?: string } = {}, tracker = saveTracker): Promise<RestoreResult> {
  return tracker.track(
    (async () => {
      const before = await buildBackup(db);
      const safety = await saveSafetySnapshot(before, 'pre-restore', opts.safetyName);
      await replaceAllTables(db, backup.tables);
      const after = await buildBackup(db);
      const ok = after.checksum.value === backup.checksum.value;
      return {
        ok,
        safety,
        restoredCounts: after.counts,
        message: ok
          ? `Restored and verified: ${Object.values(after.counts).reduce((a, b) => a + b, 0)} records, checksum matches.`
          : 'Restore finished but verification FAILED (checksum differs). A safety copy of your previous data was saved.',
      };
    })(),
  );
}
