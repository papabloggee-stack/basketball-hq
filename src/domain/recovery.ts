/**
 * Recovery domain logic (phase 2, for RESET). Pure functions: no database, no network.
 * Sleep duration is computed across midnight; weekly numbers only use nights/days that were logged.
 */
import { addDays, weekStartOf, type LocalDate } from './dates';
import { hhmmToMinutes, minutesToHhmm, type Activity } from './workouts';
import type { RecoveryCheckin, SleepLog } from './wellbeing';

const alive = <T extends { deletedAt?: string | null }>(x: T) => !x.deletedAt;

/** Minutes slept from bedtime to wake time (24h 'HH:MM'). Wake at or before bedtime means the sleep crossed midnight. */
export function sleepDurationMin(bedtime: string, wakeTime: string): number | null {
  const b = hhmmToMinutes(bedtime);
  const w = hhmmToMinutes(wakeTime);
  if (b === null || w === null) return null;
  if (b === w) return null; // same time: not a valid night
  return w > b ? w - b : w + 1440 - b;
}

export function fmtDuration(min: number | null): string {
  if (min === null) return '—';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
}

/**
 * Average clock time of times that may straddle midnight (e.g. 23:30 and 00:30 → 00:00).
 * Times are mapped onto a line centred on `anchorMin` (bedtimes around 22:00, wake times around 08:00).
 */
export function averageClock(timesMin: readonly number[], anchorMin: number): number | null {
  if (!timesMin.length) return null;
  const shifted = timesMin.map((t) => {
    let d = t - anchorMin;
    while (d > 720) d -= 1440;
    while (d <= -720) d += 1440;
    return d;
  });
  const mean = shifted.reduce((a, b) => a + b, 0) / shifted.length;
  return Math.round(((mean + anchorMin) % 1440 + 1440) % 1440);
}

/** Population standard deviation of clock times around their circular average, in minutes (lower = more consistent). */
export function clockSpreadMin(timesMin: readonly number[], anchorMin: number): number | null {
  if (timesMin.length < 2) return null;
  const avg = averageClock(timesMin, anchorMin)!;
  const diffs = timesMin.map((t) => {
    let d = t - avg;
    while (d > 720) d -= 1440;
    while (d <= -720) d += 1440;
    return d;
  });
  const v = diffs.reduce((a, d) => a + d * d, 0) / diffs.length;
  return Math.round(Math.sqrt(v));
}

export const BED_ANCHOR = 22 * 60;
export const WAKE_ANCHOR = 8 * 60;
export const SLEEP_TARGET_MIN = 8 * 60;

export interface Trend {
  first: number;
  second: number;
  direction: 'up' | 'down' | 'steady';
}

/** Compare the average of the earlier half of logged values with the later half. Needs ≥ 2 values. */
export function halfTrend(values: readonly number[]): Trend | null {
  if (values.length < 2) return null;
  const mid = Math.floor(values.length / 2);
  const avg = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const first = avg(values.slice(0, values.length - mid));
  const second = avg(values.slice(values.length - mid));
  const diff = second - first;
  return { first: round1(first), second: round1(second), direction: Math.abs(diff) < 0.25 ? 'steady' : diff > 0 ? 'up' : 'down' };
}

export const round1 = (n: number) => Math.round(n * 10) / 10;
const avgOrNull = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Monday..Sunday of the week containing d. */
export function weekDays(d: LocalDate): LocalDate[] {
  const s = weekStartOf(d);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

const RECOVERY_WORDS = /\b(stretch\w*|mobil\w*|recovery|recover|foam\s*roll\w*|yoga|cool[- ]?down)\b/i;
export function isRecoveryActivity(a: Pick<Activity, 'title' | 'workoutId'>): boolean {
  return !a.workoutId && RECOVERY_WORDS.test(a.title);
}
const TEAM_PRACTICE = /\b(team\s+practice|practice|game|training|camp)\b/i;

export interface TrainingLoadDay {
  date: LocalDate;
  workouts: number;
  workoutsDone: number;
  trainingActivities: number;
  plannedMin: number;
}

export interface RecoveryWeek {
  from: LocalDate;
  to: LocalDate;
  days: LocalDate[];
  nights: SleepLog[];
  nightsLogged: number;
  avgSleepMin: number | null;
  avgBedMin: number | null;
  avgWakeMin: number | null;
  bedSpreadMin: number | null;
  wakeSpreadMin: number | null;
  nightsUnder8h: number;
  avgQuality: number | null;
  avgSoreness: number | null;
  avgEnergy: number | null;
  sorenessTrend: Trend | null;
  energyTrend: Trend | null;
  soreAreas: { area: string; count: number }[];
  routineDaysDone: number;
  routineItemsDone: number;
  scheduledRecoveryDone: number;
  scheduledRecoveryTotal: number;
  load: TrainingLoadDay[];
  trainingDays: number;
  workoutsDone: number;
}

export interface RecoveryInput {
  sleepLogs: readonly SleepLog[];
  checkins: readonly RecoveryCheckin[];
  activities: readonly Activity[];
  workouts: readonly { date: LocalDate; status: string; deletedAt?: string | null; activityId?: string | null }[];
}

export function recoveryWeek(input: RecoveryInput, anyDayInWeek: LocalDate): RecoveryWeek {
  const days = weekDays(anyDayInWeek);
  const from = days[0]!;
  const to = days[6]!;
  const inWeek = (d: LocalDate) => d >= from && d <= to;
  const nights = input.sleepLogs.filter((s) => alive(s) && inWeek(s.date)).sort((a, b) => a.date.localeCompare(b.date));
  const beds = nights.map((n) => hhmmToMinutes(n.bedtime)).filter((x): x is number => x !== null);
  const wakes = nights.map((n) => hhmmToMinutes(n.wakeTime)).filter((x): x is number => x !== null);

  const areas = new Map<string, number>();
  for (const n of nights) for (const a of n.sorenessAreas ?? []) {
    const k = a.trim();
    if (k) areas.set(k, (areas.get(k) ?? 0) + 1);
  }

  const checkins = input.checkins.filter((c) => alive(c) && inWeek(c.date));
  const routineDaysDone = checkins.filter((c) => c.items.some((i) => i.done)).length;
  const routineItemsDone = checkins.reduce((s, c) => s + c.items.filter((i) => i.done).length, 0);

  const acts = input.activities.filter((a) => alive(a) && inWeek(a.date));
  const recActs = acts.filter(isRecoveryActivity);
  const workouts = input.workouts.filter((w) => alive(w) && inWeek(w.date));

  const load: TrainingLoadDay[] = days.map((date) => {
    const ws = workouts.filter((w) => w.date === date);
    const ta = acts.filter((a) => a.date === date && !a.workoutId && TEAM_PRACTICE.test(a.title) && !isRecoveryActivity(a));
    const plannedMin = acts.filter((a) => a.date === date && (a.workoutId || ta.includes(a))).reduce((s, a) => s + (a.plannedDurationMin ?? 0), 0);
    return { date, workouts: ws.length, workoutsDone: ws.filter((w) => w.status === 'completed').length, trainingActivities: ta.length, plannedMin };
  });

  return {
    from, to, days, nights,
    nightsLogged: nights.length,
    avgSleepMin: avgOrNull(nights.map((n) => n.durationMin)),
    avgBedMin: averageClock(beds, BED_ANCHOR),
    avgWakeMin: averageClock(wakes, WAKE_ANCHOR),
    bedSpreadMin: clockSpreadMin(beds, BED_ANCHOR),
    wakeSpreadMin: clockSpreadMin(wakes, WAKE_ANCHOR),
    nightsUnder8h: nights.filter((n) => n.durationMin < SLEEP_TARGET_MIN).length,
    avgQuality: avgOrNull(nights.map((n) => n.quality)),
    avgSoreness: avgOrNull(nights.map((n) => n.soreness)),
    avgEnergy: avgOrNull(nights.map((n) => n.energy)),
    sorenessTrend: halfTrend(nights.map((n) => n.soreness)),
    energyTrend: halfTrend(nights.map((n) => n.energy)),
    soreAreas: [...areas.entries()].map(([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area)),
    routineDaysDone,
    routineItemsDone,
    scheduledRecoveryDone: recActs.filter((a) => a.status === 'completed').length,
    scheduledRecoveryTotal: recActs.length,
    load,
    trainingDays: load.filter((l) => l.workouts > 0 || l.trainingActivities > 0).length,
    workoutsDone: workouts.filter((w) => w.status === 'completed').length,
  };
}

export const clockText = (min: number | null) => (min === null ? '—' : minutesToHhmm(min));
