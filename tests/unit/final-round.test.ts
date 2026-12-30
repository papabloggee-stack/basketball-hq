/** Final fix round (30 Dec 2026): RESET/FUEL review lines, pain flag, dinner-to-bed gap, migration keeps data. */
import { describe, expect, it } from 'vitest';
import { buildBackup } from '../../src/backup/backup';
import { openAppDb } from '../../src/db/db';
import { saveSleepLog, saveBodyWeight, getBodyWeights, setSleepTargets, getSleepTargets, wellbeingTables } from '../../src/db/repo/wellbeing';
import { APP_SCHEMA } from '../../src/db/schema';
import { createSaveTracker } from '../../src/db/saveTracker';
import { sleepDurationMin, recoveryWeek } from '../../src/domain/recovery';
import { fuelWeek } from '../../src/domain/fuel';
import { dinnerGapForNight, painLine, watchFlags } from '../../src/domain/phase2';
import type { Meal, RecoveryCheckin, SleepLog } from '../../src/domain/wellbeing';
import type { Activity } from '../../src/domain/workouts';
import { buildFuelSummary, buildResetSummary } from '../../src/share/wellbeing';
import { uniqueName } from './helpers';

const ts = '2026-12-28T10:00:00.000Z';
const baseRec = (id: string) => ({ id, createdAt: ts, updatedAt: ts, deletedAt: null, deleteBatchId: null });
function sleep(id: string, date: string, bedtime: string, wakeTime: string, extra: Partial<SleepLog> = {}): SleepLog {
  return { ...baseRec(id), date, bedtime, wakeTime, durationMin: sleepDurationMin(bedtime, wakeTime)!, quality: 3, soreness: 2, energy: 3, ...extra };
}
function meal(id: string, date: string, time: string, mealType: Meal['mealType'], foods = 'food'): Meal {
  return { ...baseRec(id), date, time, mealType, foods, proteinG: null };
}
function activity(id: string, date: string, title: string, start: number | null, dur: number | null, effort: number | null = null): Activity {
  return { ...baseRec(id), weekStart: '2026-12-28', date, typeId: 'x', title, plannedStartMin: start, plannedDurationMin: dur, status: 'completed', completedAt: null, notes: '', sortOrder: 0, workoutId: null, rescheduledFromDate: null, effort };
}

// Nights end on the morning date: Tue 29 Dec morning = Monday night.
const nights: SleepLog[] = [
  sleep('s1', '2026-12-29', '23:40', '07:00', { soreness: 4, energy: 2, sorenessAreas: ['Knees'] }),
  sleep('s2', '2026-12-30', '23:50', '07:10', { soreness: 4, energy: 2, sorenessAreas: ['Knees'], painFlag: true, painArea: 'left knee' }),
  sleep('s3', '2026-12-31', '00:20', '08:30', { soreness: 3, energy: 3, sorenessAreas: ['Knees'], painFlag: true, painArea: 'left knee', nap: true, napMin: 30 }),
];
const meals: Meal[] = [
  meal('m1', '2026-12-28', '22:10', 'dinner'),
  meal('m2', '2026-12-29', '23:20', 'dinner'),
  meal('m3', '2026-12-30', '21:00', 'dinner'),
  meal('m4', '2026-12-30', '09:30', 'breakfast'),
  meal('m5', '2026-12-29', '07:20', 'breakfast'),
];
const checkins: RecoveryCheckin[] = [
  { ...baseRec('c1'), date: '2026-12-29', items: [{ id: 'a', title: 'Stretch', done: true }, { id: 'b', title: 'Phone off 30+ min before lights out', done: true }] },
  { ...baseRec('c2'), date: '2026-12-30', items: [{ id: 'a', title: 'Stretch', done: true }, { id: 'c', title: 'Mobility', done: true }, { id: 'b', title: 'Phone off 30+ min before lights out', done: false }] },
];
const activities = [activity('a1', '2026-12-29', 'Team practice', 18 * 60, 90, 7), activity('a2', '2026-12-30', 'Team practice', 20 * 60 + 30, 90)];

describe('dinner-to-lights-out gap', () => {
  it('uses the evening before the morning date and flags gaps under 2h', () => {
    const g = dinnerGapForNight(nights[0]!, meals)!;
    expect(g.lastMealTime).toBe('22:10');
    expect(g.gapMin).toBe(90);
    expect(g.under2h).toBe(true);
  });
  it('handles lights out after midnight', () => {
    const g = dinnerGapForNight(nights[2]!, meals)!;
    expect(g.lastMealTime).toBe('21:00');
    expect(g.gapMin).toBe(200);
    expect(g.under2h).toBe(false);
  });
  it('returns null when no meal was logged before lights out', () => {
    expect(dinnerGapForNight(nights[0]!, [])).toBeNull();
  });
});

describe('pain flag and watch line', () => {
  it('groups flagged nights by area with day names', () => {
    expect(painLine(nights)).toBe('PAIN FLAGGED: left knee, Wed and Thu');
  });
  it('flags soreness/energy runs and repeated sore areas', () => {
    const w = watchFlags(nights);
    expect(w.join(' | ')).toContain('soreness 4+ two days running');
    expect(w.join(' | ')).toContain('knees 3 days');
    expect(w.join(' | ')).toContain('energy 2 or below two days running');
  });
});

describe('share texts with RESET/FUEL review items', () => {
  const rw = recoveryWeek({ sleepLogs: nights, checkins, activities, workouts: [] }, '2026-12-30');
  const reset = buildResetSummary(rw, { meals, checkins, activities, targets: null });
  const fw = fuelWeek({ meals, water: [{ ...baseRec('w1'), date: '2026-12-29', amount: 8, unit: 'glasses' }], workouts: [], activities }, '2026-12-30');
  const fuel = buildFuelSummary(fw, { meals, water: [{ ...baseRec('w1'), date: '2026-12-29', amount: 8, unit: 'glasses' }], sleepLogs: nights, activities, weights: [
    { id: 'b1', date: '2026-12-22', kg: 72.0, createdAt: ts }, { id: 'b2', date: '2026-12-29', kg: 72.3, createdAt: ts },
  ] });

  it('RESET: pain flag is at the top', () => {
    const lines = reset.split('\n');
    expect(lines[3]).toBe('PAIN FLAGGED: left knee, Wed and Thu');
  });
  it('RESET: targets, phone-off, dinner gap, routine merge, naps, load', () => {
    expect(reset).toContain('Average lights out:');
    expect(reset).toContain('(proposed defaults)');
    expect(reset).toMatch(/Lights out by target: \d\/3 nights logged · Woke by target: \d\/3 nights logged/);
    expect(reset).toContain('Phone off 30+ min before lights out: 1 of 2 routine days logged');
    expect(reset).toContain('Last meal before bed: avg');
    expect(reset).toContain('within 2h of lights out');
    expect(reset).toMatch(/Recovery routine: \d\/7 days \(/);
    expect(reset).not.toContain('items ticked');
    expect(reset).toContain('Naps: 1 (Thu 31 Dec 30 min)');
    expect(reset).toContain('WATCH:');
    expect(reset).toContain('Late finishes (end 21:30 or later): 1 (Wed 22:00)');
    expect(reset).toContain('effort 7/10');
    expect(reset).toMatch(/Rest days: \d of 7/);
  });
  it('FUEL: gap, water ml, missed breakfast, weight trend, no average meals line, session timing', () => {
    expect(fuel).toContain('Dinner → lights out gap:');
    expect(fuel).toContain('UNDER 2h');
    expect(fuel).toContain('2000 ml (8 glasses)');
    expect(fuel).toContain('Missed breakfast (no meal within 1h of waking): 1 of');
    expect(fuel).toContain('Tue 29 Dec: 72.3 kg');
    expect(fuel).toContain('+0.3 kg/week · within the 0.25–0.5 kg/week gain target');
    expect(fuel).not.toContain('Average meals per logged day');
    expect(fuel).toContain('Team practice 18:00–19:30: last meal');
  });
  it('prints samples', () => {
    console.log('\n=====RESET=====\n' + reset + '\n=====FUEL=====\n' + fuel + '\n');
  });
});

describe('optional fields persist and older data stays unchanged', () => {
  it('pain flag, nap, body weight and targets round-trip; existing rows untouched', async () => {
    const name = uniqueName('final');
    const t = createSaveTracker();
    const db = await openAppDb({ name, safetyName: `${name}-s` });
    expect(db.verno).toBe(4);
    const old = await saveSleepLog(db, { date: '2026-12-27', bedtime: '23:00', wakeTime: '07:00', quality: 3, soreness: 2, energy: 3 }, t);
    const before = await buildBackup(db);
    const s = await saveSleepLog(db, { date: '2026-12-30', bedtime: '23:30', wakeTime: '07:00', quality: 3, soreness: 4, energy: 2, painFlag: true, painArea: 'left knee', nap: true, napMin: 25 }, t);
    expect(s.painFlag).toBe(true);
    expect(s.painArea).toBe('left knee');
    expect(s.napMin).toBe(25);
    await saveBodyWeight(db, '2026-12-30', 72.4, t);
    expect((await getBodyWeights(db)).map((w) => w.kg)).toEqual([72.4]);
    expect(await getSleepTargets(db)).toBeNull();
    await setSleepTargets(db, { schoolLightsOut: '22:15', schoolWake: '07:00', weekendLightsOut: '23:00', weekendWake: '08:30' }, t);
    expect((await getSleepTargets(db))!.schoolLightsOut).toBe('22:15');
    const after = await buildBackup(db);
    expect(after.tables.sleepLogs!.find((r) => (r as { id: string }).id === old.id)).toEqual(before.tables.sleepLogs![0]);
    for (const [table, rows] of Object.entries(before.tables)) {
      if (table === 'sleepLogs' || table === 'settings') continue;
      expect(after.tables[table]).toEqual(rows);
    }
    db.close();
    const again = await openAppDb({ name, safetyName: `${name}-s` });
    expect((await wellbeingTables(again).sleepLogs.get(s.id))!.painArea).toBe('left knee');
    again.close();
  });

  it('a v3 database opened by the current app keeps every existing row (schema stays v4, additive only)', async () => {
    const name = uniqueName('final-mig');
    const t = createSaveTracker();
    const v3 = await openAppDb({ name, versions: APP_SCHEMA.slice(0, 3), safetyName: `${name}-s` });
    await saveSleepLog(v3, { date: '2026-12-29', bedtime: '23:15', wakeTime: '07:00', quality: 4, energy: 4, soreness: 2 }, t);
    const before = await buildBackup(v3);
    v3.close();
    const cur = await openAppDb({ name, safetyName: `${name}-s` });
    expect(cur.verno).toBe(4);
    const after = await buildBackup(cur);
    for (const [table, rows] of Object.entries(before.tables)) expect(after.tables[table]).toEqual(rows);
    cur.close();
  });
});
