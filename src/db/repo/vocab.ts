import { newId, nowIso } from '../../domain/ids';
import type { ShotCategory, ShotLocation, ShotType } from '../../domain/types';
import { shotLocationSchema, vocabSchema } from '../../domain/validation';
import type { BhqDb } from '../db';
import { ValidationError } from '../errors';
import { saveTracker } from '../saveTracker';
import { LOCATION_SEEDS, SEED_VERSION, SHOT_TYPE_SEEDS } from '../seeds';
import { getSettings } from './settings';

/** Insert missing default vocabulary once per SEED_VERSION. Never overwrites edits or archived rows. */
export async function seedDefaults(db: BhqDb): Promise<boolean> {
  return db.transaction('rw', db.settings, db.shotLocations, db.shotTypes, async () => {
    const s = await getSettings(db);
    if (s.seedVersion >= SEED_VERSION) return false;
    const t = nowIso();
    const locs: ShotLocation[] = LOCATION_SEEDS.map((l, i) => ({
      id: l.id, name: l.name, sortOrder: (i + 1) * 10, isSeed: true, courtX: l.x, courtY: l.y, defaultCategory: l.category,
      createdAt: t, updatedAt: t, deletedAt: null,
    }));
    const types: ShotType[] = SHOT_TYPE_SEEDS.map((v, i) => ({
      id: v.id, name: v.name, sortOrder: (i + 1) * 10, isSeed: true, createdAt: t, updatedAt: t, deletedAt: null,
    }));
    const haveL = new Set((await db.shotLocations.bulkGet(locs.map((l) => l.id))).filter(Boolean).map((l) => l!.id));
    const haveT = new Set((await db.shotTypes.bulkGet(types.map((l) => l.id))).filter(Boolean).map((l) => l!.id));
    await db.shotLocations.bulkAdd(locs.filter((l) => !haveL.has(l.id)));
    await db.shotTypes.bulkAdd(types.filter((l) => !haveT.has(l.id)));
    await db.settings.put({ key: 'app', value: { ...s, seedVersion: SEED_VERSION } });
    return true;
  });
}

type VocabTable = 'shotLocations' | 'shotTypes';

function check<T>(schema: { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }, v: T): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new ValidationError(r.error?.issues[0]?.message ?? 'Invalid');
  return v;
}

export function addLocation(
  db: BhqDb,
  input: { name: string; defaultCategory: ShotCategory | null; courtX?: number | null; courtY?: number | null },
  tracker = saveTracker,
): Promise<ShotLocation> {
  return tracker.track(
    (async () => {
      const t = nowIso();
      const max = (await db.shotLocations.orderBy('sortOrder').last())?.sortOrder ?? 0;
      const row = check(shotLocationSchema, {
        id: newId(), name: input.name.trim(), sortOrder: max + 10, isSeed: false,
        defaultCategory: input.defaultCategory, courtX: input.courtX ?? null, courtY: input.courtY ?? null,
        createdAt: t, updatedAt: t, deletedAt: null,
      } as ShotLocation);
      await db.shotLocations.add(row);
      return row;
    })(),
  );
}

export function addShotType(db: BhqDb, name: string, tracker = saveTracker): Promise<ShotType> {
  return tracker.track(
    (async () => {
      const t = nowIso();
      const max = (await db.shotTypes.orderBy('sortOrder').last())?.sortOrder ?? 0;
      const row = check(vocabSchema, { id: newId(), name: name.trim(), sortOrder: max + 10, isSeed: false, createdAt: t, updatedAt: t, deletedAt: null } as ShotType);
      await db.shotTypes.add(row);
      return row;
    })(),
  );
}

export function updateVocab(
  db: BhqDb,
  table: VocabTable,
  id: string,
  patch: Partial<Pick<ShotLocation, 'name' | 'courtX' | 'courtY' | 'defaultCategory' | 'sortOrder'>>,
  tracker = saveTracker,
): Promise<void> {
  return tracker.track(
    db.transaction('rw', db.table(table), async () => {
      const cur = await db.table(table).get(id);
      if (!cur) throw new ValidationError('Item not found');
      const next = { ...cur, ...patch, name: (patch.name ?? cur.name).trim(), updatedAt: nowIso() };
      check(table === 'shotLocations' ? shotLocationSchema : vocabSchema, next);
      await db.table(table).put(next);
    }),
  );
}

/** Archive = soft delete. Old shots keep their location id and still show its name. */
export function setVocabArchived(db: BhqDb, table: VocabTable, id: string, archived: boolean, tracker = saveTracker): Promise<void> {
  return tracker.track(
    db.transaction('rw', db.table(table), async () => {
      const cur = await db.table(table).get(id);
      if (!cur) throw new ValidationError('Item not found');
      const t = nowIso();
      await db.table(table).put({ ...cur, deletedAt: archived ? t : null, updatedAt: t });
    }),
  );
}
