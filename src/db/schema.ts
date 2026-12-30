/**
 * Database schema history. RULES (ARCHITECTURE.md §4.2):
 *  - Never edit or delete an existing version entry once released.
 *  - New versions are ADDITIVE (new tables / optional fields / indexes).
 *  - Every new version needs a migration test in tests/unit/migrations.test.ts.
 */
import type { Transaction } from 'dexie';

export interface SchemaVersion {
  version: number;
  stores: Record<string, string | null>;
  upgrade?: (tx: Transaction) => Promise<void> | void;
}

export const DB_NAME = 'basketball-hq';
export const SAFETY_DB_NAME = 'basketball-hq-safety';

export const V1_STORES: Record<string, string> = {
  settings: 'key',
  activityTypes: 'id, sortOrder',
  weeks: 'weekStart',
  dayPlans: 'date',
  activities: 'id, date, weekStart, [date+sortOrder], workoutId',
  workouts: 'id, date, activityId, templateId',
  drillEntries: 'id, workoutId, parentId, drillId',
  shotEntries: 'id, workoutId, drillEntryId, date, [context+date], category, locationId, shotTypeId',
  workoutTemplates: 'id, name',
  drills: 'id, name',
  shotLocations: 'id, sortOrder',
  shotTypes: 'id, sortOrder',
  statDefinitions: 'id',
  scheduleTemplates: 'id',
  editLog: 'id, [entity+entityId], at',
};

/**
 * v2 (FSE-5, 11 Dec 2026): gym lifts. ADDITIVE ONLY: one new table, no existing table or index changes, no data rewrite.
 * Workout / drill categories and drill kinds are optional fields on existing rows (no index needed) and are inferred
 * for older rows at read time, so nothing on the phone has to be migrated in place.
 */
export const V2_STORES: Record<string, string> = {
  liftSets: 'id, workoutId, drillEntryId, date',
};

/**
 * v3 (phase 2, 30 Dec 2026): Recovery (sleep log, recovery routine check-ins) and Fuel (meal log, daily water).
 * ADDITIVE ONLY: four new tables, no existing table or index changes, no data rewrite, no upgrade() needed.
 */
export const V3_STORES: Record<string, string> = {
  sleepLogs: 'id, date',
  recoveryCheckins: 'id, date',
  meals: 'id, date',
  waterLogs: 'id, date',
};

/**
 * v4 (premium v3 redesign, 30 Dec 2026): Game log + turnover tags, pre/post game check-ins, film clips,
 * monthly physical testing, Today's Focus goals, and Scouting Profile one-pager.
 * ADDITIVE ONLY: six new tables, no existing table or index changes, no data rewrite, no upgrade() needed.
 */
export const V4_STORES: Record<string, string> = {
  focusGoals: 'id, sortOrder',
  gameLogs: 'id, date',
  gameCheckins: 'id, gameId, date, kind',
  filmClips: 'id, gameId, date',
  physicalTests: 'id, date',
  scoutingProfile: 'id',
};

export const APP_SCHEMA: SchemaVersion[] = [
  { version: 1, stores: V1_STORES },
  { version: 2, stores: V2_STORES },
  { version: 3, stores: V3_STORES },
  { version: 4, stores: V4_STORES },
];

/**
 * TEST-ONLY additive version used to prove "app updates preserve data" end-to-end.
 * It is included only in a build made with VITE_BHQ_TEST_SCHEMA_BUMP=1 (never shipped).
 */
export const TEST_BUMP_VERSION: SchemaVersion = {
  version: 5,
  stores: { migrationProbe: 'id' },
  upgrade: async (tx) => {
    await tx.table('migrationProbe').put({ id: 'probe', note: 'v5 additive migration ran', at: new Date().toISOString() });
  },
};

/** Primary key field of each table (for canonical sorting in backups). */
export function primaryKeyOf(stores: Record<string, string | null>, table: string): string {
  const def = stores[table];
  if (!def) return 'id';
  return def.split(',')[0]!.trim().replace(/^\+\+|^&/, '');
}

export function mergedStores(versions: SchemaVersion[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of [...versions].sort((a, b) => a.version - b.version)) {
    for (const [t, d] of Object.entries(v.stores)) {
      if (d === null) delete out[t];
      else out[t] = d;
    }
  }
  return out;
}
