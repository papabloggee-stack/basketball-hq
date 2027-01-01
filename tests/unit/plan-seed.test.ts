import { describe, expect, it } from 'vitest';
import { buildBackup } from '../../src/backup/backup';
import { PLAN_SEED_KEY, seedTrainingPlan } from '../../src/db/planSeed';
import { PLAN_DRILLS, PLAN_ITEMS, PLAN_TEMPLATES } from '../../src/db/planJan2027Data';
import { addMeal, saveSleepLog } from '../../src/db/repo/wellbeing';
import { addActivity, createTemplate, scheduleTemplate, setActivityDeleted, updateActivity, workoutTables } from '../../src/db/repo/workouts';
import { addShot } from '../../src/db/repo/shots';
import { seedDefaults } from '../../src/db/repo/vocab';
import { freshDb } from './helpers';

const count = async (db: Awaited<ReturnType<typeof freshDb>>['db'], t: string) => db.table(t).count();

describe('APEX Jan 2–10 plan seed', () => {
  it('clean install: seeds 64 drills, 20 workout templates, 20 scheduled sessions, mobility and every timeline row', async () => {
    const { db } = await freshDb();
    await seedDefaults(db);
    const r = await seedTrainingPlan(db);
    expect(r.seeded).toBe(true);
    expect(PLAN_DRILLS).toHaveLength(64);
    expect(PLAN_TEMPLATES).toHaveLength(20); // + "Mobility (rest day)" schedule activity = 21 in the plan's list
    expect(await count(db, 'drills')).toBe(64);
    expect(await count(db, 'workoutTemplates')).toBe(20);
    expect(await count(db, 'workouts')).toBe(20);
    expect(await count(db, 'activities')).toBe(PLAN_ITEMS.length);
    expect(PLAN_ITEMS).toHaveLength(219);
    const tb = workoutTables(db);
    for (let d = 2; d <= 10; d++) {
      const date = `2027-01-${String(d).padStart(2, '0')}`;
      const acts = (await tb.activities.where('date').equals(date).toArray());
      expect(acts.length).toBe(PLAN_ITEMS.filter((i) => i.day === d).length);
      expect(acts.some((a) => a.typeId === 'plan-meal')).toBe(true);
      expect(acts.some((a) => a.typeId === 'plan-study')).toBe(true);
      expect(acts.some((a) => a.typeId === 'plan-sleep' && a.title === 'Lights out')).toBe(true);
    }
    const mob = (await tb.activities.toArray()).find((a) => a.title === 'Mobility (rest day)')!;
    expect(mob.date).toBe('2027-01-06');
    expect(mob.steps).toHaveLength(10);
    // every session drill links to a library drill, except warm-up / cooldown check-offs
    const entries = await tb.entries.toArray();
    const ids = new Set((await tb.drills.toArray()).map((x) => x.id));
    for (const e of entries) {
      if (e.name === 'Warm-up' || e.name === 'Cooldown') expect(e.drillId).toBeNull();
      else expect(ids.has(e.drillId!)).toBe(true);
    }
    // gym sessions carry lift targets
    const gym = (await tb.workouts.toArray()).filter((w) => w.category === 'gym');
    expect(gym).toHaveLength(3);
    for (const w of gym) expect(entries.filter((e) => e.workoutId === w.id && e.kind === 'lift')).toHaveLength(7);
    // groups: 20 finishing, 11 shooting, 11 handling, 2 mobility/testing, 20 gym = 64
    const lib = await tb.drills.toArray();
    const fin = lib.filter((d) => d.group === 'finishing').length;
    const gymN = lib.filter((d) => d.kind === 'lift').length;
    expect(fin).toBe(20);
    expect(gymN).toBe(20);
  });

  it('is idempotent: running again (and concurrently) creates no duplicates', async () => {
    const { db } = await freshDb();
    await seedDefaults(db);
    await Promise.all([seedTrainingPlan(db), seedTrainingPlan(db)]);
    const before = await buildBackup(db);
    const again = await seedTrainingPlan(db);
    expect(again.seeded).toBe(false);
    const after = await buildBackup(db);
    expect(after.tables).toEqual(before.tables);
    expect(await count(db, 'activities')).toBe(219);
    expect(await count(db, 'drills')).toBe(64);
  });

  it('never overwrites or resurrects items Raman edited, logged or deleted', async () => {
    const { db, tracker } = await freshDb();
    await seedDefaults(db);
    await seedTrainingPlan(db);
    const tb = workoutTables(db);
    const acts = await tb.activities.toArray();
    const edited = acts.find((a) => a.title === 'Meal · Breakfast' && a.date === '2027-01-02')!;
    await updateActivity(db, edited.id, { title: 'My breakfast', plannedStartMin: 8 * 60 + 30 }, tracker);
    const removed = acts.find((a) => a.date === '2027-01-03' && a.typeId === 'plan-film')!;
    await setActivityDeleted(db, removed.id, true, tracker);
    const wo = (await tb.workouts.toArray())[0]!;
    const entry = (await tb.entries.where('workoutId').equals(wo.id).toArray()).find((e) => e.defaultCategory)!;
    await addShot(db, { date: wo.date, category: entry.defaultCategory!, locationId: null, shotTypeId: null, makes: 3, attempts: 5, workoutId: wo.id, drillEntryId: entry.id }, tracker);
    const snap = await buildBackup(db);
    await seedTrainingPlan(db);
    // simulate a lost marker (e.g. settings cleared): still no duplicates and no overwrite
    await db.table('settings').delete(PLAN_SEED_KEY);
    const r = await seedTrainingPlan(db);
    expect(Object.values(r.inserted).every((n) => n === 0)).toBe(true);
    const after = await buildBackup(db);
    for (const t of Object.keys(snap.tables)) {
      if (t === 'settings') continue;
      expect(after.tables[t]).toEqual(snap.tables[t]);
    }
    expect((await tb.activities.get(edited.id))!.title).toBe('My breakfast');
    expect((await tb.activities.get(removed.id))!.deletedAt).not.toBeNull();
  });

  it('keeps pre-existing user data untouched', async () => {
    const { db, tracker } = await freshDb();
    await seedDefaults(db);
    const tpl = await createTemplate(db, 'My own workout', tracker);
    await scheduleTemplate(db, { templateId: tpl.id, date: '2027-01-02', plannedStartMin: 600, plannedDurationMin: 30 }, tracker);
    await addActivity(db, { title: 'Team practice', typeId: 'custom', date: '2027-01-05', plannedStartMin: 1080, plannedDurationMin: 90 }, tracker);
    await addMeal(db, { date: '2027-01-02', time: '08:10', mealType: 'breakfast', foods: 'oats' }, tracker);
    await saveSleepLog(db, { date: '2027-01-02', bedtime: '23:10', wakeTime: '08:00', quality: 3, soreness: 2, energy: 3 }, tracker);
    await addShot(db, { date: '2026-12-30', category: 'three', locationId: 'sys-loc-3-top', shotTypeId: null, makes: 5, attempts: 10 }, tracker);
    const before = await buildBackup(db);
    await seedTrainingPlan(db);
    const after = await buildBackup(db);
    for (const [table, rows] of Object.entries(before.tables)) {
      const now = after.tables[table] as { id?: string; key?: string }[];
      for (const row of rows as { id?: string; key?: string }[]) {
        const match = now.find((x) => (row.id !== undefined ? x.id === row.id : x.key === row.key));
        expect(match).toEqual(row);
      }
    }
    expect(db.verno).toBe(4);
  });
});
