import { describe, expect, it } from 'vitest';
import {
  addDrill, createTemplate, duplicateTemplate, saveTemplate, scheduleTemplate, setActivityStatus, setDrillCompleted, setTemplateDeleted, workoutTables,
} from '../../src/db/repo/workouts';
import { derivedCompletion, orderTree, type TemplateNode } from '../../src/domain/workouts';
import { buildBackup } from '../../src/backup/backup';
import { freshDb } from './helpers';

const nodes = (): TemplateNode[] => [
  { key: 'a', parentKey: null, sortOrder: 10, name: 'Warm-up', drillId: null, category: null, setSize: 10 },
  { key: 'b', parentKey: null, sortOrder: 20, name: 'Stationary threes', drillId: null, category: 'three', setSize: 10 },
  { key: 'b1', parentKey: 'b', sortOrder: 10, name: 'Right corner', drillId: null, category: 'three', setSize: 15 },
  { key: 'b2', parentKey: 'b', sortOrder: 20, name: 'Left corner', drillId: null, category: 'three', setSize: 15 },
  { key: 'c', parentKey: null, sortOrder: 30, name: 'Free throws', drillId: null, category: 'ft', setSize: 20 },
];

describe('workout templates & scheduling', () => {
  it('create -> build -> schedule copies a full instance; checking drills persists', async () => {
    const { db, tracker } = await freshDb();
    const lib = await addDrill(db, { name: 'Form shooting', category: 'mid', setSize: 5 }, tracker);
    const tpl = await createTemplate(db, 'Shooting day', tracker);
    await saveTemplate(db, tpl.id, { nodes: [...nodes(), { key: 'd', parentKey: null, sortOrder: 40, name: lib.name, drillId: lib.id, category: 'mid', setSize: 5 }] }, tracker);
    const { activity, workout, entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-15', plannedStartMin: 16 * 60 + 30, plannedDurationMin: 75 }, tracker);
    expect(activity).toMatchObject({ weekStart: '2026-12-14', date: '2026-12-15', status: 'planned', plannedStartMin: 990, plannedDurationMin: 75, workoutId: workout.id });
    expect(entries).toHaveLength(6);
    const tree = orderTree(entries, (e) => e.id, (e) => e.parentId);
    expect(tree.map((x) => `${x.depth}:${x.item.name}`)).toEqual(['0:Warm-up', '0:Stationary threes', '1:Right corner', '1:Left corner', '0:Free throws', '0:Form shooting']);
    expect(entries.find((e) => e.name === 'Right corner')!.targetAttempts).toBe(15);

    const rc = entries.find((e) => e.name === 'Right corner')!;
    const parent = entries.find((e) => e.name === 'Stationary threes')!;
    await setDrillCompleted(db, rc.id, true, tracker);
    let all = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    expect(derivedCompletion(all.find((e) => e.id === parent.id)!, all)).toEqual({ done: 1, total: 2, completed: false });
    await setDrillCompleted(db, parent.id, true, tracker); // ticks both sub-drills
    all = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    expect(derivedCompletion(all.find((e) => e.id === parent.id)!, all).completed).toBe(true);
    await setActivityStatus(db, activity.id, 'completed', tracker);
    expect((await workoutTables(db).activities.get(activity.id))!.status).toBe('completed');
    expect((await workoutTables(db).workouts.get(workout.id))!.status).toBe('completed');
  });

  it('editing or deleting the template never changes an already scheduled workout', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'Shooting day', tracker);
    await saveTemplate(db, tpl.id, { nodes: nodes() }, tracker);
    const { workout } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-08', plannedStartMin: null, plannedDurationMin: null }, tracker);
    const before = await buildBackup(db);
    await saveTemplate(db, tpl.id, { name: 'Renamed', nodes: [{ ...nodes()[0]!, name: 'Changed warm-up' }] }, tracker);
    await setTemplateDeleted(db, tpl.id, true, tracker);
    const after = await buildBackup(db);
    expect(after.tables.drillEntries).toEqual(before.tables.drillEntries);
    expect(after.tables.workouts).toEqual(before.tables.workouts);
    expect(after.tables.activities).toEqual(before.tables.activities);
    expect((await workoutTables(db).workouts.get(workout.id))!.title).toBe('Shooting day');
  });

  it('scheduling the same template twice creates two independent instances', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'W', tracker);
    await saveTemplate(db, tpl.id, { nodes: nodes() }, tracker);
    const a = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-08', plannedStartMin: null, plannedDurationMin: null }, tracker);
    const b = await scheduleTemplate(db, { templateId: tpl.id, date: '2027-01-05', plannedStartMin: null, plannedDurationMin: null }, tracker);
    await setDrillCompleted(db, a.entries[0]!.id, true, tracker);
    expect((await workoutTables(db).entries.get(b.entries[0]!.id))!.completed).toBe(false);
    expect(b.activity.weekStart).toBe('2027-01-04');
  });

  it('duplicate makes an independent copy; validation rejects bad input', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'W', tracker);
    await saveTemplate(db, tpl.id, { nodes: nodes() }, tracker);
    const copy = await duplicateTemplate(db, tpl.id, tracker);
    expect(copy.name).toBe('W (copy)');
    expect(copy.nodes.find((n) => n.name === 'Right corner')!.parentKey).toBe(copy.nodes.find((n) => n.name === 'Stationary threes')!.key);
    await saveTemplate(db, copy.id, { nodes: [] }, tracker);
    expect((await workoutTables(db).templates.get(tpl.id))!.nodes).toHaveLength(5);
    await expect(saveTemplate(db, tpl.id, { name: '  ' }, tracker)).rejects.toThrow('needs a name');
    await expect(saveTemplate(db, tpl.id, { nodes: [{ ...nodes()[1]!, setSize: 0 }] }, tracker)).rejects.toThrow('Set size');
    await expect(saveTemplate(db, tpl.id, { nodes: [{ ...nodes()[2]!, parentKey: 'missing' }] }, tracker)).rejects.toThrow('parent');
    await expect(scheduleTemplate(db, { templateId: tpl.id, date: '2026-02-30', plannedStartMin: null, plannedDurationMin: null }, tracker)).rejects.toThrow('valid date');
    await expect(scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-08', plannedStartMin: 2000, plannedDurationMin: null }, tracker)).rejects.toThrow('Start time');
  });
});

describe('editing drills and historical workout instances', () => {
  it('edit a library drill (name, set size, stat fields) and archive/unarchive it', async () => {
    const { db, tracker } = await freshDb();
    const { updateDrill, setDrillDeleted } = await import('../../src/db/repo/workouts');
    const d = await addDrill(db, { name: 'Beat the Pro', category: null, statFields: ['score'] }, tracker);
    await updateDrill(db, d.id, { name: 'Beat the Pro (21)', setSize: 15, statFields: ['score', 'rpe'] }, tracker);
    const got = await workoutTables(db).drills.get(d.id);
    expect(got).toMatchObject({ name: 'Beat the Pro (21)', setSize: 15, statFields: ['score', 'rpe'] });
    await expect(updateDrill(db, d.id, { setSize: 0 }, tracker)).rejects.toThrow('Set size');
    await setDrillDeleted(db, d.id, true, tracker);
    expect((await workoutTables(db).drills.get(d.id))!.deletedAt).not.toBeNull();
  });

  it('edit a PAST scheduled instance: rename, stats, set size, add/remove/reorder drills, reschedule; before-image kept', async () => {
    const { db, tracker } = await freshDb();
    const { updateDrillEntry, addDrillEntry, setDrillEntryDeleted, moveDrillEntry, updateActivity } = await import('../../src/db/repo/workouts');
    const { addShot } = await import('../../src/db/repo/shots');
    const tpl = await createTemplate(db, 'Past day', tracker);
    await saveTemplate(db, tpl.id, { nodes: [...nodes(), { key: 'e', parentKey: null, sortOrder: 50, name: 'Ballhandling', drillId: null, category: null, setSize: 10, statFields: ['reps', 'rpe'] }] }, tracker);
    const { activity, workout, entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-01', plannedStartMin: 960, plannedDurationMin: 60 }, tracker);
    const bh = entries.find((e) => e.name === 'Ballhandling')!;
    expect(bh.statFields).toEqual(['reps', 'rpe']);
    await updateDrillEntry(db, bh.id, { name: 'Two-ball dribbling', statValues: { reps: 120, rpe: 7 }, notes: 'tired legs' }, tracker, '2026-12-10');
    await expect(updateDrillEntry(db, bh.id, { statValues: { rpe: 11 } }, tracker, '2026-12-10')).rejects.toThrow('rpe');
    const ft = entries.find((e) => e.name === 'Free throws')!;
    await updateDrillEntry(db, ft.id, { targetAttempts: 25 }, tracker, '2026-12-10');
    expect(await db.editLog.where('[entity+entityId]').equals(['drillEntry', bh.id]).count()).toBe(1);
    const extra = await addDrillEntry(db, workout.id, { name: 'Elbow pull-ups', category: 'mid', setSize: 5 }, tracker);
    const sub = await addDrillEntry(db, workout.id, { name: 'Left elbow', parentId: extra.id, category: 'mid', setSize: 5 }, tracker);
    await expect(addDrillEntry(db, workout.id, { name: 'too deep', parentId: sub.id, category: null }, tracker)).rejects.toThrow('one level');
    await moveDrillEntry(db, extra.id, -1, tracker);
    await setDrillEntryDeleted(db, entries.find((e) => e.name === 'Warm-up')!.id, true, tracker);
    await addShot(db, { date: '2026-12-01', category: 'ft', locationId: 'sys-loc-ft', shotTypeId: null, makes: 7, attempts: 10, workoutId: workout.id, drillEntryId: ft.id }, tracker);
    await updateActivity(db, activity.id, { date: '2026-12-02', plannedStartMin: 1020 }, tracker);

    const all = (await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray()).filter((e) => !e.deletedAt);
    const order = orderTree(all, (e) => e.id, (e) => e.parentId).map((x) => x.item.name);
    expect(order.indexOf('Elbow pull-ups')).toBeLessThan(order.indexOf('Two-ball dribbling'));
    expect(order).not.toContain('Warm-up');
    expect(all.find((e) => e.id === bh.id)).toMatchObject({ name: 'Two-ball dribbling', statValues: { reps: 120, rpe: 7 }, notes: 'tired legs' });
    expect(all.find((e) => e.id === ft.id)!.targetAttempts).toBe(25);
    const a = await workoutTables(db).activities.get(activity.id);
    expect(a).toMatchObject({ date: '2026-12-02', weekStart: '2026-11-30', plannedStartMin: 1020, rescheduledFromDate: '2026-12-01' });
    expect((await workoutTables(db).workouts.get(workout.id))!.date).toBe('2026-12-02');
    expect((await db.shotEntries.toArray())[0]!.date).toBe('2026-12-02'); // logged stats move with it
    // template untouched by instance edits
    expect((await workoutTables(db).templates.get(tpl.id))!.nodes.find((n) => n.key === 'e')!.name).toBe('Ballhandling');
  });
});

import { clockRange, estimateMinutes, findOverlaps } from '../../src/domain/workouts';

describe('schedule overlap warning (PIXEL v1.1 §9.17)', () => {
  const day = [
    { title: 'Strength & conditioning', plannedStartMin: 17 * 60, plannedDurationMin: 60, deletedAt: null },
    { title: 'No time set', plannedStartMin: null, plannedDurationMin: null, deletedAt: null },
    { title: 'Deleted', plannedStartMin: 9 * 60, plannedDurationMin: 60, deletedAt: '2026-01-01T00:00:00Z' },
  ] as never[];
  it('detects overlap with a timed activity', () => {
    expect(findOverlaps(day, 17 * 60 + 30, 30).map((a: { title: string }) => a.title)).toEqual(['Strength & conditioning']);
  });
  it('back-to-back is not an overlap; untimed, deleted and missing duration are ignored', () => {
    expect(findOverlaps(day, 18 * 60, 30)).toEqual([]);
    expect(findOverlaps(day, 16 * 60, 60)).toEqual([]);
    expect(findOverlaps(day, 9 * 60, 30)).toEqual([]);
    expect(findOverlaps(day, 17 * 60, null)).toEqual([]);
    expect(findOverlaps(day, null, 30)).toEqual([]);
  });
  it('formats ranges and estimates durations', () => {
    expect(clockRange(17 * 60, 60)).toBe('17:00–18:00');
    expect(estimateMinutes([])).toBe(0);
    expect(estimateMinutes([{ key: 'a', parentKey: null, category: 'three', setSize: 10 }])).toBe(5);
  });
});
