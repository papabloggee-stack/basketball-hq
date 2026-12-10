import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, todayLocal } from '../domain/dates';
import { aggregate, type Agg } from '../domain/stats';
import type { ShotEntry } from '../domain/types';
import { orderTree, type Activity, type DrillEntry, type Workout } from '../domain/workouts';
import { workoutTables } from '../db/repo/workouts';
import { useDb } from './context';

export interface WorkoutProgress {
  activity: Activity;
  workout: Workout;
  entries: DrillEntry[]; // live, tree order
  topLevel: DrillEntry[];
  doneTop: number;
  started: boolean;
  next: { entry: DrillEntry; index: number } | null; // next not-done drill (or sub-drill) to log
  agg: Agg;
}

/** Done-ness of a drill: a parent is done when all its live children are; a leaf by its own flag. */
export function isDone(e: DrillEntry, all: DrillEntry[]): boolean {
  const kids = all.filter((k) => k.parentId === e.id);
  return kids.length ? kids.every((k) => isDone(k, all)) : e.completed;
}

export function progressOf(activity: Activity, workout: Workout, rawEntries: DrillEntry[], shots: ShotEntry[]): WorkoutProgress {
  const live = rawEntries.filter((e) => !e.deletedAt);
  const tree = orderTree(live, (e) => e.id, (e) => e.parentId).map((x) => x.item);
  const topLevel = tree.filter((e) => !e.parentId);
  const doneTop = topLevel.filter((e) => isDone(e, live)).length;
  const leaves = tree.filter((e) => !live.some((k) => k.parentId === e.id));
  const nextLeaf = leaves.find((e) => !e.completed) ?? null;
  const parentIdx = nextLeaf ? topLevel.findIndex((t) => t.id === (nextLeaf.parentId ?? nextLeaf.id)) : -1;
  const mine = shots.filter((s) => s.workoutId === workout.id && !s.deletedAt);
  return {
    activity, workout, entries: tree, topLevel, doneTop,
    started: mine.length > 0 || live.some((e) => e.completed),
    next: nextLeaf ? { entry: nextLeaf, index: parentIdx + 1 } : null,
    agg: aggregate(mine),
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
    for (const a of acts) {
      const w = await tb.workouts.get(a.workoutId!);
      if (!w || w.deletedAt) continue;
      const entries = await tb.entries.where('workoutId').equals(w.id).toArray();
      out.push(progressOf(a, w, entries, shots));
    }
    return out;
  }, [date]);
}

/** Pick the workout the hero / Log sheet should point at: in progress first, else first planned. */
export function pickHero(list: WorkoutProgress[]): WorkoutProgress | null {
  const open = list.filter((w) => w.activity.status === 'planned');
  return open.find((w) => w.started && w.next) ?? open.find((w) => w.next) ?? null;
}

/** Where "Resume / Start" should go: the tracker for a shooting drill, else Schedule. */
export function resumeRoute(w: WorkoutProgress): string {
  const e = w.next?.entry;
  return e && e.defaultCategory ? `/track/${e.id}` : `/schedule`;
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
