/**
 * RESET + FUEL review additions (Dec 30, 2026): pain flag, phone-off routine item, dinner-to-lights-out gap,
 * body weight, sleep targets, water in ml, missed breakfast, watch line, naps, session timing.
 * Pure functions. Only logged data is used; nothing is estimated. All new stored fields are optional.
 */
import { addDays, type LocalDate } from './dates';
import { hhmmToMinutes, minutesToHhmm, activitySpan, type Activity } from './workouts';
import { isRecoveryActivity, weekDays } from './recovery';
import type { Meal, RecoveryCheckin, SleepLog, WaterLog } from './wellbeing';

const alive = <T extends { deletedAt?: string | null }>(x: T) => !x.deletedAt;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const dowOf = (d: LocalDate) => DOW[new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay()]!;
/** Join day names as "Tue and Wed" / "Mon, Tue and Wed". */
export function joinDays(days: readonly string[]): string {
  if (days.length <= 1) return days.join('');
  return `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`;
}

// ---------- Targets (settings key/value; proposed defaults, not confirmed by Raman) ----------
export interface SleepTargets {
  schoolLightsOut: string;
  schoolWake: string;
  weekendLightsOut: string;
  weekendWake: string;
}
export const SLEEP_TARGETS_KEY = 'sleepTargets';
export const PROPOSED_SLEEP_TARGETS: SleepTargets = { schoolLightsOut: '22:30', schoolWake: '07:00', weekendLightsOut: '23:00', weekendWake: '08:30' };

/**
 * The night that ends on the morning `date`: mornings Mon–Fri follow school nights, Sat/Sun follow weekend nights
 * (Friday and Saturday nights).
 */
export function isSchoolNight(morning: LocalDate): boolean {
  const dow = new Date(Date.UTC(+morning.slice(0, 4), +morning.slice(5, 7) - 1, +morning.slice(8, 10))).getUTCDay();
  return dow >= 1 && dow <= 5;
}

export function targetsFor(morning: LocalDate, t: SleepTargets): { lightsOut: string; wake: string } {
  return isSchoolNight(morning) ? { lightsOut: t.schoolLightsOut, wake: t.schoolWake } : { lightsOut: t.weekendLightsOut, wake: t.weekendWake };
}

/** Minutes on a night axis anchored at noon, so 23:30 < 00:30. */
const nightAxis = (min: number) => (min < 12 * 60 ? min + 1440 : min);

/** true if `actual` is at or before `target` on the night axis (bedtimes) — or for wake times, plain comparison. */
export function lightsOutByTarget(actual: string, target: string): boolean | null {
  const a = hhmmToMinutes(actual); const t = hhmmToMinutes(target);
  if (a === null || t === null) return null;
  return nightAxis(a) <= nightAxis(t);
}
export function wakeByTarget(actual: string, target: string): boolean | null {
  const a = hhmmToMinutes(actual); const t = hhmmToMinutes(target);
  if (a === null || t === null) return null;
  return a <= t;
}

// ---------- Body weight (settings key/value list; additive, no schema change) ----------
export interface BodyWeightLog {
  id: string;
  date: LocalDate;
  kg: number;
  createdAt: string;
  deletedAt?: string | null;
}
export const BODY_WEIGHT_KEY = 'bodyWeightLogs';
export const WEIGHT_GAIN_TARGET = { minPerWeek: 0.25, maxPerWeek: 0.5 };

// ---------- Phone-off routine item ----------
export const PHONE_OFF_ITEM = 'Phone off 30+ min before lights out';
export const isPhoneOffItem = (title: string) => /phone\s*off/i.test(title);

// ---------- Dinner → lights out ----------
export interface DinnerGap {
  /** morning date of the night */
  date: LocalDate;
  lastMealTime: string;
  lightsOut: string;
  gapMin: number;
  under2h: boolean;
}

/**
 * Gap between the last meal before lights out and lights out, for the night that ended on `night.date`.
 * Looks at meals on the evening before (night.date − 1) and, when lights out is after midnight, meals on the morning date before lights out.
 */
export function dinnerGapForNight(night: Pick<SleepLog, 'date' | 'bedtime'>, meals: readonly Meal[]): DinnerGap | null {
  const bed = hhmmToMinutes(night.bedtime);
  if (bed === null) return null;
  const bedAxis = nightAxis(bed);
  const evening = addDays(night.date, -1);
  const candidates: { axis: number; time: string }[] = [];
  for (const m of meals) {
    if (!alive(m)) continue;
    const t = hhmmToMinutes(m.time);
    if (t === null) continue;
    if (m.date === evening) candidates.push({ axis: nightAxis(t) <= bedAxis ? nightAxis(t) : -1, time: m.time });
    else if (m.date === night.date && bed < 12 * 60 && t < 12 * 60 && t <= bed) candidates.push({ axis: t + 1440, time: m.time });
  }
  const valid = candidates.filter((c) => c.axis >= 0 && c.axis <= bedAxis);
  if (!valid.length) return null;
  const last = valid.reduce((a, b) => (b.axis > a.axis ? b : a));
  const gapMin = bedAxis - last.axis;
  if (gapMin > 12 * 60) return null; // last meal more than 12h before lights out: not "dinner"
  return { date: night.date, lastMealTime: last.time, lightsOut: night.bedtime, gapMin, under2h: gapMin < 120 };
}

export function averageMealClock(times: readonly string[]): string | null {
  const mins = times.map(hhmmToMinutes).filter((x): x is number => x !== null).map(nightAxis);
  if (!mins.length) return null;
  const avg = Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) % 1440;
  return minutesToHhmm(avg);
}

// ---------- Sessions (scheduled activities already store plannedStartMin + plannedDurationMin) ----------
const TRAINING = /\b(team\s+practice|practice|game|training|camp|workout|shooting|gym|lift)\b/i;
export interface Session {
  date: LocalDate;
  title: string;
  startMin: number;
  endMin: number;
  effort?: number | null;
}
export function sessionsOn(date: LocalDate, activities: readonly Activity[]): Session[] {
  return activities
    .filter((a) => alive(a) && a.date === date && !isRecoveryActivity(a) && (a.workoutId || TRAINING.test(a.title)))
    .flatMap((a): Session[] => {
      const span = activitySpan(a);
      return span ? [{ date, title: a.title, startMin: span[0], endMin: span[1], effort: a.effort ?? null }] : [];
    })
    .sort((a, b) => a.startMin - b.startMin);
}

export const LATE_FINISH_MIN = 21 * 60 + 30;

export interface SessionFuel {
  date: LocalDate;
  title: string;
  startMin: number;
  endMin: number;
  /** minutes between the last meal before the session and the session start */
  preMealGapMin: number | null;
  /** minutes between the session end and the first meal after it */
  postMealGapMin: number | null;
  waterOnly: boolean;
}

export function sessionFuel(sessions: readonly Session[], meals: readonly Meal[], water: readonly WaterLog[]): SessionFuel[] {
  return sessions.map((s) => {
    const dayMeals = meals.filter((m) => alive(m) && m.date === s.date).map((m) => hhmmToMinutes(m.time)).filter((x): x is number => x !== null);
    const before = dayMeals.filter((t) => t <= s.startMin);
    const after = dayMeals.filter((t) => t >= s.endMin);
    const pre = before.length ? s.startMin - Math.max(...before) : null;
    const post = after.length ? Math.min(...after) - s.endMin : null;
    const near = dayMeals.some((t) => t >= s.startMin - 240 && t <= s.endMin + 120);
    const waterDay = water.some((w) => alive(w) && w.date === s.date && w.amount > 0);
    return { date: s.date, title: s.title, startMin: s.startMin, endMin: s.endMin, preMealGapMin: pre, postMealGapMin: post, waterOnly: !near && waterDay };
  });
}

export const waterMl = (w: WaterLog) => (w.unit === 'ml' ? w.amount : w.amount * 250);

export interface WatchFlag { text: string }

/** Watch line: soreness ≥ 4 two days running, same sore area on 3+ days, energy ≤ 2 two days running. */
export function watchFlags(nights: readonly SleepLog[]): string[] {
  const sorted = [...nights].sort((a, b) => a.date.localeCompare(b.date));
  const out: string[] = [];
  const consec = (a: SleepLog, b: SleepLog) => addDays(a.date, 1) === b.date;
  const soreRuns: string[] = [];
  const energyRuns: string[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1]!; const c = sorted[i]!;
    if (!consec(p, c)) continue;
    if (p.soreness >= 4 && c.soreness >= 4) soreRuns.push(`${dowOf(p.date)}–${dowOf(c.date)}`);
    if (p.energy <= 2 && c.energy <= 2) energyRuns.push(`${dowOf(p.date)}–${dowOf(c.date)}`);
  }
  if (soreRuns.length) out.push(`soreness 4+ two days running (${soreRuns.join(', ')})`);
  const areas = new Map<string, Set<string>>();
  for (const n of sorted) for (const a of n.sorenessAreas ?? []) {
    const k = a.trim(); if (!k) continue;
    const key = k.toLowerCase();
    if (!areas.has(key)) areas.set(key, new Set());
    areas.get(key)!.add(n.date);
  }
  const repeated = [...areas.entries()].filter(([, s]) => s.size >= 3);
  if (repeated.length) out.push(`same sore area on 3+ days (${repeated.map(([k, s]) => `${k} ${s.size} days`).join(', ')})`);
  if (energyRuns.length) out.push(`energy 2 or below two days running (${energyRuns.join(', ')})`);
  return out;
}

export function painLine(nights: readonly SleepLog[]): string | null {
  const flagged = nights.filter((n) => n.painFlag);
  if (!flagged.length) return null;
  const byArea = new Map<string, string[]>();
  for (const n of flagged) {
    const area = n.painArea?.trim() || 'area not given';
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area)!.push(dowOf(n.date));
  }
  return `PAIN FLAGGED: ${[...byArea.entries()].map(([a, d]) => `${a}, ${joinDays(d)}`).join('; ')}`;
}

export function missedBreakfastDays(days: readonly LocalDate[], nights: readonly SleepLog[], meals: readonly Meal[]): LocalDate[] {
  const out: LocalDate[] = [];
  for (const d of days) {
    const n = nights.find((s) => alive(s) && s.date === d);
    if (!n) continue;
    const wake = hhmmToMinutes(n.wakeTime);
    if (wake === null) continue;
    const dayMeals = meals.filter((m) => alive(m) && m.date === d);
    if (!dayMeals.length) continue; // nothing logged that day: unknown, not "missed"
    const ok = dayMeals.some((m) => { const t = hhmmToMinutes(m.time); return t !== null && t >= wake - 30 && t <= wake + 60; });
    if (!ok) out.push(d);
  }
  return out;
}

export function phoneOffNights(days: readonly LocalDate[], checkins: readonly RecoveryCheckin[]): { hit: number; logged: number } {
  const live = checkins.filter((c) => alive(c) && days.includes(c.date));
  return { hit: live.filter((c) => c.items.some((i) => i.done && isPhoneOffItem(i.title))).length, logged: live.length };
}

export { weekDays };
