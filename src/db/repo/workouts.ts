import type { Table } from 'dexie';
import { isLocalDate, todayLocal, weekStartOf } from '../../domain/dates';
import { newId, nowIso } from '../../domain/ids';
import type { ShotCategory } from '../../domain/types';
import { MAX_SET_SIZE, MIN_SET_SIZE } from '../../domain/types';
import {
  DRILL_KINDS, LIFT_LIMITS, STAT_FIELDS, STAT_MAX, STAT_MIN, inferWorkoutCategory, isWorkoutCategory,
  type Activity, type ActivityStatus, type ActivityStep, type Drill, type DrillEntry, type DrillShape, type StatField, type TemplateNode, type Workout, type WorkoutCategory, type WorkoutTemplate,
} from '../../domain/workouts';
import { checkLiftTarget } from '../../domain/lifts';
import type { BhqDb } from '../db';
import { ValidationError } from '../errors';
import { saveTracker } from '../saveTracker';

type T<X> = Table<X, string>;
const t = (db: BhqDb) => ({
  drills: db.table('drills') as T<Drill>,
  templates: db.table('workoutTemplates') as T<WorkoutTemplate>,
  workouts: db.table('workouts') as T<Workout>,
  entries: db.table('drillEntries') as T<DrillEntry>,
  activities: db.table('activities') as T<Activity>,
});

export const WORKOUT_ACTIVITY_TYPE = 'sys-act-workout';

function base() {
  const ts = nowIso();
  return { id: newId(), createdAt: ts, updatedAt: ts, deletedAt: null, deleteBatchId: null };
}
function checkName(name: string, what: string): string {
  const n = name.trim();
  if (!n) throw new ValidationError(`${what} needs a name.`);
  if (n.length > 120) throw new ValidationError(`${what} name is too long.`);
  return n;
}
function checkSetSize(n: number): number {
  if (!Number.isInteger(n) || n < MIN_SET_SIZE || n > MAX_SET_SIZE) throw new ValidationError(`Set size must be a whole number from ${MIN_SET_SIZE} to ${MAX_SET_SIZE}.`);
  return n;
}

/**
 * Validate + normalise the FSE-5 drill fields (kind / group / lift / minutes). Older records have none of them and pass unchanged.
 * Rules: a gym lift has no shot category and needs a lift target; a shooting drill needs a shot category.
 */
export function checkShape<T extends DrillShape>(n: T, shotCategory: ShotCategory | null): T {
  if (n.kind !== undefined && !(DRILL_KINDS as readonly string[]).includes(n.kind)) throw new ValidationError(`Unknown drill type ${String(n.kind)}`);
  if (n.group !== undefined && !isWorkoutCategory(n.group)) throw new ValidationError(`Unknown category ${String(n.group)}`);
  const kind = n.kind ?? (shotCategory ? 'shooting' : 'skill');
  if (kind === 'lift') {
    if (shotCategory) throw new ValidationError('A gym lift cannot also be a shooting drill.');
    if (!n.lift) throw new ValidationError('Add sets and reps for the gym lift.');
    const e = checkLiftTarget(n.lift);
    if (e) throw new ValidationError(e);
  }
  if (kind === 'shooting' && !shotCategory) throw new ValidationError('Pick a shot type for the shooting drill (3PT, mid-range, finishing or free throws).');
  if (n.targetMinutes !== undefined && n.targetMinutes !== null && (!Number.isInteger(n.targetMinutes) || n.targetMinutes < 1 || n.targetMinutes > LIFT_LIMITS.maxMinutes)) {
    throw new ValidationError(`Minutes must be a whole number from 1 to ${LIFT_LIMITS.maxMinutes}.`);
  }
  return n;
}
function checkTargetMinutes(m: number | null | undefined): void {
  if (m !== undefined && m !== null && (!Number.isInteger(m) || m < 1 || m > 600)) throw new ValidationError('Target duration must be 1–600 minutes.');
}

// ---------- Drill library ----------
export function addDrill(db: BhqDb, input: { name: string; category: ShotCategory | null; setSize?: number; description?: string; statFields?: StatField[] } & DrillShape, tracker = saveTracker): Promise<Drill> {
  return tracker.track((async () => {
    const shape = checkShape({ kind: input.kind, group: input.group, lift: input.lift, targetMinutes: input.targetMinutes }, input.category);
    const extra = Object.fromEntries(Object.entries(shape).filter(([, v]) => v !== undefined));
    const d: Drill = { ...base(), name: checkName(input.name, 'Drill'), category: input.category, setSize: checkSetSize(input.setSize ?? 10), description: input.description ?? '', tags: [], statFields: input.statFields ?? [], ...extra };
    await t(db).drills.add(d);
    return d;
  })());
}
export function updateDrill(db: BhqDb, id: string, patch: Partial<Pick<Drill, 'name' | 'category' | 'setSize' | 'description' | 'statFields' | 'kind' | 'group' | 'lift' | 'targetMinutes'>>, tracker = saveTracker): Promise<void> {
  return tracker.track(db.transaction('rw', t(db).drills, async () => {
    const cur = await t(db).drills.get(id);
    if (!cur) throw new ValidationError('Drill not found');
    const next = { ...cur, ...patch, updatedAt: nowIso() };
    next.name = checkName(next.name, 'Drill');
    checkSetSize(next.setSize);
    checkShape(next, next.category);
    await t(db).drills.put(next);
  }));
}
export function setDrillDeleted(db: BhqDb, id: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  return tracker.track(db.transaction('rw', t(db).drills, async () => {
    const cur = await t(db).drills.get(id);
    if (cur) await t(db).drills.put({ ...cur, deletedAt: deleted ? nowIso() : null, updatedAt: nowIso() });
  }));
}

/** Permanently remove a drill from the library. Safe because templates, workouts and logged drill entries keep their own copies and never join this table. */
export function deleteDrillPermanently(db: BhqDb, id: string, tracker = saveTracker): Promise<void> {
  return tracker.track(db.transaction('rw', t(db).drills, async () => {
    await t(db).drills.delete(id);
  }));
}

// ---------- Templates ----------
export function validateNodes(nodes: TemplateNode[]): TemplateNode[] {
  const keys = new Set(nodes.map((n) => n.key));
  for (const n of nodes) {
    checkName(n.name, 'Each drill');
    checkSetSize(n.setSize);
    checkShape(n, n.category);
    if (n.parentKey && !keys.has(n.parentKey)) throw new ValidationError('A sub-drill lost its parent drill.');
    for (const f of n.statFields ?? []) if (!STAT_FIELDS.includes(f)) throw new ValidationError(`Unknown stat field ${f}`);
    if (n.parentKey) {
      const parent = nodes.find((p) => p.key === n.parentKey)!;
      if (parent.parentKey) throw new ValidationError('Sub-drills can only go one level deep.');
    }
  }
  return nodes;
}

export function createTemplate(db: BhqDb, name = 'New workout', tracker = saveTracker, category?: WorkoutCategory): Promise<WorkoutTemplate> {
  return tracker.track((async () => {
    if (category !== undefined && !isWorkoutCategory(category)) throw new ValidationError('Unknown workout category');
    const tpl: WorkoutTemplate = { ...base(), name: checkName(name, 'Workout'), description: '', version: 1, nodes: [], ...(category ? { category } : {}) };
    await t(db).templates.add(tpl);
    return tpl;
  })());
}

/** Save the whole template (atomic). Bumps version. Never touches scheduled workouts. */
export function saveTemplate(db: BhqDb, id: string, patch: Partial<Pick<WorkoutTemplate, 'name' | 'description' | 'nodes' | 'category' | 'targetMinutes'>>, tracker = saveTracker): Promise<WorkoutTemplate> {
  return tracker.track(db.transaction('rw', t(db).templates, async () => {
    const cur = await t(db).templates.get(id);
    if (!cur) throw new ValidationError('Workout not found');
    const next: WorkoutTemplate = { ...cur, ...patch, version: cur.version + 1, updatedAt: nowIso() };
    next.name = checkName(next.name, 'Workout');
    if (next.category !== undefined && !isWorkoutCategory(next.category)) throw new ValidationError('Unknown workout category');
    checkTargetMinutes(next.targetMinutes);
    if ((next.description ?? '').length > 500) throw new ValidationError('Focus / notes is too long (max 500 characters).');
    validateNodes(next.nodes);
    await t(db).templates.put(next);
    return next;
  }));
}

export function duplicateTemplate(db: BhqDb, id: string, tracker = saveTracker): Promise<WorkoutTemplate> {
  return tracker.track(db.transaction('rw', t(db).templates, async () => {
    const cur = await t(db).templates.get(id);
    if (!cur) throw new ValidationError('Workout not found');
    const remap = new Map(cur.nodes.map((n) => [n.key, newId()]));
    const copy: WorkoutTemplate = {
      ...cur, ...base(), name: `${cur.name} (copy)`.slice(0, 120), version: 1,
      nodes: cur.nodes.map((n) => ({ ...n, key: remap.get(n.key)!, parentKey: n.parentKey ? remap.get(n.parentKey)! : null })),
    };
    await t(db).templates.add(copy);
    return copy;
  }));
}

export function setTemplateDeleted(db: BhqDb, id: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  return tracker.track(db.transaction('rw', t(db).templates, async () => {
    const cur = await t(db).templates.get(id);
    if (cur) await t(db).templates.put({ ...cur, deletedAt: deleted ? nowIso() : null, updatedAt: nowIso() });
  }));
}

// ---------- Scheduling ----------
export interface ScheduleInput { templateId: string; date: string; plannedStartMin: number | null; plannedDurationMin: number | null }

/** Copy a template into a NEW workout + drill entries + schedule activity (one transaction). */
export function scheduleTemplate(db: BhqDb, input: ScheduleInput, tracker = saveTracker): Promise<{ activity: Activity; workout: Workout; entries: DrillEntry[] }> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', [tb.templates, tb.workouts, tb.entries, tb.activities], async () => {
    if (!isLocalDate(input.date)) throw new ValidationError('Pick a valid date.');
    if (input.plannedStartMin !== null && (!Number.isInteger(input.plannedStartMin) || input.plannedStartMin < 0 || input.plannedStartMin > 1439)) throw new ValidationError('Start time is not valid.');
    if (input.plannedDurationMin !== null && (!Number.isInteger(input.plannedDurationMin) || input.plannedDurationMin < 1 || input.plannedDurationMin > 1440)) throw new ValidationError('Duration must be 1–1440 minutes.');
    const tpl = await tb.templates.get(input.templateId);
    if (!tpl || tpl.deletedAt) throw new ValidationError('Workout not found');
    const activityId = newId();
    const workout: Workout = {
      ...base(), date: input.date, title: tpl.name, activityId, status: 'planned', completedAt: null, notes: '',
      templateId: tpl.id, templateName: tpl.name, templateVersion: tpl.version,
      category: inferWorkoutCategory(tpl.category, tpl.nodes),
    };
    const idMap = new Map(tpl.nodes.map((n) => [n.key, newId()]));
    const entries: DrillEntry[] = tpl.nodes.map((n) => ({
      ...base(), id: idMap.get(n.key)!, workoutId: workout.id, parentId: n.parentKey ? idMap.get(n.parentKey)! : null, sortOrder: n.sortOrder,
      name: n.name, drillId: n.drillId, completed: false, completedAt: null, notes: n.notes ?? '',
      tracksShooting: n.category !== null, defaultCategory: n.category, targetAttempts: n.setSize,
      statFields: [...(n.statFields ?? [])], statValues: {},
      ...(n.kind ? { kind: n.kind } : {}), ...(n.group ? { group: n.group } : {}),
      ...(n.lift ? { lift: { ...n.lift } } : {}), ...(n.targetMinutes ? { targetMinutes: n.targetMinutes } : {}),
    }));
    const sameDay = await tb.activities.where('date').equals(input.date).toArray();
    const activity: Activity = {
      ...base(), id: activityId, weekStart: weekStartOf(input.date), date: input.date, typeId: WORKOUT_ACTIVITY_TYPE, title: tpl.name,
      plannedStartMin: input.plannedStartMin, plannedDurationMin: input.plannedDurationMin, status: 'planned', completedAt: null,
      notes: '', sortOrder: (input.plannedStartMin ?? 1440) * 1000 + sameDay.length, workoutId: workout.id, rescheduledFromDate: null,
    };
    await tb.workouts.add(workout);
    if (entries.length) await tb.entries.bulkAdd(entries);
    await tb.activities.add(activity);
    return { activity, workout, entries };
  }));
}

export function setDrillCompleted(db: BhqDb, entryId: string, completed: boolean, tracker = saveTracker): Promise<void> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.entries, async () => {
    const cur = await tb.entries.get(entryId);
    if (!cur) throw new ValidationError('Drill not found');
    const ts = nowIso();
    const kids = (await tb.entries.where('parentId').equals(entryId).toArray()).filter((k) => !k.deletedAt);
    // Ticking a parent ticks all its sub-drills (and unticking unticks them).
    for (const e of [cur, ...kids]) await tb.entries.put({ ...e, completed, completedAt: completed ? ts : null, updatedAt: ts });
  }));
}

/** Mark the scheduled activity (and its workout) completed / planned / skipped. Always manual. */
export function setActivityStatus(db: BhqDb, activityId: string, status: ActivityStatus, tracker = saveTracker): Promise<void> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.activities, tb.workouts, async () => {
    const a = await tb.activities.get(activityId);
    if (!a) throw new ValidationError('Activity not found');
    const ts = nowIso();
    await tb.activities.put({ ...a, status, completedAt: status === 'completed' ? ts : null, updatedAt: ts });
    if (a.workoutId) {
      const w = await tb.workouts.get(a.workoutId);
      if (w) await tb.workouts.put({ ...w, status: status === 'completed' ? 'completed' : 'planned', completedAt: status === 'completed' ? ts : null, updatedAt: ts });
    }
  }));
}

export function setActivityDeleted(db: BhqDb, activityId: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.activities, async () => {
    const a = await tb.activities.get(activityId);
    if (a) await tb.activities.put({ ...a, deletedAt: deleted ? nowIso() : null, updatedAt: nowIso() });
  }));
}

export const workoutTables = t;

/** Per-drill default set size (shots per spot). */
export function setDrillEntrySetSize(db: BhqDb, entryId: string, setSize: number, tracker = saveTracker): Promise<void> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.entries, async () => {
    const cur = await tb.entries.get(entryId);
    if (!cur) throw new ValidationError('Drill not found');
    await tb.entries.put({ ...cur, targetAttempts: checkSetSize(setSize), updatedAt: nowIso() });
  }));
}

/* Logging shots no longer ticks a drill by itself (11 Dec): one tap is not a finished drill. Ticking is explicit: the checkbox, or "Done with this drill" in the tracker. */

// ---------- Editing scheduled / past workout instances ----------
export type DrillEntryPatch = Partial<Pick<DrillEntry, 'name' | 'notes' | 'defaultCategory' | 'targetAttempts' | 'statFields' | 'sortOrder' | 'kind' | 'group' | 'lift' | 'targetMinutes'>> & {
  statValues?: Partial<Record<StatField, number | null>>;
};

/** Edit one drill/sub-drill of a workout instance (any date, incl. past). Past edits keep a before-image. */
export function updateDrillEntry(db: BhqDb, id: string, patch: DrillEntryPatch, tracker = saveTracker, today = todayLocal()): Promise<DrillEntry> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', [tb.entries, tb.workouts, db.editLog], async () => {
    const cur = await tb.entries.get(id);
    if (!cur) throw new ValidationError('Drill not found');
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as DrillEntryPatch; // undefined = "not changed"
    const next: DrillEntry = { ...cur, ...defined, statValues: { ...(cur.statValues ?? {}), ...(patch.statValues ?? {}) }, updatedAt: nowIso() };
    next.name = checkName(next.name, 'Drill');
    checkSetSize(next.targetAttempts);
    checkShape(next, next.defaultCategory);
    next.tracksShooting = next.defaultCategory !== null;
    for (const [f, v] of Object.entries(next.statValues ?? {})) {
      const field = f as StatField;
      if (!STAT_FIELDS.includes(field)) throw new ValidationError(`Unknown stat ${f}`);
      if (v !== null && v !== undefined && (!Number.isInteger(v) || v < STAT_MIN[field] || v > STAT_MAX[field])) throw new ValidationError(`${f} must be a whole number between ${STAT_MIN[field]} and ${STAT_MAX[field]}.`);
    }
    const w = await tb.workouts.get(cur.workoutId);
    if (w && w.date < today) await db.editLog.add({ id: newId(), at: nowIso(), entity: 'drillEntry', entityId: id, op: 'update', before: cur });
    await tb.entries.put(next);
    return next;
  }));
}

/** Add a drill (or sub-drill when parentId is set) to an existing workout instance. */
export function addDrillEntry(db: BhqDb, workoutId: string, input: { name: string; parentId?: string | null; category: ShotCategory | null; setSize?: number; statFields?: StatField[] } & DrillShape, tracker = saveTracker): Promise<DrillEntry> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.entries, tb.workouts, async () => {
    if (!(await tb.workouts.get(workoutId))) throw new ValidationError('Workout not found');
    const siblings = (await tb.entries.where('workoutId').equals(workoutId).toArray()).filter((e) => (e.parentId ?? null) === (input.parentId ?? null) && !e.deletedAt);
    if (input.parentId) {
      const parent = await tb.entries.get(input.parentId);
      if (!parent || parent.parentId) throw new ValidationError('Sub-drills can only go one level deep.');
    }
    const e: DrillEntry = {
      ...base(), workoutId, parentId: input.parentId ?? null, sortOrder: Math.max(0, ...siblings.map((x) => x.sortOrder)) + 10,
      name: checkName(input.name, 'Drill'), drillId: null, completed: false, completedAt: null, notes: '',
      tracksShooting: input.category !== null, defaultCategory: input.category, targetAttempts: checkSetSize(input.setSize ?? 10),
      statFields: input.statFields ?? [], statValues: {},
      ...(input.kind ? { kind: input.kind } : {}), ...(input.group ? { group: input.group } : {}),
      ...(input.lift ? { lift: { ...input.lift } } : {}), ...(input.targetMinutes ? { targetMinutes: input.targetMinutes } : {}),
    };
    checkShape(e, e.defaultCategory);
    await tb.entries.add(e);
    return e;
  }));
}

/** Soft delete (with its sub-drills, one batch) so Undo/Trash can bring it back. Logged shots are kept. */
export function setDrillEntryDeleted(db: BhqDb, id: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.entries, async () => {
    const cur = await tb.entries.get(id);
    if (!cur) return;
    const ts = nowIso();
    const batch = deleted ? newId() : null;
    const kids = await tb.entries.where('parentId').equals(id).toArray();
    for (const e of [cur, ...kids]) {
      if (!deleted && e.id !== id && e.deleteBatchId !== cur.deleteBatchId) continue;
      await tb.entries.put({ ...e, deletedAt: deleted ? ts : null, deleteBatchId: batch, updatedAt: ts });
    }
  }));
}

/** Move a drill up/down among its siblings (swap sortOrder). */
export function moveDrillEntry(db: BhqDb, id: string, dir: -1 | 1, tracker = saveTracker): Promise<void> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.entries, async () => {
    const cur = await tb.entries.get(id);
    if (!cur) return;
    const sibs = (await tb.entries.where('workoutId').equals(cur.workoutId).toArray())
      .filter((e) => (e.parentId ?? null) === (cur.parentId ?? null) && !e.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder);
    const i = sibs.findIndex((e) => e.id === id);
    const other = sibs[i + dir];
    if (!other) return;
    const ts = nowIso();
    await tb.entries.put({ ...cur, sortOrder: other.sortOrder, updatedAt: ts });
    await tb.entries.put({ ...other, sortOrder: cur.sortOrder, updatedAt: ts });
  }));
}

/** Edit a scheduled activity: title, date (reschedule, moves its workout and logged shots too), time, duration, notes. */
function sanitizeSteps(steps: ActivityStep[] | undefined): ActivityStep[] | undefined {
  if (steps === undefined) return undefined;
  const clean = steps.map((s) => ({ id: s.id || newId(), title: s.title.trim(), done: !!s.done })).filter((s) => s.title.length > 0);
  if (clean.length > 50) throw new ValidationError('Too many steps (max 50).');
  for (const s of clean) if (s.title.length > 120) throw new ValidationError('Each step must be 120 characters or fewer.');
  return clean;
}

export function updateActivity(db: BhqDb, id: string, patch: Partial<Pick<Activity, 'title' | 'date' | 'plannedStartMin' | 'plannedDurationMin' | 'notes' | 'steps' | 'effort'>>, tracker = saveTracker): Promise<Activity> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', [tb.activities, tb.workouts, db.shotEntries, db.liftSets], async () => {
    const cur = await tb.activities.get(id);
    if (!cur) throw new ValidationError('Activity not found');
    const cleanSteps = patch.steps !== undefined ? sanitizeSteps(patch.steps) : cur.steps;
    const next: Activity = { ...cur, ...patch, ...(cleanSteps !== undefined ? { steps: cleanSteps } : {}), updatedAt: nowIso() };
    next.title = checkName(next.title, 'Activity');
    if (!isLocalDate(next.date)) throw new ValidationError('Pick a valid date.');
    if (next.plannedStartMin !== null && (!Number.isInteger(next.plannedStartMin) || next.plannedStartMin < 0 || next.plannedStartMin > 1439)) throw new ValidationError('Start time is not valid.');
    if (next.plannedDurationMin !== null && (!Number.isInteger(next.plannedDurationMin) || next.plannedDurationMin < 1 || next.plannedDurationMin > 1440)) throw new ValidationError('Duration must be 1–1440 minutes.');
    next.weekStart = weekStartOf(next.date);
    if (next.date !== cur.date) {
      next.rescheduledFromDate = cur.rescheduledFromDate ?? cur.date;
      if (cur.workoutId) {
        const w = await tb.workouts.get(cur.workoutId);
        if (w) await tb.workouts.put({ ...w, date: next.date, title: next.title, updatedAt: nowIso() });
        const shots = await db.shotEntries.where('workoutId').equals(cur.workoutId).toArray();
        for (const s of shots) await db.shotEntries.put({ ...s, date: next.date, updatedAt: nowIso() });
        const lifts = await db.liftSets.where('workoutId').equals(cur.workoutId).toArray();
        for (const l of lifts) await db.liftSets.put({ ...l, date: next.date, updatedAt: nowIso() });
      }
    } else if (cur.workoutId && patch.title) {
      const w = await tb.workouts.get(cur.workoutId);
      if (w) await tb.workouts.put({ ...w, title: next.title, updatedAt: nowIso() });
    }
    await tb.activities.put(next);
    return next;
  }));
}

/** Add a non-workout activity (school, team practice, rest day…). */
export function addActivity(db: BhqDb, input: { title: string; typeId: string; date: string; plannedStartMin: number | null; plannedDurationMin: number | null; steps?: ActivityStep[] }, tracker = saveTracker): Promise<Activity> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.activities, async () => {
    if (!isLocalDate(input.date)) throw new ValidationError('Pick a valid date.');
    const steps = sanitizeSteps(input.steps);
    const a: Activity = {
      ...base(), weekStart: weekStartOf(input.date), date: input.date, typeId: input.typeId, title: checkName(input.title, 'Activity'),
      plannedStartMin: input.plannedStartMin, plannedDurationMin: input.plannedDurationMin, status: 'planned', completedAt: null, notes: '',
      sortOrder: (input.plannedStartMin ?? 1440) * 1000, workoutId: null, rescheduledFromDate: null,
      ...(steps && steps.length ? { steps } : {}),
    };
    await tb.activities.add(a);
    return a;
  }));
}

/** Toggle one checklist step inside an activity. Ticking all steps marks the activity completed; unticking reverts completed to planned. */
export function toggleActivityStep(db: BhqDb, activityId: string, stepId: string, tracker = saveTracker): Promise<Activity> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.activities, async () => {
    const cur = await tb.activities.get(activityId);
    if (!cur) throw new ValidationError('Activity not found');
    const steps = (cur.steps ?? []).map((s) => (s.id === stepId ? { ...s, done: !s.done } : s));
    const allDone = steps.length > 0 && steps.every((s) => s.done);
    const ts = nowIso();
    const status: ActivityStatus = allDone ? 'completed' : cur.status === 'completed' ? 'planned' : cur.status;
    const next: Activity = { ...cur, steps, status, completedAt: status === 'completed' ? (cur.completedAt ?? ts) : null, updatedAt: ts };
    await tb.activities.put(next);
    return next;
  }));
}

/** Append a checklist step to an existing activity. */
export function addActivityStep(db: BhqDb, activityId: string, title: string, tracker = saveTracker): Promise<Activity> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.activities, async () => {
    const cur = await tb.activities.get(activityId);
    if (!cur) throw new ValidationError('Activity not found');
    const clean = checkName(title, 'Step');
    const steps = sanitizeSteps([...(cur.steps ?? []), { id: newId(), title: clean, done: false }])!;
    const ts = nowIso();
    const status: ActivityStatus = cur.status === 'completed' ? 'planned' : cur.status;
    const next: Activity = { ...cur, steps, status, completedAt: null, updatedAt: ts };
    await tb.activities.put(next);
    return next;
  }));
}

/** Remove a checklist step from an existing activity. */
export function removeActivityStep(db: BhqDb, activityId: string, stepId: string, tracker = saveTracker): Promise<Activity> {
  const tb = t(db);
  return tracker.track(db.transaction('rw', tb.activities, async () => {
    const cur = await tb.activities.get(activityId);
    if (!cur) throw new ValidationError('Activity not found');
    const steps = (cur.steps ?? []).filter((s) => s.id !== stepId);
    const ts = nowIso();
    const allDone = steps.length > 0 && steps.every((s) => s.done);
    const status: ActivityStatus = allDone ? 'completed' : cur.status;
    const next: Activity = { ...cur, steps, status, completedAt: status === 'completed' ? (cur.completedAt ?? ts) : null, updatedAt: ts };
    await tb.activities.put(next);
    return next;
  }));
}
