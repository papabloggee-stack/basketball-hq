/**
 * Gym lifts (FSE-5): one LiftSet row = one set of one exercise (reps × kg).
 * Pure helpers only (validation + stats). Gym lifts never touch shooting stats: FG%/3P%/FT% come from shotEntries alone.
 */
import type { LocalDate } from './dates';
import type { BaseRecord, UUID } from './types';
import { LIFT_LIMITS, fmtKg, type LiftTarget } from './workouts';

export interface LiftSet extends BaseRecord {
  workoutId: UUID | null;
  drillEntryId: UUID | null;
  date: LocalDate;
  /** Exercise name when the set was logged (kept even if the drill is renamed later). */
  exercise: string;
  /** Order inside the drill (1, 2, 3…). */
  setIndex: number;
  reps: number | null;
  /** null = bodyweight. */
  weightKg: number | null;
  /** Ticked as completed. Only done sets count in stats. */
  done: boolean;
  note?: string;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseReps(raw: string): Parsed<number | null> {
  const t = raw.trim();
  if (t === '') return { ok: true, value: null };
  if (!/^\d+$/.test(t)) return { ok: false, error: 'Reps must be a whole number.' };
  const n = Number(t);
  if (n > LIFT_LIMITS.maxReps) return { ok: false, error: `Reps must be 0–${LIFT_LIMITS.maxReps}.` };
  return { ok: true, value: n };
}

/** Empty, "BW" or "0" = bodyweight (null). Accepts "62.5" and "62,5" (Russian keyboards). */
export function parseWeight(raw: string): Parsed<number | null> {
  const t = raw.trim().replace(',', '.');
  if (t === '' || /^bw$/i.test(t)) return { ok: true, value: null };
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return { ok: false, error: 'Weight must be a number of kg, e.g. 60 or 62.5.' };
  const n = Number(t);
  if (n > LIFT_LIMITS.maxWeightKg) return { ok: false, error: `Weight must be 0–${LIFT_LIMITS.maxWeightKg} kg.` };
  return { ok: true, value: n === 0 ? null : n };
}

/** Validate a planned lift target (builder / drill library). Throws a plain message string via the returned error. */
export function checkLiftTarget(t: LiftTarget): string | null {
  if (!Number.isInteger(t.sets) || t.sets < 1 || t.sets > LIFT_LIMITS.maxSets) return `Sets must be a whole number from 1 to ${LIFT_LIMITS.maxSets}.`;
  const reps = (t.reps ?? '').trim();
  if (!reps) return 'Add target reps (e.g. 8 or 8-10).';
  if (reps.length > 20) return 'Target reps is too long (max 20 characters).';
  if (t.weightKg !== null && t.weightKg !== undefined && (typeof t.weightKg !== 'number' || !Number.isFinite(t.weightKg) || t.weightKg < 0 || t.weightKg > LIFT_LIMITS.maxWeightKg)) return `Weight must be 0–${LIFT_LIMITS.maxWeightKg} kg.`;
  if (t.restSec !== null && t.restSec !== undefined && (!Number.isInteger(t.restSec) || t.restSec < 0 || t.restSec > LIFT_LIMITS.maxRestSec)) return `Rest must be 0–${LIFT_LIMITS.maxRestSec} seconds.`;
  return null;
}

const live = (s: LiftSet) => !s.deletedAt;
/** A set that counts: ticked done with at least one rep. */
export function countsAsDone(s: LiftSet): boolean {
  return live(s) && s.done && (s.reps ?? 0) > 0;
}
/** A set that shows the drill was started (for Resume): done, or any reps typed. */
export function isTouched(s: LiftSet): boolean {
  return live(s) && (s.done || (s.reps ?? 0) > 0);
}

export function setVolume(s: Pick<LiftSet, 'reps' | 'weightKg'>): number {
  return (s.reps ?? 0) * (s.weightKg ?? 0);
}

export interface ExerciseSummary {
  name: string;
  sets: number;
  reps: number;
  volumeKg: number;
  /** Heaviest weight of a done set (null = all bodyweight). */
  topKg: number | null;
  /** e.g. "8×60, 8×60, 6×62.5 kg" */
  setsText: string;
  lastDate: LocalDate;
}
export interface LiftSummary {
  sessions: number;
  exercises: number;
  sets: number;
  reps: number;
  volumeKg: number;
  byExercise: ExerciseSummary[];
}

export function setsText(sets: readonly Pick<LiftSet, 'reps' | 'weightKg'>[]): string {
  if (!sets.length) return '';
  const allBw = sets.every((s) => s.weightKg === null);
  if (allBw) return `${sets.map((s) => s.reps ?? 0).join(', ')} reps (BW)`;
  return `${sets.map((s) => `${s.reps ?? 0}×${s.weightKg === null ? 'BW' : fmtKg(s.weightKg)}`).join(', ')} kg`;
}

/** Done sets in [from, to] (inclusive), grouped by exercise name (case-insensitive). */
export function summarizeLifts(all: readonly LiftSet[], from?: LocalDate, to?: LocalDate): LiftSummary {
  const sets = all.filter((s) => countsAsDone(s) && (!from || s.date >= from) && (!to || s.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.drillEntryId ?? '').localeCompare(b.drillEntryId ?? '') || a.setIndex - b.setIndex);
  const sessions = new Set(sets.map((s) => s.workoutId ?? `day:${s.date}`));
  const groups = new Map<string, LiftSet[]>();
  for (const s of sets) {
    const k = s.exercise.trim().toLowerCase();
    const g = groups.get(k);
    if (g) g.push(s); else groups.set(k, [s]);
  }
  const byExercise: ExerciseSummary[] = [...groups.values()].map((g) => {
    const weights = g.map((s) => s.weightKg).filter((w): w is number => w !== null);
    return {
      name: g[g.length - 1]!.exercise.trim(),
      sets: g.length,
      reps: g.reduce((n, s) => n + (s.reps ?? 0), 0),
      volumeKg: g.reduce((n, s) => n + setVolume(s), 0),
      topKg: weights.length ? Math.max(...weights) : null,
      setsText: setsText(g),
      lastDate: g[g.length - 1]!.date,
    };
  }).sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name));
  return {
    sessions: sessions.size,
    exercises: byExercise.length,
    sets: sets.length,
    reps: sets.reduce((n, s) => n + (s.reps ?? 0), 0),
    volumeKg: sets.reduce((n, s) => n + setVolume(s), 0),
    byExercise,
  };
}

export function fmtVolume(kg: number): string {
  return `${Math.round(kg).toLocaleString('en-GB')} kg`;
}
