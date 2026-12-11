import { newId, nowIso } from '../../domain/ids';
import { LIFT_LIMITS, kindOf, type DrillEntry, type Workout } from '../../domain/workouts';
import type { LiftSet } from '../../domain/lifts';
import type { BhqDb } from '../db';
import { ValidationError } from '../errors';
import { saveTracker } from '../saveTracker';

/** Gym lift sets (schema v2). Local IndexedDB only; every write goes through the save tracker (Saving… / Saved pill). */

function checkValues(reps: number | null, weightKg: number | null) {
  if (reps !== null && (!Number.isInteger(reps) || reps < 0 || reps > LIFT_LIMITS.maxReps)) throw new ValidationError(`Reps must be a whole number 0–${LIFT_LIMITS.maxReps}.`);
  if (weightKg !== null && (typeof weightKg !== 'number' || !Number.isFinite(weightKg) || weightKg < 0 || weightKg > LIFT_LIMITS.maxWeightKg)) throw new ValidationError(`Weight must be 0–${LIFT_LIMITS.maxWeightKg} kg.`);
}

export function liveSetsFor(sets: readonly LiftSet[], drillEntryId: string): LiftSet[] {
  return sets.filter((s) => s.drillEntryId === drillEntryId && !s.deletedAt).sort((a, b) => a.setIndex - b.setIndex || a.createdAt.localeCompare(b.createdAt));
}

/** Add one set to a gym-lift drill of a workout. Date / workout / exercise name come from the drill + workout. */
export function addLiftSet(db: BhqDb, input: { drillEntryId: string; reps: number | null; weightKg: number | null; done: boolean }, tracker = saveTracker): Promise<LiftSet> {
  return tracker.track(db.transaction('rw', [db.table('drillEntries'), db.table('workouts'), db.liftSets], async () => {
    const e = (await db.table('drillEntries').get(input.drillEntryId)) as DrillEntry | undefined;
    if (!e || e.deletedAt) throw new ValidationError('Drill not found');
    if (kindOf(e) !== 'lift') throw new ValidationError('This drill is not a gym lift.');
    const w = (await db.table('workouts').get(e.workoutId)) as Workout | undefined;
    if (!w) throw new ValidationError('Workout not found');
    checkValues(input.reps, input.weightKg);
    if (input.done && !(input.reps && input.reps > 0)) throw new ValidationError('Enter the reps before ticking the set.');
    const existing = await db.liftSets.where('drillEntryId').equals(e.id).toArray();
    const ts = nowIso();
    const row: LiftSet = {
      id: newId(), createdAt: ts, updatedAt: ts, deletedAt: null, deleteBatchId: null,
      workoutId: w.id, drillEntryId: e.id, date: w.date, exercise: e.name,
      setIndex: Math.max(0, ...existing.map((x) => x.setIndex)) + 1,
      reps: input.reps, weightKg: input.weightKg, done: input.done,
    };
    await db.liftSets.add(row);
    return row;
  }));
}

export function updateLiftSet(db: BhqDb, id: string, patch: Partial<Pick<LiftSet, 'reps' | 'weightKg' | 'done' | 'note'>>, tracker = saveTracker): Promise<LiftSet> {
  return tracker.track(db.transaction('rw', db.liftSets, async () => {
    const cur = await db.liftSets.get(id);
    if (!cur) throw new ValidationError('Set not found');
    const next: LiftSet = { ...cur, ...patch, updatedAt: nowIso() };
    checkValues(next.reps, next.weightKg);
    if (next.done && !(next.reps && next.reps > 0)) throw new ValidationError('Enter the reps before ticking the set.');
    await db.liftSets.put(next);
    return next;
  }));
}

/** Soft delete (Undo brings it back). */
export function setLiftSetDeleted(db: BhqDb, id: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  return tracker.track(db.transaction('rw', db.liftSets, async () => {
    const cur = await db.liftSets.get(id);
    if (cur) await db.liftSets.put({ ...cur, deletedAt: deleted ? nowIso() : null, updatedAt: nowIso() });
  }));
}
