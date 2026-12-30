import type { BaseRecord, ShotCategory, UUID } from './types';
import type { LocalDate } from './dates';

/**
 * Workout categories (FSE-5, 11 Dec 2026). Each has its own line icon (ui/categoryIcons.tsx).
 * Stored optionally on templates / workouts / drills; older records without one are INFERRED (never rewritten).
 */
export const WORKOUT_CATEGORIES = ['shooting', 'handling', 'gym', 'finishing'] as const;
export type WorkoutCategory = (typeof WORKOUT_CATEGORIES)[number];
export const WORKOUT_CATEGORY_LABEL: Record<WorkoutCategory, string> = { shooting: 'Shooting', handling: 'Ball handling', gym: 'Gym lifts', finishing: 'Finishing' };
export function isWorkoutCategory(v: unknown): v is WorkoutCategory {
  return typeof v === 'string' && (WORKOUT_CATEGORIES as readonly string[]).includes(v);
}

/** How a drill is logged: shooting (makes/attempts), lift (sets × reps × kg) or skill (timed / check-off). */
export const DRILL_KINDS = ['shooting', 'lift', 'skill'] as const;
export type DrillKind = (typeof DRILL_KINDS)[number];
export const DRILL_KIND_LABEL: Record<DrillKind, string> = { shooting: 'Shooting', lift: 'Gym lift', skill: 'Timed / skill' };

/** User-facing drill type choices (Shooting, Dribbling, Finishing, Gym lift). "Timed / skill" is removed from UI choices while existing kind:'skill' drills remain supported. */
export const DRILL_TYPE_CHOICES = ['shooting', 'dribbling', 'finishing', 'lift'] as const;
export type DrillTypeChoice = (typeof DRILL_TYPE_CHOICES)[number];
export const DRILL_TYPE_LABEL: Record<DrillTypeChoice, string> = {
  shooting: 'Shooting',
  dribbling: 'Dribbling',
  finishing: 'Finishing',
  lift: 'Gym lift',
};

/** Map any existing or new drill record to one of the 4 UI drill types without losing legacy kind:'skill' records. */
export function drillTypeOf(n: { name?: string; kind?: DrillKind; group?: WorkoutCategory; category?: ShotCategory | null; defaultCategory?: ShotCategory | null }): DrillTypeChoice {
  const k = kindOf(n);
  if (k === 'lift') return 'lift';
  const cat = 'defaultCategory' in n ? n.defaultCategory : n.category;
  if (cat === 'finishing' || n.group === 'finishing') return 'finishing';
  if (k === 'skill') {
    const g = knownGroupOf(n);
    if (g === 'finishing') return 'finishing';
    return 'dribbling';
  }
  return 'shooting';
}

/** Planned target of a gym lift. reps is text so ranges like "8-10" work; weightKg null = bodyweight. */
export interface LiftTarget {
  sets: number;
  reps: string;
  /** Target weight in kg; null = no target weight set (or bodyweight when `bodyweight` is true). */
  weightKg: number | null;
  bodyweight?: boolean;
  restSec?: number | null;
}

export const LIFT_LIMITS = { maxSets: 20, maxReps: 999, maxWeightKg: 1000, maxRestSec: 900, maxMinutes: 240 } as const;

/** Fields any drill-like record may carry (all optional: older records have none). */
export interface DrillShape {
  kind?: DrillKind;
  group?: WorkoutCategory;
  lift?: LiftTarget | null;
  targetMinutes?: number | null;
}

/** Kind of a drill-like record; older records: shooting if it has a shot category, else skill (check-off). */
export function kindOf(n: { kind?: DrillKind; category?: ShotCategory | null; defaultCategory?: ShotCategory | null }): DrillKind {
  if (n.kind && (DRILL_KINDS as readonly string[]).includes(n.kind)) return n.kind;
  const cat = 'defaultCategory' in n ? n.defaultCategory : n.category;
  return cat ? 'shooting' : 'skill';
}

const SHOOT_RE = /shoot|shot|three|\b3s\b|3-?pt|jumper|jump shot|pull-?up j|free throw|\bft\b|corner|wing|elbow|catch/i;
const HANDLING_RE = /dribbl|handl|crossover|cross-over|between|behind the back|pound|cone|two[- ]ball|tennis ball|\bwraps?\b/i;
const GYM_RE = /\b(squats?|deadlifts?|bench|press|rows?|lunges?|pull-?ups?|chin-?ups?|rdls?|curls?|calf|calves|core|planks?|gym|lifts?|weights?)\b/i;
const FINISH_RE = /layup|lay-up|mikan|finish|floater|euro|reverse|dunk|contact|\brim\b/i;

type GroupInput = { name?: string; kind?: DrillKind; group?: WorkoutCategory; category?: ShotCategory | null; defaultCategory?: ShotCategory | null };

/** The group a drill clearly belongs to, or null when it can't be told (a check-off drill with a neutral name). */
export function knownGroupOf(n: GroupInput): WorkoutCategory | null {
  if (isWorkoutCategory(n.group)) return n.group;
  const kind = kindOf(n);
  const cat = 'defaultCategory' in n ? n.defaultCategory : n.category;
  if (kind === 'lift') return 'gym';
  if (kind === 'shooting') return cat === 'finishing' ? 'finishing' : 'shooting';
  const name = n.name ?? '';
  if (HANDLING_RE.test(name)) return 'handling';
  if (FINISH_RE.test(name)) return 'finishing';
  if (GYM_RE.test(name)) return 'gym';
  if (SHOOT_RE.test(name)) return 'shooting';
  return null;
}

/** Category of one drill (icon + quick-add group). Explicit group wins; else inferred from kind, shot category and name; neutral = shooting. */
export function groupOf(n: GroupInput): WorkoutCategory {
  return knownGroupOf(n) ?? 'shooting';
}

/**
 * Category of a whole workout: explicit wins; else the most common clear drill group (ties: shooting > finishing > handling > gym);
 * an empty or unclear workout counts as shooting (every workout before FSE-5 was built for shooting).
 */
export function inferWorkoutCategory(explicit: unknown, drills: readonly GroupInput[]): WorkoutCategory {
  if (isWorkoutCategory(explicit)) return explicit;
  const counts: Record<WorkoutCategory, number> = { shooting: 0, handling: 0, gym: 0, finishing: 0 };
  for (const d of drills) { const g = knownGroupOf(d); if (g) counts[g]++; }
  const order: WorkoutCategory[] = ['shooting', 'finishing', 'handling', 'gym'];
  let best: WorkoutCategory = 'shooting';
  for (const c of order) if (counts[c] > counts[best]) best = c;
  return best;
}

/** "3 × 8 · 60 kg" / "3 × 8-10 · BW" */
export function liftTargetText(t: LiftTarget | null | undefined): string {
  if (!t) return '';
  const w = typeof t.weightKg === 'number' ? ` · ${fmtKg(t.weightKg)} kg` : t.bodyweight ? ' · BW' : '';
  return `${t.sets} × ${t.reps}${w}${t.restSec ? ` · rest ${t.restSec}s` : ''}`;
}
export function fmtKg(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
/** First whole number of a reps target ("8-10" -> 8), used to pre-fill a set. */
export function firstReps(reps: string | undefined | null): number | null {
  const m = /\d{1,3}/.exec(reps ?? '');
  return m ? Number(m[0]) : null;
}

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
export interface Drill extends BaseRecord, DrillShape {
  name: string;
  description: string;
  category: ShotCategory | null; // null = non-shooting drill (check-only)
  setSize: number; // default shots per spot
  tags: string[];
  statFields?: StatField[];
}

export interface TemplateNode extends DrillShape {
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
  /** FSE-5: optional; older templates infer it from their drills. */
  category?: WorkoutCategory;
  /** Optional planned length in minutes (shown instead of the estimate when set). */
  targetMinutes?: number | null;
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
  /** FSE-5: copied from the template when scheduled; older workouts infer it from their drills. */
  category?: WorkoutCategory;
}

export interface DrillEntry extends BaseRecord, DrillShape {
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

export interface ActivityStep {
  id: UUID;
  title: string;
  done: boolean;
}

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
  /** Optional checklist steps for non-workout activities (stretch list, morning routine, study tasks). Additive only. */
  steps?: ActivityStep[];
  /** Optional session effort 1–10 (RESET/FUEL review item A). Additive only. */
  effort?: number | null;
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
  const t = s.trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m) {
    const h = +m[1]!, mi = +m[2]!;
    return h < 24 && mi < 60 ? h * 60 + mi : null;
  }
  // Also accept 4-digit 24h input like "1830" or "0905"
  const m4 = /^(\d{2})(\d{2})$/.exec(t);
  if (m4) {
    const h = +m4[1]!, mi = +m4[2]!;
    return h < 24 && mi < 60 ? h * 60 + mi : null;
  }
  return null;
}

/** Parse optional 24-hour time text (H:MM, HH:MM, or HHMM) to minutes 0..1439. Empty string is allowed and returns null. */
export function parseTime24(raw: string): { ok: true; minutes: number | null; formatted: string } | { ok: false; error: string } {
  const t = raw.trim();
  if (!t) return { ok: true, minutes: null, formatted: '' };
  const minutes = hhmmToMinutes(t);
  if (minutes === null) return { ok: false, error: 'Enter start time in 24-hour format (00:00–23:59), e.g. 18:30.' };
  return { ok: true, minutes, formatted: minutesToHhmm(minutes) };
}

/** Minutes [start, end) a timed activity occupies, or null if it has no start/duration (cannot overlap-check). */
export function activitySpan(a: Pick<Activity, 'plannedStartMin' | 'plannedDurationMin'>): [number, number] | null {
  if (a.plannedStartMin === null || a.plannedDurationMin === null || a.plannedDurationMin <= 0) return null;
  return [a.plannedStartMin, a.plannedStartMin + a.plannedDurationMin];
}

/** Activities (live, same day) whose time overlaps [start, start+duration). Soft warning only; never blocks adding. */
export function findOverlaps<T extends Pick<Activity, 'plannedStartMin' | 'plannedDurationMin' | 'deletedAt'>>(existing: readonly T[], start: number | null, duration: number | null): T[] {
  const mine = activitySpan({ plannedStartMin: start, plannedDurationMin: duration });
  if (!mine) return [];
  return existing.filter((a) => {
    if (a.deletedAt) return false;
    const s = activitySpan(a);
    return !!s && s[0] < mine[1] && mine[0] < s[1];
  });
}

/** Rough duration of a workout template, shown with "≈": shooting sets ≈ 8 s/shot + 1 min transition; check-off-only drill 8 min. */
export function estimateMinutes(nodes: readonly (Pick<TemplateNode, 'key' | 'parentKey' | 'category' | 'setSize'> & DrillShape)[]): number {
  let total = 0;
  for (const n of nodes) {
    if (nodes.some((k) => k.parentKey === n.key)) continue; // parents are the sum of their sub-drills
    const kind = kindOf(n);
    if (kind === 'lift') total += Math.max(2, Math.round(((n.lift?.sets ?? 3) * (45 + (n.lift?.restSec ?? 90))) / 60));
    else if (kind === 'skill') total += n.targetMinutes && n.targetMinutes > 0 ? n.targetMinutes : 8;
    else total += Math.max(1, Math.ceil((n.setSize * 8) / 60) + 1);
  }
  return nodes.length ? Math.max(5, Math.round(total / 5) * 5) : 0;
}

export function clockRange(startMin: number, durationMin: number): string {
  return `${minutesToHhmm(startMin % 1440)}–${minutesToHhmm((startMin + durationMin) % 1440)}`;
}
