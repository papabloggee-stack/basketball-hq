/**
 * Phase 2 data types: Recovery (for RESET) and Fuel (for FUEL). Schema v3, additive tables only.
 * All records use the shared BaseRecord fields (soft delete via deletedAt).
 */
import type { BaseRecord } from './types';
import type { LocalDate } from './dates';

export type Rating5 = 1 | 2 | 3 | 4 | 5;

/** One night's sleep. `date` = the morning he woke up (the night before → that morning). */
export interface SleepLog extends BaseRecord {
  date: LocalDate;
  /** 24h 'HH:MM' */
  bedtime: string;
  /** 24h 'HH:MM' */
  wakeTime: string;
  /** Computed from bedtime/wakeTime, across midnight when needed. */
  durationMin: number;
  quality: Rating5;
  soreness: Rating5;
  /** Optional body areas that are sore (free text labels). */
  sorenessAreas?: string[];
  energy: Rating5;
  notes?: string;
  /** Optional: pain (not just soreness) that night, with body area. Additive only. */
  painFlag?: boolean;
  painArea?: string;
  /** Optional nap that day, with minutes. Additive only. */
  nap?: boolean;
  napMin?: number | null;
}

export interface RecoveryItem {
  id: string;
  title: string;
  done: boolean;
}

/** Recovery routine check-in for one day: the configurable routine list with done flags. */
export interface RecoveryCheckin extends BaseRecord {
  date: LocalDate;
  items: RecoveryItem[];
}

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack', 'pre_workout', 'post_workout'] as const;
export type MealType = (typeof MEAL_TYPES)[number];
export const MEAL_TYPE_LABEL: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  pre_workout: 'Pre-workout',
  post_workout: 'Post-workout',
};

export interface Meal extends BaseRecord {
  date: LocalDate;
  /** 24h 'HH:MM' */
  time: string;
  mealType: MealType;
  foods: string;
  portion?: string;
  notes?: string;
  /** Only if he entered it himself. Never estimated by the app. */
  proteinG?: number | null;
}

export type WaterUnit = 'glasses' | 'ml';

/** Water intake for one day, in the unit he chose that day. */
export interface WaterLog extends BaseRecord {
  date: LocalDate;
  amount: number;
  unit: WaterUnit;
}

/** Settings keys (settings table is key/value, so no schema change). */
export const RECOVERY_ROUTINE_KEY = 'recoveryRoutine';
export const DEFAULT_RECOVERY_ROUTINE = ['Stretch', 'Mobility', 'Phone off 30+ min before lights out'];
export const SORENESS_AREA_CHOICES = ['Neck', 'Shoulders', 'Back', 'Hips', 'Quads', 'Hamstrings', 'Calves', 'Knees', 'Ankles', 'Feet'];
