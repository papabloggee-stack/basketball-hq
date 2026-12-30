import type { Table } from 'dexie';
import { isLocalDate } from '../../domain/dates';
import { newId, nowIso } from '../../domain/ids';
import { hhmmToMinutes, minutesToHhmm } from '../../domain/workouts';
import { sleepDurationMin } from '../../domain/recovery';
import {
  DEFAULT_RECOVERY_ROUTINE, MEAL_TYPES, RECOVERY_ROUTINE_KEY,
  type Meal, type MealType, type Rating5, type RecoveryCheckin, type RecoveryItem, type SleepLog, type WaterLog, type WaterUnit,
} from '../../domain/wellbeing';
import type { BhqDb } from '../db';
import { ValidationError } from '../errors';
import { saveTracker } from '../saveTracker';

/** Phase 2 (schema v3) repositories: sleep, recovery routine, meals, water. Local IndexedDB only; writes go through the save tracker. */

type T<X> = Table<X, string>;
export const wellbeingTables = (db: BhqDb) => ({
  sleepLogs: db.table('sleepLogs') as T<SleepLog>,
  recoveryCheckins: db.table('recoveryCheckins') as T<RecoveryCheckin>,
  meals: db.table('meals') as T<Meal>,
  waterLogs: db.table('waterLogs') as T<WaterLog>,
});

function base() {
  const ts = nowIso();
  return { id: newId(), createdAt: ts, updatedAt: ts, deletedAt: null, deleteBatchId: null };
}

function checkDate(d: string) {
  if (!isLocalDate(d)) throw new ValidationError('Pick a valid date.');
}

function checkTime(s: string, what: string): string {
  const m = hhmmToMinutes(s.trim());
  if (m === null) throw new ValidationError(`Enter ${what} in 24-hour format (00:00–23:59), e.g. 23:15.`);
  return minutesToHhmm(m);
}

function checkRating(n: number, what: string): Rating5 {
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new ValidationError(`${what} must be 1–5.`);
  return n as Rating5;
}

function cleanText(s: string | undefined, max: number, what: string): string | undefined {
  const t = (s ?? '').trim();
  if (!t) return undefined;
  if (t.length > max) throw new ValidationError(`${what} must be ${max} characters or fewer.`);
  return t;
}

// ---------------- Sleep ----------------

export interface SleepInput {
  date: string;
  bedtime: string;
  wakeTime: string;
  quality: number;
  soreness: number;
  sorenessAreas?: string[];
  energy: number;
  notes?: string;
  painFlag?: boolean;
  painArea?: string;
  nap?: boolean;
  napMin?: number | null;
}

/** Save the night that ended on `date` (one live log per date; saving again updates it). */
export function saveSleepLog(db: BhqDb, input: SleepInput, tracker = saveTracker): Promise<SleepLog> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.sleepLogs, async () => {
    checkDate(input.date);
    const bedtime = checkTime(input.bedtime, 'bedtime');
    const wakeTime = checkTime(input.wakeTime, 'wake time');
    const durationMin = sleepDurationMin(bedtime, wakeTime);
    if (durationMin === null) throw new ValidationError('Bedtime and wake time must be different.');
    if (durationMin > 16 * 60) throw new ValidationError('That is more than 16 hours of sleep. Check bedtime and wake time.');
    const areas = [...new Set((input.sorenessAreas ?? []).map((a) => a.trim()).filter(Boolean))].slice(0, 20);
    const fields = {
      date: input.date, bedtime, wakeTime, durationMin,
      quality: checkRating(input.quality, 'Sleep quality'),
      soreness: checkRating(input.soreness, 'Soreness'),
      energy: checkRating(input.energy, 'Energy'),
      sorenessAreas: areas,
      notes: cleanText(input.notes, 500, 'Notes') ?? '',
      painFlag: !!input.painFlag,
      painArea: input.painFlag ? (cleanText(input.painArea, 60, 'Pain area') ?? '') : '',
      nap: !!input.nap,
      napMin: input.nap && typeof input.napMin === 'number' && Number.isFinite(input.napMin) ? Math.max(0, Math.min(600, Math.round(input.napMin))) : null,
    };
    const existing = (await tb.sleepLogs.where('date').equals(input.date).toArray()).find((s) => !s.deletedAt);
    const row: SleepLog = existing ? { ...existing, ...fields, updatedAt: nowIso() } : { ...base(), ...fields };
    await tb.sleepLogs.put(row);
    return row;
  }));
}

export function setSleepLogDeleted(db: BhqDb, id: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.sleepLogs, async () => {
    const cur = await tb.sleepLogs.get(id);
    if (cur) await tb.sleepLogs.put({ ...cur, deletedAt: deleted ? nowIso() : null, updatedAt: nowIso() });
  }));
}

// ---------------- Recovery routine ----------------

function cleanRoutine(items: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of items) {
    const t = raw.trim();
    if (!t) continue;
    if (t.length > 60) throw new ValidationError('Each routine item must be 60 characters or fewer.');
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  if (out.length > 20) throw new ValidationError('Up to 20 routine items.');
  return out;
}

export async function getRecoveryRoutine(db: BhqDb): Promise<string[]> {
  const row = await db.settings.get(RECOVERY_ROUTINE_KEY);
  const v = row?.value;
  return Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : [...DEFAULT_RECOVERY_ROUTINE];
}

export function setRecoveryRoutine(db: BhqDb, items: readonly string[], tracker = saveTracker): Promise<string[]> {
  return tracker.track(db.transaction('rw', db.settings, async () => {
    const clean = cleanRoutine(items);
    await db.settings.put({ key: RECOVERY_ROUTINE_KEY, value: clean });
    return clean;
  }));
}

/**
 * The routine for a day: the saved check-in if there is one, otherwise the configured list (all unticked, not saved yet).
 * Items added to the routine later appear unticked; items ticked earlier stay even if removed from the list.
 */
export function routineForDay(routine: readonly string[], checkin: RecoveryCheckin | undefined): RecoveryItem[] {
  const saved = checkin?.items ?? [];
  const out: RecoveryItem[] = saved.map((i) => ({ ...i }));
  // Stable ids (derived from the title) so the checkboxes keep their identity across re-renders before the first save.
  for (const title of routine) if (!out.some((i) => i.title.toLowerCase() === title.toLowerCase())) out.push({ id: `routine:${title.toLowerCase()}`, title, done: false });
  return out;
}

export function saveRecoveryCheckin(db: BhqDb, date: string, items: readonly RecoveryItem[], tracker = saveTracker): Promise<RecoveryCheckin> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.recoveryCheckins, async () => {
    checkDate(date);
    const clean = items.map((i) => ({ id: i.id || newId(), title: i.title.trim(), done: !!i.done })).filter((i) => i.title);
    const existing = (await tb.recoveryCheckins.where('date').equals(date).toArray()).find((c) => !c.deletedAt);
    const row: RecoveryCheckin = existing ? { ...existing, items: clean, updatedAt: nowIso() } : { ...base(), date, items: clean };
    await tb.recoveryCheckins.put(row);
    return row;
  }));
}

// ---------------- Meals ----------------

export interface MealInput {
  date: string;
  time: string;
  mealType: MealType;
  foods: string;
  portion?: string;
  notes?: string;
  proteinG?: number | null;
}

function mealFields(input: MealInput) {
  checkDate(input.date);
  if (!(MEAL_TYPES as readonly string[]).includes(input.mealType)) throw new ValidationError('Pick a meal type.');
  const foods = (input.foods ?? '').trim();
  if (!foods) throw new ValidationError('Write what you ate.');
  if (foods.length > 300) throw new ValidationError('Foods must be 300 characters or fewer.');
  let proteinG: number | null = null;
  if (input.proteinG !== undefined && input.proteinG !== null) {
    if (!Number.isFinite(input.proteinG) || input.proteinG < 0 || input.proteinG > 500) throw new ValidationError('Protein must be 0–500 g.');
    proteinG = Math.round(input.proteinG * 10) / 10;
  }
  return {
    date: input.date,
    time: checkTime(input.time, 'meal time'),
    mealType: input.mealType,
    foods,
    portion: cleanText(input.portion, 120, 'Portion') ?? '',
    notes: cleanText(input.notes, 300, 'Notes') ?? '',
    proteinG,
  };
}

export function addMeal(db: BhqDb, input: MealInput, tracker = saveTracker): Promise<Meal> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.meals, async () => {
    const row: Meal = { ...base(), ...mealFields(input) };
    await tb.meals.add(row);
    return row;
  }));
}

export function updateMeal(db: BhqDb, id: string, input: MealInput, tracker = saveTracker): Promise<Meal> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.meals, async () => {
    const cur = await tb.meals.get(id);
    if (!cur) throw new ValidationError('Meal not found.');
    const row: Meal = { ...cur, ...mealFields(input), updatedAt: nowIso() };
    await tb.meals.put(row);
    return row;
  }));
}

export function setMealDeleted(db: BhqDb, id: string, deleted: boolean, tracker = saveTracker): Promise<void> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.meals, async () => {
    const cur = await tb.meals.get(id);
    if (cur) await tb.meals.put({ ...cur, deletedAt: deleted ? nowIso() : null, updatedAt: nowIso() });
  }));
}

// ---------------- Water ----------------

/** Set the day's water total. amount 0 clears it (soft delete). */
export function setWater(db: BhqDb, date: string, amount: number, unit: WaterUnit, tracker = saveTracker): Promise<WaterLog | null> {
  const tb = wellbeingTables(db);
  return tracker.track(db.transaction('rw', tb.waterLogs, async () => {
    checkDate(date);
    if (unit !== 'glasses' && unit !== 'ml') throw new ValidationError('Water unit must be glasses or ml.');
    if (!Number.isFinite(amount) || amount < 0 || amount > (unit === 'ml' ? 20000 : 50)) throw new ValidationError(unit === 'ml' ? 'Water must be 0–20000 ml.' : 'Water must be 0–50 glasses.');
    const existing = (await tb.waterLogs.where('date').equals(date).toArray()).find((w) => !w.deletedAt);
    if (amount === 0) {
      if (existing) await tb.waterLogs.put({ ...existing, deletedAt: nowIso(), updatedAt: nowIso() });
      return null;
    }
    const row: WaterLog = existing ? { ...existing, amount, unit, updatedAt: nowIso() } : { ...base(), date, amount, unit };
    await tb.waterLogs.put(row);
    return row;
  }));
}

// ---------------- RESET/FUEL review: targets + body weight (settings key/value, additive) ----------------
import { BODY_WEIGHT_KEY, PROPOSED_SLEEP_TARGETS, SLEEP_TARGETS_KEY, type BodyWeightLog, type SleepTargets } from '../../domain/phase2';

const validHhmm = (s: unknown): s is string => typeof s === 'string' && hhmmToMinutes(s) !== null;

/** Saved targets, or null when he has not set his own (then the proposed defaults apply). */
export async function getSleepTargets(db: BhqDb): Promise<SleepTargets | null> {
  const v = (await db.settings.get(SLEEP_TARGETS_KEY))?.value as Partial<SleepTargets> | undefined;
  if (!v || typeof v !== 'object') return null;
  const d = PROPOSED_SLEEP_TARGETS;
  return {
    schoolLightsOut: validHhmm(v.schoolLightsOut) ? v.schoolLightsOut : d.schoolLightsOut,
    schoolWake: validHhmm(v.schoolWake) ? v.schoolWake : d.schoolWake,
    weekendLightsOut: validHhmm(v.weekendLightsOut) ? v.weekendLightsOut : d.weekendLightsOut,
    weekendWake: validHhmm(v.weekendWake) ? v.weekendWake : d.weekendWake,
  };
}

export function setSleepTargets(db: BhqDb, t: SleepTargets, tracker = saveTracker): Promise<void> {
  for (const [k, v] of Object.entries(t)) if (!validHhmm(v)) return Promise.reject(new ValidationError(`Enter ${k} in 24-hour format, e.g. 22:30.`));
  return tracker.track(db.settings.put({ key: SLEEP_TARGETS_KEY, value: { ...t } }).then(() => undefined));
}

export async function getBodyWeights(db: BhqDb): Promise<BodyWeightLog[]> {
  const v = (await db.settings.get(BODY_WEIGHT_KEY))?.value;
  return Array.isArray(v) ? (v as BodyWeightLog[]).filter((x) => x && typeof x.kg === 'number' && typeof x.date === 'string') : [];
}

/** One morning weight per date: saving the same date again replaces that date's value. */
export function saveBodyWeight(db: BhqDb, date: string, kg: number, tracker = saveTracker): Promise<BodyWeightLog[]> {
  checkDate(date);
  if (!Number.isFinite(kg) || kg < 25 || kg > 200) return Promise.reject(new ValidationError('Enter body weight in kg (25–200).'));
  return tracker.track(db.transaction('rw', db.settings, async () => {
    const cur = await getBodyWeights(db);
    const next = [...cur.filter((x) => x.date !== date), { id: newId(), date, kg: Math.round(kg * 10) / 10, createdAt: nowIso(), deletedAt: null }]
      .sort((a, b) => a.date.localeCompare(b.date));
    await db.settings.put({ key: BODY_WEIGHT_KEY, value: next });
    return next;
  }));
}

export function deleteBodyWeight(db: BhqDb, id: string, tracker = saveTracker): Promise<void> {
  return tracker.track(db.transaction('rw', db.settings, async () => {
    const cur = await getBodyWeights(db);
    await db.settings.put({ key: BODY_WEIGHT_KEY, value: cur.filter((x) => x.id !== id) });
  }));
}
