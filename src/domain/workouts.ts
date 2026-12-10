import type { BaseRecord, ShotCategory, UUID } from './types';
import type { LocalDate } from './dates';

/** Optional per-drill stat inputs (APEX): reps, time (seconds), score, longest make streak, session RPE 1–10. */
export const STAT_FIELDS = ['reps', 'time', 'score', 'streak', 'rpe'] as const;
export type StatField = (typeof STAT_FIELDS)[number];
export const STAT_LABEL: Record<StatField, string> = { reps: 'Reps', time: 'Time (s)', score: 'Score', streak: 'Longest streak', rpe: 'RPE (1–10)' };
export const STAT_MAX: Record<StatField, number> = { reps: 100000, time: 86400, score: 100000, streak: 10000, rpe: 10 };
export const STAT_MIN: Record<StatField, number> = { reps: 0, time: 0, score: -100000, streak: 0, rpe: 1 };

export function validateStatValue(field: StatField, raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = raw.trim();
  if (t === '') return { ok: true, value: null };
  if (!/^-?\d+$/.test(t)) return { ok: false, error: `${STAT_LABEL[field]} must be a whole number.` };
  const n = Number(t);
  if (n < STAT_MIN[field] || n > STAT_MAX[field]) return { ok: false, error: `${STAT_LABEL[field]} must be between ${STAT_MIN[field]} and ${STAT_MAX[field]}.` };
  return { ok: true, value: n };
}

/** Library drill (copied into templates/workouts; editing it never rewrites history). */
export interface Drill extends BaseRecord {
  name: string;
  description: string;
  category: ShotCategory | null; // null = non-shooting drill (check-only)
  setSize: number; // default shots per spot
  tags: string[];
  statFields?: StatField[];
}

export interface TemplateNode {
  key: string;
  parentKey: string | null; // null = top-level drill, else sub-drill
  sortOrder: number;
  name: string;
  drillId: UUID | null;
  category: ShotCategory | null;
  setSize: number;
  notes?: string;
  statFields?: StatField[];
}

export interface WorkoutTemplate extends BaseRecord {
  name: string;
  description: string;
  version: number;
  nodes: TemplateNode[];
}

export interface Workout extends BaseRecord {
  date: LocalDate;
  title: string;
  activityId: UUID | null;
  status: 'planned' | 'in_progress' | 'completed';
  completedAt: string | null;
  notes: string;
  templateId: UUID | null;
  templateName: string | null;
  templateVersion: number | null;
}

export interface DrillEntry extends BaseRecord {
  workoutId: UUID;
  parentId: UUID | null;
  sortOrder: number;
  name: string;
  drillId: UUID | null;
  completed: boolean;
  completedAt: string | null;
  notes: string;
  tracksShooting: boolean;
  defaultCategory: ShotCategory | null;
  targetAttempts: number; // set size per spot
  statFields?: StatField[];
  statValues?: Partial<Record<StatField, number | null>>;
}

export type ActivityStatus = 'planned' | 'completed' | 'skipped';

export interface Activity extends BaseRecord {
  weekStart: LocalDate;
  date: LocalDate;
  typeId: string;
  title: string;
  plannedStartMin: number | null;
  plannedDurationMin: number | null;
  status: ActivityStatus;
  completedAt: string | null;
  notes: string;
  sortOrder: number;
  workoutId: UUID | null;
  rescheduledFromDate: LocalDate | null;
}

/** Order nodes as a tree: parents by sortOrder, each followed by its children. */
export function orderTree<T extends { sortOrder: number }>(items: T[], idOf: (t: T) => string, parentOf: (t: T) => string | null): { item: T; depth: number }[] {
  const byParent = new Map<string | null, T[]>();
  for (const it of items) {
    const p = parentOf(it);
    const list = byParent.get(p) ?? [];
    list.push(it);
    byParent.set(p, list);
  }
  const out: { item: T; depth: number }[] = [];
  const walk = (p: string | null, depth: number) => {
    for (const it of (byParent.get(p) ?? []).sort((a, b) => a.sortOrder - b.sortOrder)) {
      out.push({ item: it, depth });
      walk(idOf(it), depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Parent with children: completion is derived (all children done). */
export function derivedCompletion(entry: DrillEntry, all: DrillEntry[]): { done: number; total: number; completed: boolean } {
  const kids = all.filter((d) => d.parentId === entry.id && !d.deletedAt);
  if (!kids.length) return { done: entry.completed ? 1 : 0, total: 1, completed: entry.completed };
  const done = kids.filter((k) => k.completed).length;
  return { done, total: kids.length, completed: done === kids.length };
}

export function minutesToHhmm(m: number | null): string {
  if (m === null) return '';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
export function hhmmToMinutes(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = +m[1]!, mi = +m[2]!;
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}
