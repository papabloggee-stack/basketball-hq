/**
 * Phase 2 (30 Dec 2026): Recovery (sleep log, routine) for RESET and Fuel (meals, water) for FUEL.
 * Covers sleep duration across midnight, weekly aggregation, share text, and the additive v3 upgrade keeping v2 data.
 */
import { describe, expect, it } from 'vitest';
import { buildBackup } from '../../src/backup/backup';
import { listSafetySnapshots, openAppDb } from '../../src/db/db';
import { addLiftSet } from '../../src/db/repo/lifts';
import { addShot } from '../../src/db/repo/shots';
import { seedDefaults } from '../../src/db/repo/vocab';
import {
  addActivity, addActivityStep, createTemplate, saveTemplate, scheduleTemplate, setActivityStatus, toggleActivityStep, workoutTables,
} from '../../src/db/repo/workouts';
import {
  addMeal, getRecoveryRoutine, saveRecoveryCheckin, saveSleepLog, setRecoveryRoutine, setWater, wellbeingTables,
} from '../../src/db/repo/wellbeing';
import { APP_SCHEMA, V1_STORES, V2_STORES } from '../../src/db/schema';
import { createSaveTracker } from '../../src/db/saveTracker';
import { averageClock, clockSpreadMin, fmtDuration, halfTrend, recoveryWeek, sleepDurationMin } from '../../src/domain/recovery';
import { fuelDay, fuelWeek, recentMeals } from '../../src/domain/fuel';
import type { Meal, RecoveryCheckin, SleepLog } from '../../src/domain/wellbeing';
import type { Activity } from '../../src/domain/workouts';
import { buildFuelSummary, buildResetSummary } from '../../src/share/wellbeing';
import { uniqueName } from './helpers';

const ts = '2026-12-28T10:00:00.000Z';
const baseRec = (id: string) => ({ id, createdAt: ts, updatedAt: ts, deletedAt: null, deleteBatchId: null });

function sleep(id: string, date: string, bedtime: string, wakeTime: string, quality = 3, soreness = 2, energy = 3, areas?: string[]): SleepLog {
  return { ...baseRec(id), date, bedtime, wakeTime, durationMin: sleepDurationMin(bedtime, wakeTime)!, quality: quality as 1, soreness: soreness as 1, energy: energy as 1, ...(areas ? { sorenessAreas: areas } : {}) };
}
function meal(id: string, date: string, time: string, mealType: Meal['mealType'], foods: string, proteinG: number | null = null): Meal {
  return { ...baseRec(id), date, time, mealType, foods, proteinG };
}
function activity(id: string, date: string, title: string, status: Activity['status'] = 'planned', workoutId: string | null = null, plannedDurationMin: number | null = null): Activity {
  return { ...baseRec(id), weekStart: '2026-12-28', date, typeId: 'x', title, plannedStartMin: null, plannedDurationMin, status, completedAt: null, notes: '', sortOrder: 0, workoutId, rescheduledFromDate: null };
}

describe('sleep duration across midnight', () => {
  it('computes normal, midnight-crossing and after-midnight bedtimes', () => {
    expect(sleepDurationMin('23:30', '07:00')).toBe(450);
    expect(sleepDurationMin('22:00', '06:30')).toBe(510);
    expect(sleepDurationMin('00:30', '08:00')).toBe(450);
    expect(sleepDurationMin('01:15', '07:45')).toBe(390);
    expect(sleepDurationMin('2330', '0700')).toBe(450);
  });
  it('rejects invalid or identical times', () => {
    expect(sleepDurationMin('25:00', '07:00')).toBeNull();
    expect(sleepDurationMin('', '07:00')).toBeNull();
    expect(sleepDurationMin('07:00', '07:00')).toBeNull();
  });
  it('formats durations', () => {
    expect(fmtDuration(450)).toBe('7h 30m');
    expect(fmtDuration(480)).toBe('8h');
    expect(fmtDuration(null)).toBe('—');
  });
  it('averages clock times across midnight', () => {
    expect(averageClock([23 * 60 + 30, 30], 22 * 60)).toBe(0);
    expect(averageClock([23 * 60, 23 * 60 + 30, 0], 22 * 60)).toBe(23 * 60 + 30);
    expect(averageClock([7 * 60, 8 * 60], 8 * 60)).toBe(7 * 60 + 30);
    expect(averageClock([], 0)).toBeNull();
    expect(clockSpreadMin([23 * 60, 60], 22 * 60)).toBe(60);
    expect(clockSpreadMin([23 * 60], 22 * 60)).toBeNull();
  });
  it('trend compares earlier and later halves', () => {
    expect(halfTrend([2, 2, 4, 4])).toEqual({ first: 2, second: 4, direction: 'up' });
    expect(halfTrend([4, 3, 2])).toEqual({ first: 3.5, second: 2, direction: 'down' });
    expect(halfTrend([3])).toBeNull();
  });
});

// Week Mon 28 Dec 2026 – Sun 3 Jan 2027
const nights: SleepLog[] = [
  sleep('s1', '2026-12-28', '23:00', '07:00', 4, 2, 4),            // 8h
  sleep('s2', '2026-12-29', '23:30', '06:30', 3, 3, 3, ['Quads']),  // 7h
  sleep('s3', '2026-12-31', '00:30', '07:30', 3, 4, 2, ['Quads', 'Knees']), // 7h
  sleep('s4', '2027-01-02', '22:30', '07:00', 5, 3, 4),            // 8h 30m
  sleep('s5', '2027-01-05', '23:00', '07:00'),                     // next week, ignored
  { ...sleep('s6', '2026-12-30', '23:00', '07:00'), deletedAt: ts }, // deleted, ignored
];
const checkins: RecoveryCheckin[] = [
  { ...baseRec('c1'), date: '2026-12-28', items: [{ id: 'a', title: 'Stretch', done: true }, { id: 'b', title: 'Mobility', done: false }] },
  { ...baseRec('c2'), date: '2026-12-30', items: [{ id: 'a', title: 'Stretch', done: true }, { id: 'b', title: 'Mobility', done: true }] },
  { ...baseRec('c3'), date: '2026-12-31', items: [{ id: 'a', title: 'Stretch', done: false }] },
];
const activities: Activity[] = [
  activity('a1', '2026-12-29', 'Stretch', 'completed'),
  activity('a2', '2026-12-31', 'Mobility', 'planned'),
  activity('a3', '2026-12-29', 'Team practice', 'completed', null, 90),
  activity('a4', '2026-12-30', 'Study', 'completed'),
  activity('a5', '2026-12-28', 'Shooting Workout', 'completed', 'w1', 60),
];
const workouts = [
  { id: 'w1', date: '2026-12-28', status: 'completed', deletedAt: null, activityId: 'a5' },
  { id: 'w2', date: '2026-12-30', status: 'in_progress', deletedAt: null, activityId: null },
  { id: 'w3', date: '2027-01-06', status: 'completed', deletedAt: null, activityId: null },
];

describe('recovery weekly aggregation', () => {
  const w = recoveryWeek({ sleepLogs: nights, checkins, activities, workouts }, '2026-12-30');
  it('uses Monday–Sunday and ignores other weeks and deleted rows', () => {
    expect([w.from, w.to]).toEqual(['2026-12-28', '2027-01-03']);
    expect(w.nightsLogged).toBe(4);
  });
  it('averages sleep, bed and wake times, counts nights under 8h', () => {
    expect(w.avgSleepMin).toBe((480 + 420 + 420 + 510) / 4);
    expect(w.nightsUnder8h).toBe(2);
    // bedtimes 23:00, 23:30, 00:30, 22:30 → average 23:22.5 → 23:23 (rounded)
    expect(w.avgBedMin).toBe(23 * 60 + 23);
    expect(w.avgWakeMin).toBe(7 * 60);
    expect(w.bedSpreadMin).toBeGreaterThan(0);
  });
  it('summarises soreness/energy, sore areas and trends', () => {
    expect(w.avgSoreness).toBe(3);
    expect(w.avgEnergy).toBe(3.25);
    expect(w.soreAreas).toEqual([{ area: 'Quads', count: 2 }, { area: 'Knees', count: 1 }]);
    expect(w.sorenessTrend?.direction).toBe('up');
  });
  it('counts recovery routine and scheduled recovery, plus training load', () => {
    expect(w.routineDaysDone).toBe(2);
    expect(w.routineItemsDone).toBe(3);
    expect(w.scheduledRecoveryDone).toBe(1);
    expect(w.scheduledRecoveryTotal).toBe(2);
    expect(w.trainingDays).toBe(3); // 28 (workout), 29 (team practice), 30 (workout)
    expect(w.workoutsDone).toBe(1);
  });
  it('empty week reports no data instead of zeros pretending to be data', () => {
    const e = recoveryWeek({ sleepLogs: [], checkins: [], activities: [], workouts: [] }, '2026-12-30');
    expect(e.avgSleepMin).toBeNull();
    expect(e.avgBedMin).toBeNull();
    expect(buildResetSummary(e)).toContain('No sleep logged this week.');
  });
});

const meals: Meal[] = [
  meal('m1', '2026-12-28', '08:00', 'breakfast', 'Oats with milk, banana'),
  meal('m2', '2026-12-28', '13:00', 'lunch', 'Rice, lentils, salad', 20),
  meal('m3', '2026-12-28', '17:00', 'pre_workout', 'Greek yoghurt, toast'),
  meal('m4', '2026-12-28', '21:30', 'dinner', 'Pasta with cheese'),
  meal('m5', '2026-12-29', '09:00', 'breakfast', 'Oats with milk, banana'),
  meal('m6', '2026-12-29', '23:30', 'dinner', 'Omelette from egg whites'),
  meal('m7', '2026-12-30', '21:00', 'dinner', 'Cottage cheese, bread'),
  meal('m8', '2026-12-30', '15:00', 'snack', 'Apple'),
  { ...meal('m9', '2026-12-30', '12:00', 'lunch', 'deleted meal'), deletedAt: ts },
  meal('m10', '2027-01-04', '12:00', 'lunch', 'next week'),
];
const water = [
  { ...baseRec('h1'), date: '2026-12-28', amount: 8, unit: 'glasses' as const },
  { ...baseRec('h2'), date: '2026-12-29', amount: 6, unit: 'glasses' as const },
  { ...baseRec('h3'), date: '2026-12-30', amount: 1500, unit: 'ml' as const },
];

describe('fuel weekly aggregation', () => {
  const input = { meals, water, workouts, activities };
  const w = fuelWeek(input, '2026-12-30');
  it('counts meals per day and averages over logged days', () => {
    expect(w.daysWithMeals).toBe(3);
    expect(w.totalMeals).toBe(8);
    expect(w.avgMealsPerLoggedDay).toBe(2.7);
  });
  it('flags dinners after 21:00 and after 23:00 (strictly after)', () => {
    expect(w.lateDinners).toEqual([{ date: '2026-12-28', time: '21:30' }, { date: '2026-12-29', time: '23:30' }]);
    expect(w.veryLateDinners).toEqual([{ date: '2026-12-29', time: '23:30' }]);
  });
  it('averages water per unit', () => {
    expect(w.waterDaysLogged).toBe(3);
    expect(w.waterAvgGlasses).toBe(7);
    expect(w.waterAvgMl).toBe(1500);
  });
  it('checks pre/post-workout fueling on training days and eating windows', () => {
    expect(w.trainingDays).toBe(3);
    expect(w.trainingDaysWithPre).toBe(1);
    expect(w.trainingDaysWithPost).toBe(0);
    const d = fuelDay(input, '2026-12-28');
    expect([d.firstMeal, d.lastMeal, d.eatingWindowMin]).toEqual(['08:00', '21:30', 810]);
    expect(d.proteinLoggedG).toBe(20);
    expect(fuelDay(input, '2026-12-30').proteinLoggedG).toBeNull();
  });
  it('recent meals are distinct, newest first', () => {
    const r = recentMeals(meals);
    expect(r.map((m) => m.foods)).toEqual(['next week', 'Cottage cheese, bread', 'Apple', 'Omelette from egg whites', 'Oats with milk, banana', 'Pasta with cheese']);
  });
});

describe('share text', () => {
  it('RESET summary', () => {
    const text = buildResetSummary(recoveryWeek({ sleepLogs: nights, checkins, activities, workouts }, '2026-12-30'));
    expect(text).toContain('BASKETBALL HQ — weekly recovery summary for RESET');
    expect(text).toContain('Week: Mon 28 Dec 2026 – Sun 3 Jan 2027');
    expect(text).toContain('Nights logged: 4 of 7');
    expect(text).toContain('Average sleep: 7h 38m');
    expect(text).toContain('Average lights out: 23:23');
    expect(text).toContain('Nights under 8h: 2 of 4');
    expect(text).toContain('- Tue 29 Dec: 23:30–06:30, 7h · quality 3/5 · soreness 3/5 · energy 3/5 · sore: Quads');
    expect(text).toContain('Recovery routine: 2/7 days');
    expect(text).toContain('Scheduled stretch / mobility / recovery activities: 1 of 2 done');
    expect(text).toContain('Training days: 3 · workouts completed: 1');
  });
  it('FUEL summary', () => {
    const text = buildFuelSummary(fuelWeek({ meals, water, workouts, activities }, '2026-12-30'));
    expect(text).toContain('BASKETBALL HQ — weekly food summary for FUEL');
    expect(text).toContain('Days with meals logged: 3 of 7 · total meals: 8');
    expect(text).toContain('Dinners after 21:00: 2 (Mon 28 Dec 21:30, Tue 29 Dec 23:30)');
    expect(text).toContain('Dinners after 23:00: 1 (Tue 29 Dec 23:30) — dinners after 23:00 can hurt sleep');
    expect(text).toContain('2000 ml (8 glasses)');
    expect(text).toContain('Training days: 3 · with a pre-workout meal: 1 · with a post-workout meal: 0');
    expect(text).toContain('- Mon 28 Dec: first 08:00 · last 21:30 · window 13h 30m');
    expect(text).toContain('13:00 Lunch: Rice, lentils, salad · 20 g protein (logged)');
    expect(text).not.toContain('deleted meal');
    expect(text).not.toMatch(/kcal|calories/i);
  });
});

describe('schema v3 (phase 2) keeps existing v2 data unchanged', () => {
  const V2_ONLY = [{ version: 1, stores: V1_STORES }, { version: 2, stores: V2_STORES }];
  it('a v2 phone database with workouts, drills, shots, liftSets and activities opens as v3 untouched', async () => {
    const name = uniqueName('p2-mig');
    const safetyName = `${name}-s`;
    const t = createSaveTracker();
    const v2 = await openAppDb({ name, versions: V2_ONLY, safetyName });
    await seedDefaults(v2);
    const tpl = await createTemplate(v2, 'Gym', t, 'gym');
    await saveTemplate(v2, tpl.id, { nodes: [{ key: 'sq', parentKey: null, sortOrder: 10, name: 'Back Squat', drillId: null, category: null, setSize: 10, kind: 'lift', group: 'gym', lift: { sets: 3, reps: '5', weightKg: 60 } }] }, t);
    const gym = await scheduleTemplate(v2, { templateId: tpl.id, date: '2026-12-28', plannedStartMin: 960, plannedDurationMin: 60 }, t);
    await addLiftSet(v2, { drillEntryId: gym.entries[0]!.id, reps: 5, weightKg: 60, done: true }, t);
    const st = await createTemplate(v2, 'Shooting', t);
    await saveTemplate(v2, st.id, { nodes: [{ key: 'a', parentKey: null, sortOrder: 10, name: '3 point shots', drillId: null, category: 'three', setSize: 20 }] }, t);
    const sh = await scheduleTemplate(v2, { templateId: st.id, date: '2026-12-29', plannedStartMin: 1080, plannedDurationMin: 60 }, t);
    await addShot(v2, { date: '2026-12-29', category: 'three', locationId: 'sys-loc-3-top', shotTypeId: 'sys-type-stationary', makes: 9, attempts: 20, workoutId: sh.workout.id, drillEntryId: sh.entries[0]!.id }, t);
    const stretch = await addActivity(v2, { title: 'Stretch', typeId: 'custom', date: '2026-12-29', plannedStartMin: 420, plannedDurationMin: 15, steps: [{ id: 'st1', title: 'Hip openers', done: false }] }, t);
    await addActivityStep(v2, stretch.id, 'Hamstring stretch', t);
    await toggleActivityStep(v2, stretch.id, 'st1', t);
    await setActivityStatus(v2, stretch.id, 'completed', t);
    const before = await buildBackup(v2);
    expect(before.schemaVersion).toBe(2);
    for (const tb of ['workouts', 'workoutTemplates', 'shotEntries', 'liftSets', 'activities', 'drillEntries']) expect(before.tables[tb]!.length).toBeGreaterThan(0);
    v2.close();

    const v3 = await openAppDb({ name, versions: APP_SCHEMA, safetyName });
    expect(v3.verno).toBe(4);
    const after = await buildBackup(v3);
    for (const [table, rows] of Object.entries(before.tables)) expect(after.tables[table], table).toEqual(rows);
    for (const tb of ['sleepLogs', 'recoveryCheckins', 'meals', 'waterLogs']) expect(after.tables[tb]).toEqual([]);
    const snaps = await listSafetySnapshots(safetyName);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]!.backup.schemaVersion).toBe(2);

    // new tables work next to the old data
    const s = await saveSleepLog(v3, { date: '2026-12-30', bedtime: '23:30', wakeTime: '07:00', quality: 4, soreness: 2, energy: 4 }, t);
    expect(s.durationMin).toBe(450);
    const s2 = await saveSleepLog(v3, { date: '2026-12-30', bedtime: '23:00', wakeTime: '07:00', quality: 3, soreness: 2, energy: 3 }, t);
    expect(s2.id).toBe(s.id); // one log per night
    expect(await wellbeingTables(v3).sleepLogs.count()).toBe(1);
    await expect(saveSleepLog(v3, { date: '2026-12-30', bedtime: '7pm', wakeTime: '07:00', quality: 3, soreness: 2, energy: 3 }, t)).rejects.toThrow();
    await expect(saveSleepLog(v3, { date: '2026-12-30', bedtime: '23:00', wakeTime: '07:00', quality: 6, soreness: 2, energy: 3 }, t)).rejects.toThrow();
    expect(await getRecoveryRoutine(v3)).toEqual(['Stretch', 'Mobility', 'Phone off 30+ min before lights out']);
    await setRecoveryRoutine(v3, ['Stretch', 'Foam rolling', 'stretch'], t);
    expect(await getRecoveryRoutine(v3)).toEqual(['Stretch', 'Foam rolling']);
    await saveRecoveryCheckin(v3, '2026-12-30', [{ id: 'x', title: 'Stretch', done: true }], t);
    const m = await addMeal(v3, { date: '2026-12-30', time: '8:05', mealType: 'breakfast', foods: 'Oats with milk' }, t);
    expect(m.time).toBe('08:05');
    expect(m.proteinG).toBeNull(); // never estimated
    await setWater(v3, '2026-12-30', 7, 'glasses', t);
    const final = await buildBackup(v3);
    // settings gains only the new 'recoveryRoutine' key; the existing 'app' settings row and every other old table are unchanged
    for (const [table, rows] of Object.entries(before.tables)) if (table !== 'settings') expect(final.tables[table], table).toEqual(rows);
    expect(final.tables.settings!.find((r) => (r as { key: string }).key === 'app')).toEqual(before.tables.settings!.find((r) => (r as { key: string }).key === 'app'));
    expect(final.tables.settings!.map((r) => (r as { key: string }).key).sort()).toEqual(['app', 'recoveryRoutine']);
    expect((await workoutTables(v3).activities.get(stretch.id))!.steps!.length).toBe(2);
    v3.close();
  });
});
