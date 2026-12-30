import { z } from 'zod';
import { isLocalDate } from './dates';
import { SHOT_CATEGORIES } from './types';

/** Sanity limit: above this we refuse (almost certainly a typo). */
export const MAX_ATTEMPTS_PER_ROW = 5000;
/** Above this we warn but allow. */
export const WARN_ATTEMPTS_PER_ROW = 500;

export type CountsResult =
  | { ok: true; makes: number; attempts: number; warning?: string }
  | { ok: false; error: string };

/** Parse user-typed text strictly: only digits allowed (no decimals, signs, spaces inside). */
export function parseCount(raw: string | number | null | undefined): number | null | 'invalid' {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isInteger(raw) && raw >= 0 ? raw : 'invalid';
  const t = raw.trim();
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return 'invalid';
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : 'invalid';
}

/** The one rule-set for makes/attempts, used by forms, storage and restore. */
export function validateCounts(makesRaw: string | number | null | undefined, attemptsRaw: string | number | null | undefined): CountsResult {
  const makes = parseCount(makesRaw);
  const attempts = parseCount(attemptsRaw);
  if (makes === 'invalid' || attempts === 'invalid') return { ok: false, error: 'Use whole numbers of 0 or more.' };
  if (attempts === null) return { ok: false, error: 'Enter attempts.' };
  if (makes === null) return { ok: false, error: 'Enter makes.' };
  if (attempts > MAX_ATTEMPTS_PER_ROW) return { ok: false, error: `Attempts can't be more than ${MAX_ATTEMPTS_PER_ROW} in one set.` };
  if (makes > attempts) return { ok: false, error: "Makes can't be more than attempts." };
  const warning = attempts > WARN_ATTEMPTS_PER_ROW ? `That's a lot of attempts (${attempts}). Double-check.` : undefined;
  return warning ? { ok: true, makes, attempts, warning } : { ok: true, makes, attempts };
}

const iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'invalid timestamp');
const localDate = z.string().refine(isLocalDate, 'invalid date (YYYY-MM-DD)');
const count = z.number().int().min(0).max(MAX_ATTEMPTS_PER_ROW);

export const baseRecordSchema = z.object({
  id: z.string().min(1),
  createdAt: iso,
  updatedAt: iso,
  deletedAt: iso.nullable(),
  deleteBatchId: z.string().nullable().optional(),
});

export const shotEntrySchema = baseRecordSchema
  .extend({
    context: z.enum(['practice', 'game']),
    workoutId: z.string().nullable(),
    drillEntryId: z.string().nullable(),
    gameId: z.string().nullable(),
    date: localDate,
    category: z.enum(SHOT_CATEGORIES),
    shotTypeId: z.string().nullable(),
    locationId: z.string().nullable(),
    makes: count,
    attempts: count,
    note: z.string().max(2000).optional(),
    contested: z.boolean().nullable().optional(),
    hand: z.enum(['R', 'L']).nullable().optional(),
    takeoff: z.enum(['1-foot', '2-foot']).nullable().optional(),
    tired: z.boolean().nullable().optional(),
    shotStyle: z.enum(['catch-shoot', 'off-dribble', 'off-movement']).nullable().optional(),
    courtX: z.number().optional(),
    courtY: z.number().optional(),
  })
  .refine((r) => r.makes <= r.attempts, { message: "makes can't exceed attempts", path: ['makes'] })
  .refine((r) => r.category !== 'ft' || r.contested == null, {
    message: 'contested (open/contested) does not apply to free throws',
    path: ['contested'],
  });

export const vocabSchema = baseRecordSchema.extend({
  name: z.string().trim().min(1).max(80),
  sortOrder: z.number().finite(),
  isSeed: z.boolean(),
});

const coord = z.number().finite().min(0).max(100).nullable().optional();
export const shotLocationSchema = vocabSchema.extend({
  courtX: coord,
  courtY: coord,
  defaultCategory: z.enum(SHOT_CATEGORIES).nullable().optional(),
});

export const settingsRowSchema = z.object({ key: z.string().min(1), value: z.unknown() });

export const editLogSchema = z.object({
  id: z.string().min(1),
  at: iso,
  entity: z.string().min(1),
  entityId: z.string().min(1),
  op: z.enum(['update', 'delete', 'restore']),
  before: z.unknown(),
});

/** Loose schemas for tables whose screens are not built yet (tightened in later milestones). */
export const looseRecordSchema = baseRecordSchema.loose();
export const keyedLooseSchema = (key: string) => z.object({ [key]: z.string().min(1) }).loose();

/** Gym lift set (schema v2). Same limits as the app's input rules (domain/lifts.ts). */
export const liftSetSchema = baseRecordSchema.extend({
  workoutId: z.string().nullable(),
  drillEntryId: z.string().nullable(),
  date: localDate,
  exercise: z.string().min(1).max(120),
  setIndex: z.number().int().min(0).max(10000),
  reps: z.number().int().min(0).max(999).nullable(),
  weightKg: z.number().min(0).max(1000).nullable(),
  done: z.boolean(),
  note: z.string().optional(),
}).loose();
