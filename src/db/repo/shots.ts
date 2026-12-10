import { todayLocal } from '../../domain/dates';
import { newId, nowIso } from '../../domain/ids';
import type { ShotCategory, ShotContext, ShotEntry } from '../../domain/types';
import { shotEntrySchema, validateCounts } from '../../domain/validation';
import type { BhqDb } from '../db';
import { ValidationError } from '../errors';
import { saveTracker } from '../saveTracker';

export interface NewShotInput {
  date: string;
  category: ShotCategory;
  locationId: string | null;
  shotTypeId: string | null;
  makes: string | number | null;
  attempts: string | number | null;
  context?: ShotContext;
  contested?: boolean | null;
  note?: string;
  workoutId?: string | null;
  drillEntryId?: string | null;
}

function assertValid(row: ShotEntry): ShotEntry {
  const r = shotEntrySchema.safeParse(row);
  if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? 'Invalid shot entry');
  return row;
}

/** Build + validate a new row without saving (used by forms and tests). */
export function buildShot(input: NewShotInput): ShotEntry {
  const c = validateCounts(input.makes, input.attempts);
  if (!c.ok) throw new ValidationError(c.error);
  const t = nowIso();
  return assertValid({
    id: newId(),
    createdAt: t,
    updatedAt: t,
    deletedAt: null,
    deleteBatchId: null,
    context: input.context ?? 'practice',
    workoutId: input.workoutId ?? null,
    drillEntryId: input.drillEntryId ?? null,
    gameId: null,
    date: input.date,
    category: input.category,
    shotTypeId: input.shotTypeId,
    locationId: input.locationId,
    makes: c.makes,
    attempts: c.attempts,
    ...(input.note ? { note: input.note } : {}),
    ...(input.category === 'finishing' && input.contested != null ? { contested: input.contested } : {}),
  });
}

export function addShot(db: BhqDb, input: NewShotInput, tracker = saveTracker): Promise<ShotEntry> {
  let row: ShotEntry;
  try {
    row = buildShot(input);
  } catch (e) {
    return tracker.track(Promise.reject(e));
  }
  return tracker.track(db.shotEntries.add(row).then(() => row));
}

export type ShotPatch = Partial<Pick<ShotEntry, 'date' | 'category' | 'locationId' | 'shotTypeId' | 'note' | 'contested'>> & {
  makes?: string | number;
  attempts?: string | number;
};

/** Correct an existing entry. Past-dated entries get a before-image in editLog (undo/history). */
export function updateShot(db: BhqDb, id: string, patch: ShotPatch, tracker = saveTracker, today = todayLocal()): Promise<ShotEntry> {
  return tracker.track(
    db.transaction('rw', db.shotEntries, db.editLog, async () => {
      const cur = await db.shotEntries.get(id);
      if (!cur) throw new ValidationError('Entry not found');
      const c = validateCounts(patch.makes ?? cur.makes, patch.attempts ?? cur.attempts);
      if (!c.ok) throw new ValidationError(c.error);
      const { makes: _m, attempts: _a, ...rest } = patch;
      const next: ShotEntry = { ...cur, ...rest, makes: c.makes, attempts: c.attempts, updatedAt: nowIso() };
      if (next.category !== 'finishing') delete next.contested;
      assertValid(next);
      if (cur.date < today) {
        await db.editLog.add({ id: newId(), at: nowIso(), entity: 'shotEntry', entityId: id, op: 'update', before: cur });
      }
      await db.shotEntries.put(next);
      return next;
    }),
  );
}

export function softDeleteShot(db: BhqDb, id: string, tracker = saveTracker): Promise<void> {
  return tracker.track(
    db.transaction('rw', db.shotEntries, db.editLog, async () => {
      const cur = await db.shotEntries.get(id);
      if (!cur) throw new ValidationError('Entry not found');
      const t = nowIso();
      await db.editLog.add({ id: newId(), at: t, entity: 'shotEntry', entityId: id, op: 'delete', before: cur });
      await db.shotEntries.put({ ...cur, deletedAt: t, deleteBatchId: newId(), updatedAt: t });
    }),
  );
}

export function restoreShot(db: BhqDb, id: string, tracker = saveTracker): Promise<void> {
  return tracker.track(
    db.transaction('rw', db.shotEntries, db.editLog, async () => {
      const cur = await db.shotEntries.get(id);
      if (!cur) throw new ValidationError('Entry not found');
      await db.editLog.add({ id: newId(), at: nowIso(), entity: 'shotEntry', entityId: id, op: 'restore', before: cur });
      await db.shotEntries.put({ ...cur, deletedAt: null, deleteBatchId: null, updatedAt: nowIso() });
    }),
  );
}

/** Revert the most recent logged change to an entry (uses editLog before-image). */
export function revertLastEdit(db: BhqDb, id: string, tracker = saveTracker): Promise<boolean> {
  return tracker.track(
    db.transaction('rw', db.shotEntries, db.editLog, async () => {
      const logs = await db.editLog.where('[entity+entityId]').equals(['shotEntry', id]).sortBy('at');
      const last = logs[logs.length - 1];
      if (!last) return false;
      const before = assertValid(last.before as ShotEntry);
      await db.shotEntries.put({ ...before, updatedAt: nowIso() });
      await db.editLog.delete(last.id);
      return true;
    }),
  );
}

export async function shotsInRange(db: BhqDb, from: string, to: string): Promise<ShotEntry[]> {
  const rows = await db.shotEntries.where('date').between(from, to, true, true).toArray();
  return rows.filter((r) => !r.deletedAt);
}
