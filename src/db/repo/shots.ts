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
  hand?: 'R' | 'L' | null;
  takeoff?: '1-foot' | '2-foot' | null;
  tired?: boolean | null;
  shotStyle?: 'catch-shoot' | 'off-dribble' | 'off-movement' | null;
  note?: string;
  workoutId?: string | null;
  drillEntryId?: string | null;
}

export function assertValid(row: ShotEntry): ShotEntry {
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
    ...(input.category !== 'ft' && input.contested != null ? { contested: input.contested } : {}),
    ...(input.hand != null ? { hand: input.hand } : {}),
    ...(input.takeoff != null ? { takeoff: input.takeoff } : {}),
    ...(input.tired != null ? { tired: input.tired } : {}),
    ...(input.shotStyle != null ? { shotStyle: input.shotStyle } : {}),
  });
}

/**
 * Identity of a "keyed" shot row: ONE ShotEntry per
 * (date, context, workout, drill entry, category, location, shot type, contested).
 * New sets/taps for the same key are ADDED to that row (totals stay sum-of-rows).
 */
export interface ShotKey {
  date: string;
  context: ShotContext;
  workoutId: string | null;
  drillEntryId: string | null;
  category: ShotCategory;
  locationId: string | null;
  shotTypeId: string | null;
  contested: boolean | null;
  hand?: 'R' | 'L' | null;
  takeoff?: '1-foot' | '2-foot' | null;
  tired?: boolean | null;
  shotStyle?: 'catch-shoot' | 'off-dribble' | 'off-movement' | null;
}

export function keyOf(r: Pick<ShotEntry, 'date' | 'context' | 'workoutId' | 'drillEntryId' | 'category' | 'locationId' | 'shotTypeId' | 'contested' | 'hand' | 'takeoff' | 'tired' | 'shotStyle'>): ShotKey {
  return {
    date: r.date, context: r.context, workoutId: r.workoutId ?? null, drillEntryId: r.drillEntryId ?? null, category: r.category,
    locationId: r.locationId ?? null, shotTypeId: r.shotTypeId ?? null, contested: r.category !== 'ft' ? (r.contested ?? null) : null,
    hand: r.hand ?? null, takeoff: r.takeoff ?? null, tired: r.tired ?? null, shotStyle: r.shotStyle ?? null,
  };
}

export function sameKey(a: ShotKey, b: ShotKey): boolean {
  return a.date === b.date && a.context === b.context && a.workoutId === b.workoutId && a.drillEntryId === b.drillEntryId &&
    a.category === b.category && a.locationId === b.locationId && a.shotTypeId === b.shotTypeId && a.contested === b.contested &&
    (a.hand ?? null) === (b.hand ?? null) && (a.takeoff ?? null) === (b.takeoff ?? null) &&
    (a.tired ?? null) === (b.tired ?? null) && (a.shotStyle ?? null) === (b.shotStyle ?? null);
}

/** Must run inside a transaction that includes shotEntries. */
export async function findKeyed(db: BhqDb, key: ShotKey): Promise<ShotEntry | undefined> {
  const rows = await db.shotEntries.where('date').equals(key.date).toArray();
  return rows.find((r) => !r.deletedAt && sameKey(keyOf(r), key));
}

/**
 * Add makes/attempts to the keyed row (create it if missing) in ONE committed transaction.
 * Returns the row before (null if created) and after — used for Undo.
 */
export async function mergeIntoKeyed(
  db: BhqDb, key: ShotKey, addMakes: number, addAttempts: number, today = todayLocal(), note?: string,
): Promise<{ before: ShotEntry | null; after: ShotEntry }> {
  return db.transaction('rw', db.shotEntries, db.editLog, async () => {
    const cur = await findKeyed(db, key);
    if (!cur) {
      const row = buildShot({ ...key, makes: addMakes, attempts: addAttempts, ...(note ? { note } : {}) });
      await db.shotEntries.add(row);
      return { before: null, after: row };
    }
    const c = validateCounts(cur.makes + addMakes, cur.attempts + addAttempts);
    if (!c.ok) throw new ValidationError(c.error);
    const mergedNote = note ? (cur.note ? `${cur.note}\n${note}` : note) : cur.note;
    const next: ShotEntry = assertValid({ ...cur, makes: c.makes, attempts: c.attempts, updatedAt: nowIso(), ...(mergedNote ? { note: mergedNote } : {}) });
    if (cur.date < today) await db.editLog.add({ id: newId(), at: nowIso(), entity: 'shotEntry', entityId: cur.id, op: 'update', before: cur });
    await db.shotEntries.put(next);
    return { before: cur, after: next };
  });
}

/** Log a set: validated, then merged into the keyed row for its key. */
export function addShot(db: BhqDb, input: NewShotInput, tracker = saveTracker): Promise<ShotEntry> {
  let probe: ShotEntry;
  try {
    probe = buildShot(input);
  } catch (e) {
    return tracker.track(Promise.reject(e));
  }
  return tracker.track(mergeIntoKeyed(db, keyOf(probe), probe.makes, probe.attempts, todayLocal(), probe.note).then((r) => r.after));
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
      if (next.category === 'ft') delete next.contested;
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
