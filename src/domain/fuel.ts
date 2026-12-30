/**
 * Fuel domain logic (phase 2, for FUEL). Pure functions. Protein is only ever what he typed in; nothing is estimated.
 */
import type { LocalDate } from './dates';
import { hhmmToMinutes, type Activity } from './workouts';
import { isRecoveryActivity, round1, weekDays } from './recovery';
import type { Meal, WaterLog } from './wellbeing';

const alive = <T extends { deletedAt?: string | null }>(x: T) => !x.deletedAt;

export const LATE_DINNER_MIN = 21 * 60; // dinners after 21:00
export const VERY_LATE_DINNER_MIN = 23 * 60; // dinners after 23:00 (flagged: hurt sleep)

const TEAM_PRACTICE = /\b(team\s+practice|practice|game|training|camp)\b/i;

export function mealsOn(meals: readonly Meal[], date: LocalDate): Meal[] {
  return meals.filter((m) => alive(m) && m.date === date).sort((a, b) => a.time.localeCompare(b.time) || a.createdAt.localeCompare(b.createdAt));
}

/** Recent distinct meals (by type + foods text), newest first, for quick-add. */
export function recentMeals(meals: readonly Meal[], limit = 6): Meal[] {
  const seen = new Set<string>();
  const out: Meal[] = [];
  const sorted = meals.filter(alive).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.createdAt.localeCompare(a.createdAt));
  for (const m of sorted) {
    const k = m.mealType + '|' + m.foods.trim().toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}

export function isTrainingDay(date: LocalDate, workouts: readonly { date: LocalDate; deletedAt?: string | null }[], activities: readonly Activity[]): boolean {
  if (workouts.some((w) => alive(w) && w.date === date)) return true;
  return activities.some((a) => alive(a) && a.date === date && !a.workoutId && TEAM_PRACTICE.test(a.title) && !isRecoveryActivity(a));
}

export interface FuelDay {
  date: LocalDate;
  meals: Meal[];
  mealCount: number;
  firstMeal: string | null;
  lastMeal: string | null;
  /** Minutes between first and last meal, or null if fewer than 2 meals. */
  eatingWindowMin: number | null;
  water: WaterLog | null;
  trainingDay: boolean;
  preWorkout: boolean;
  postWorkout: boolean;
  lateDinners: Meal[];
  veryLateDinners: Meal[];
  proteinLoggedG: number | null;
}

export interface FuelWeek {
  from: LocalDate;
  to: LocalDate;
  days: FuelDay[];
  daysWithMeals: number;
  totalMeals: number;
  avgMealsPerLoggedDay: number | null;
  lateDinners: { date: LocalDate; time: string }[];
  veryLateDinners: { date: LocalDate; time: string }[];
  waterDaysLogged: number;
  waterAvgGlasses: number | null;
  waterAvgMl: number | null;
  trainingDays: number;
  trainingDaysWithPre: number;
  trainingDaysWithPost: number;
  proteinLoggedDays: number;
}

export interface FuelInput {
  meals: readonly Meal[];
  water: readonly WaterLog[];
  workouts: readonly { date: LocalDate; deletedAt?: string | null }[];
  activities: readonly Activity[];
}

export function fuelDay(input: FuelInput, date: LocalDate): FuelDay {
  const meals = mealsOn(input.meals, date);
  const water = input.water.find((w) => alive(w) && w.date === date) ?? null;
  const mins = meals.map((m) => hhmmToMinutes(m.time)).filter((x): x is number => x !== null);
  const dinners = meals.filter((m) => m.mealType === 'dinner');
  const proteins = meals.map((m) => m.proteinG).filter((p): p is number => typeof p === 'number');
  return {
    date, meals, mealCount: meals.length,
    firstMeal: meals[0]?.time ?? null,
    lastMeal: meals.length ? meals[meals.length - 1]!.time : null,
    eatingWindowMin: mins.length >= 2 ? Math.max(...mins) - Math.min(...mins) : null,
    water,
    trainingDay: isTrainingDay(date, input.workouts, input.activities),
    preWorkout: meals.some((m) => m.mealType === 'pre_workout'),
    postWorkout: meals.some((m) => m.mealType === 'post_workout'),
    lateDinners: dinners.filter((m) => (hhmmToMinutes(m.time) ?? 0) > LATE_DINNER_MIN),
    veryLateDinners: dinners.filter((m) => (hhmmToMinutes(m.time) ?? 0) > VERY_LATE_DINNER_MIN),
    proteinLoggedG: proteins.length ? round1(proteins.reduce((a, b) => a + b, 0)) : null,
  };
}

export function fuelWeek(input: FuelInput, anyDayInWeek: LocalDate): FuelWeek {
  const dates = weekDays(anyDayInWeek);
  const days = dates.map((d) => fuelDay(input, d));
  const withMeals = days.filter((d) => d.mealCount > 0);
  const totalMeals = days.reduce((s, d) => s + d.mealCount, 0);
  const waters = days.map((d) => d.water).filter((w): w is WaterLog => !!w);
  const glasses = waters.filter((w) => w.unit === 'glasses').map((w) => w.amount);
  const ml = waters.filter((w) => w.unit === 'ml').map((w) => w.amount);
  const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const training = days.filter((d) => d.trainingDay);
  const late = days.flatMap((d) => d.lateDinners.map((m) => ({ date: d.date, time: m.time })));
  const veryLate = days.flatMap((d) => d.veryLateDinners.map((m) => ({ date: d.date, time: m.time })));
  return {
    from: dates[0]!, to: dates[6]!, days,
    daysWithMeals: withMeals.length,
    totalMeals,
    avgMealsPerLoggedDay: withMeals.length ? round1(totalMeals / withMeals.length) : null,
    lateDinners: late,
    veryLateDinners: veryLate,
    waterDaysLogged: waters.length,
    waterAvgGlasses: avg(glasses),
    waterAvgMl: avg(ml),
    trainingDays: training.length,
    trainingDaysWithPre: training.filter((d) => d.preWorkout).length,
    trainingDaysWithPost: training.filter((d) => d.postWorkout).length,
    proteinLoggedDays: days.filter((d) => d.proteinLoggedG !== null).length,
  };
}
