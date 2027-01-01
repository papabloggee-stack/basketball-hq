import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, todayLocal } from '../domain/dates';
import { aggregate, type Agg } from '../domain/stats';
import type { ShotEntry } from '../domain/types';
import { pickBackIndex, pickResumeIndex, type LeafState } from '../domain/resume';
import { inferWorkoutCategory, kindOf, orderTree, type Activity, type DrillEntry, type Workout, type WorkoutCategory } from '../domain/workouts';
import { isTouched, type LiftSet } from '../domain/lifts';
import { workoutTables } from '../db/repo/workouts';
import { useDb } from './context';

export interface WorkoutProgress {
  activity: Activity;
  workout: Workout;
  entries: DrillEntry[]; // live, tree order
  topLevel: DrillEntry[];
  doneTop: number;
  started: boolean;
  /** The drill (or sub-drill) Resume opens: see domain/resume.ts. `index` = its top-level drill number (1-based). */
  next: { entry: DrillEntry; index: number } | null;
  /** The drill you were part-way through, when Resume points at a later one (shown as "Back to …"). */
  back: { entry: DrillEntry; index: number } | null;
  agg: Agg;
  /** Live shot totals logged per top-level drill today (includes child sub-drills). */
  drillShots: Record<string, { makes: number; attempts: number }>;
  /** Workout category (explicit, else inferred from its drills) for the icon. */
  category: WorkoutCategory;
}

/** Done-ness of a drill: a parent is done when all its live children are; a leaf by its own flag. */
export function isDone(e: DrillEntry, all: DrillEntry[]): boolean {
  const kids = all.filter((k) => k.parentId === e.id);
  return kids.length ? kids.every((k) => isDone(k, all)) : e.completed;
}

/** Live drills you actually log or tick (no sub-drills of their own), in workout order. */
export function liveLeaves(rawEntries: DrillEntry[]): DrillEntry[] {
  const live = rawEntries.filter((e) => !e.deletedAt);
  return orderTree(live, (e) => e.id, (e) => e.parentId).map((x) => x.item).filter((e) => !live.some((k) => k.parentId === e.id));
}

export function progressOf(activity: Activity, workout: Workout, rawEntries: DrillEntry[], shots: ShotEntry[], lifts: readonly LiftSet[] = []): WorkoutProgress {
  const live = rawEntries.filter((e) => !e.deletedAt);
  const tree = orderTree(live, (e) => e.id, (e) => e.parentId).map((x) => x.item);
  const topLevel = tree.filter((e) => !e.parentId);
  const doneTop = topLevel.filter((e) => isDone(e, live)).length;
  const leaves = tree.filter((e) => !live.some((k) => k.parentId === e.id));
  const mine = shots.filter((s) => s.workoutId === workout.id && !s.deletedAt);
  const myLifts = lifts.filter((s) => s.workoutId === workout.id && isTouched(s));
  // A gym-lift drill counts as touched once a set is ticked or has reps (FSE-5), exactly like logged shots for a shooting drill.
  const states: LeafState[] = leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: mine.filter((s) => s.drillEntryId === l.id && s.attempts > 0).length + myLifts.filter((s) => s.drillEntryId === l.id).length }));
  const at = (i: number) => (i < 0 ? null : { entry: leaves[i]!, index: topLevel.findIndex((t) => t.id === (leaves[i]!.parentId ?? leaves[i]!.id)) + 1 });
  const nextIdx = pickResumeIndex(states);
  const drillShots: Record<string, { makes: number; attempts: number }> = {};
  for (const t of topLevel) {
    const childIds = new Set([t.id, ...live.filter((k) => k.parentId === t.id).map((k) => k.id)]);
    const a = aggregate(mine.filter((s) => s.drillEntryId !== null && childIds.has(s.drillEntryId)));
    if (a.attempts > 0) drillShots[t.id] = { makes: a.makes, attempts: a.attempts };
  }
  return {
    activity, workout, entries: tree, topLevel, doneTop, drillShots,
    started: mine.length > 0 || myLifts.length > 0 || live.some((e) => e.completed),
    next: at(nextIdx),
    back: at(pickBackIndex(states, nextIdx)),
    agg: aggregate(mine),
    category: inferWorkoutCategory(workout.category, live),
  };
}

/** Today's workouts with progress (live). */
export function useTodayWorkouts(date = todayLocal()): WorkoutProgress[] | undefined {
  const db = useDb();
  const tb = workoutTables(db);
  return useLiveQuery(async () => {
    const acts = (await tb.activities.where('date').equals(date).toArray()).filter((a) => !a.deletedAt && a.workoutId)
      .sort((a, b) => (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999));
    const out: WorkoutProgress[] = [];
    const shots = await db.shotEntries.where('date').equals(date).toArray();
    const lifts = await db.liftSets.where('date').equals(date).toArray();
    for (const a of acts) {
      const w = await tb.workouts.get(a.workoutId!);
      if (!w || w.deletedAt) continue;
      const entries = await tb.entries.where('workoutId').equals(w.id).toArray();
      out.push(progressOf(a, w, entries, shots, lifts));
    }
    return out;
  }, [date]);
}

/** Pick the workout the hero / Log sheet should point at: in progress first, else first planned. */
export function pickHero(list: WorkoutProgress[]): WorkoutProgress | null {
  const open = list.filter((w) => w.activity.status === 'planned');
  return open.find((w) => w.started && w.next) ?? open.find((w) => w.next) ?? null;
}

/** A drill that is ticked done rather than logged as shots or lifts. */
export function isCheckoff(e: DrillEntry): boolean {
  return !e.defaultCategory && kindOf(e) !== 'lift';
}

/** Where "Resume / Start" should go: the workout tracker (shots, lift sets or a check-off step). */
export function routeForEntry(e: DrillEntry | null | undefined): string {
  return e ? `/track/${e.id}` : `/schedule`;
}
export function resumeRoute(w: WorkoutProgress): string {
  // A finished session opens its first drill for review.
  return routeForEntry(w.next?.entry ?? liveLeaves(w.entries)[0]);
}

export function useNextActivity(): Activity | null | undefined {
  const db = useDb();
  const tb = workoutTables(db);
  const today = todayLocal();
  return useLiveQuery(async () => {
    const list = (await tb.activities.where('date').between(today, addDays(today, 30), true, true).toArray())
      .filter((a) => !a.deletedAt && a.status === 'planned')
      .sort((a, b) => a.date.localeCompare(b.date) || (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999));
    return list[0] ?? null;
  }, [today]);
}

export interface TodayItem {
  activity: Activity;
  workout: WorkoutProgress | null;
}

/** All live scheduled activities for a day (workouts AND non-workout activities like team practice, stretch, study), sorted by time. */
export function useTodayActivities(date = todayLocal()): TodayItem[] | undefined {
  const db = useDb();
  const tb = workoutTables(db);
  return useLiveQuery(async () => {
    const acts = (await tb.activities.where('date').equals(date).toArray())
      .filter((a) => !a.deletedAt)
      .sort((a, b) => (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999) || a.sortOrder - b.sortOrder);
    const out: TodayItem[] = [];
    const shots = await db.shotEntries.where('date').equals(date).toArray();
    const lifts = await db.liftSets.where('date').equals(date).toArray();
    for (const a of acts) {
      if (a.workoutId) {
        const w = await tb.workouts.get(a.workoutId);
        if (!w || w.deletedAt) continue;
        const entries = await tb.entries.where('workoutId').equals(w.id).toArray();
        out.push({ activity: a, workout: progressOf(a, w, entries, shots, lifts) });
      } else {
        out.push({ activity: a, workout: null });
      }
    }
    return out;
  }, [date]);
}

/** Next pending timed item today that starts after the current time. */
export function pickLaterToday(items: readonly TodayItem[], now: Date, excludeId?: string): TodayItem | null {
  const date = todayLocal(now);
  const min = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 + now.getMilliseconds() / 60000;
  const upcoming = items.filter(({ activity: a, workout: w }) =>
    !a.deletedAt && a.date === date && a.status === 'planned' && a.id !== excludeId &&
    a.plannedStartMin != null && a.plannedStartMin > min &&
    !(w && w.topLevel.length > 0 && w.doneTop >= w.topLevel.length));
  upcoming.sort((a, b) => a.activity.plannedStartMin! - b.activity.plannedStartMin! || a.activity.sortOrder - b.activity.sortOrder);
  return upcoming[0] ?? null;
}
