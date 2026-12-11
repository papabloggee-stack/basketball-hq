// @vitest-environment jsdom
/**
 * FSE-5 (11 Dec 2026): workout categories + icons, gym lifts (sets × reps × kg), the faster builder, and the additive v2 schema.
 */
import { render } from '@testing-library/react';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { applyRestore, buildBackup, exportBackup, validateBackupText } from '../../src/backup/backup';
import { listSafetySnapshots, openAppDb } from '../../src/db/db';
import { addLiftSet, setLiftSetDeleted, updateLiftSet } from '../../src/db/repo/lifts';
import { addShot } from '../../src/db/repo/shots';
import { seedDefaults } from '../../src/db/repo/vocab';
import {
  addDrillEntry, createTemplate, saveTemplate, scheduleTemplate, updateActivity, updateDrillEntry, validateNodes, workoutTables,
} from '../../src/db/repo/workouts';
import { APP_SCHEMA, V1_STORES } from '../../src/db/schema';
import { createSaveTracker } from '../../src/db/saveTracker';
import { DRILL_PRESETS, presetsFor } from '../../src/domain/drillPresets';
import { countsAsDone, parseReps, parseWeight, setsText, summarizeLifts, type LiftSet } from '../../src/domain/lifts';
import { summarize } from '../../src/domain/stats';
import {
  WORKOUT_CATEGORIES, estimateMinutes, firstReps, groupOf, inferWorkoutCategory, kindOf, liftTargetText, type DrillEntry, type TemplateNode, type Workout,
} from '../../src/domain/workouts';
import { buildApexSummary, type SummaryData } from '../../src/share/summary';
import { CategoryIcon } from '../../src/ui/categoryIcons';
import { buildDrillPatch } from '../../src/ui/DrillEditor';
import { liveLeaves, progressOf, routeForEntry } from '../../src/ui/homeData';
import { liftRowsPlan, prefillFor } from '../../src/ui/LiftTracker';
import { customNode, nodeFromPreset, nodeOps } from '../../src/ui/WorkoutBuilder';
import { freshDb, uniqueName } from './helpers';

const V1_ONLY = [{ version: 1, stores: V1_STORES }];
const node = (p: Partial<TemplateNode> & { key: string; name: string }): TemplateNode => ({ parentKey: null, sortOrder: 10, drillId: null, category: null, setSize: 10, ...p });
const gymNodes = (): TemplateNode[] => [
  node({ key: 'sq', sortOrder: 10, name: 'Back Squat', kind: 'lift', group: 'gym', lift: { sets: 3, reps: '5', weightKg: 60, restSec: 120 } }),
  node({ key: 'pu', sortOrder: 20, name: 'Pull-ups', kind: 'lift', group: 'gym', lift: { sets: 3, reps: '6-8', weightKg: null, bodyweight: true } }),
];

describe('schema v2 migration (additive) keeps every existing row', () => {
  it('a v1 phone database (workouts, drills, shots, settings) opens as v2 untouched, with a pre-migration safety copy and an empty liftSets table', async () => {
    const name = uniqueName('fse5-mig');
    const safetyName = `${name}-s`;
    const t = createSaveTracker();
    const v1 = await openAppDb({ name, versions: V1_ONLY, safetyName });
    await seedDefaults(v1);
    const tpl = await createTemplate(v1, 'Shooting Workout', t);
    await saveTemplate(v1, tpl.id, { nodes: [node({ key: 'a', name: '3 point shots', category: 'three', setSize: 20 }), node({ key: 'b', sortOrder: 20, name: 'Free throws', category: 'ft' })] }, t);
    const { workout, entries } = await scheduleTemplate(v1, { templateId: tpl.id, date: '2026-12-10', plannedStartMin: 960, plannedDurationMin: 60 }, t);
    await addShot(v1, { date: '2026-12-10', category: 'three', locationId: 'sys-loc-3-top', shotTypeId: null, makes: 9, attempts: 20, workoutId: workout.id, drillEntryId: entries[0]!.id }, t);
    const before = await buildBackup(v1);
    expect(before.schemaVersion).toBe(1);
    expect(before.tables.liftSets).toBeUndefined();
    v1.close();

    const v2 = await openAppDb({ name, versions: APP_SCHEMA, safetyName });
    expect(v2.verno).toBe(2);
    const after = await buildBackup(v2);
    for (const [table, rows] of Object.entries(before.tables)) expect(after.tables[table]).toEqual(rows); // byte-for-byte the same rows
    expect(after.tables.liftSets).toEqual([]);
    const snaps = await listSafetySnapshots(safetyName);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]!.backup.schemaVersion).toBe(1);
    expect(snaps[0]!.backup.checksum.value).toBe(before.checksum.value);
    // old records have no category / kind: inferred, never rewritten
    const oldTpl = (await workoutTables(v2).templates.get(tpl.id))!;
    expect(oldTpl.category).toBeUndefined();
    expect(inferWorkoutCategory(oldTpl.category, oldTpl.nodes)).toBe('shooting');
    const oldEntries = await workoutTables(v2).entries.where('workoutId').equals(workout.id).toArray();
    expect(oldEntries.map((e) => kindOf(e))).toEqual(['shooting', 'shooting']);
    // and new lift sets can be stored next to them
    v2.close();
    expect(await Dexie.exists(name)).toBe(true);
  });

  it('a v1 backup file restores into the v2 app (gains an empty liftSets table); a v2 backup with lifts round-trips exactly', async () => {
    const n1 = uniqueName('fse5-old');
    const v1 = await openAppDb({ name: n1, versions: V1_ONLY, safetyName: `${n1}-s` });
    await seedDefaults(v1);
    await addShot(v1, { date: '2026-12-09', category: 'ft', locationId: 'sys-loc-ft', shotTypeId: null, makes: 8, attempts: 10 }, createSaveTracker());
    const { text: oldText } = await exportBackup(v1);
    v1.close();

    const { db, tracker, safetyName } = await freshDb();
    const v = await validateBackupText(oldText, db);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.preview.migratedFrom).toBe(1);
    expect(v.backup.tables.liftSets).toEqual([]);
    expect((await applyRestore(db, v.backup, { safetyName }, tracker)).ok).toBe(true);
    expect(await db.shotEntries.count()).toBe(1);
    expect(await db.liftSets.count()).toBe(0);

    // v2 round trip with lift sets
    const tpl = await createTemplate(db, 'Gym', tracker, 'gym');
    await saveTemplate(db, tpl.id, { nodes: gymNodes() }, tracker);
    const { entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-11', plannedStartMin: null, plannedDurationMin: null }, tracker);
    await addLiftSet(db, { drillEntryId: entries[0]!.id, reps: 5, weightKg: 60, done: true }, tracker);
    await addLiftSet(db, { drillEntryId: entries[0]!.id, reps: 5, weightKg: 62.5, done: true }, tracker);
    const { text } = await exportBackup(db);
    const b1 = JSON.parse(text);
    expect(b1.schemaVersion).toBe(2);
    expect(b1.counts.liftSets).toBe(2);
    const { db: other, tracker: t2, safetyName: s2 } = await freshDb();
    const v2 = await validateBackupText(text, other);
    expect(v2.ok).toBe(true);
    if (!v2.ok) return;
    expect((await applyRestore(other, v2.backup, { safetyName: s2 }, t2)).ok).toBe(true);
    const [a, b] = [await buildBackup(other), await buildBackup(db)];
    // every data table identical after restore (settings differ only by the source's lastBackupAt stamp written by the export itself)
    for (const t of Object.keys(b.tables)) if (t !== 'settings') expect(a.tables[t], t).toEqual(b.tables[t]);
    expect(a.tables.liftSets).toHaveLength(2);
  });

  it('a backup with a broken lift set row (negative reps) is refused, nothing changed', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'Gym', tracker, 'gym');
    await saveTemplate(db, tpl.id, { nodes: gymNodes() }, tracker);
    const { entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-11', plannedStartMin: null, plannedDurationMin: null }, tracker);
    await addLiftSet(db, { drillEntryId: entries[0]!.id, reps: 5, weightKg: 60, done: true }, tracker);
    const { file } = await exportBackup(db);
    const bad = structuredClone(file);
    (bad.tables.liftSets![0] as { reps: number }).reps = -3;
    const { makeBackupFile } = await import('../../src/backup/format');
    const { pkResolver } = await import('../../src/db/db');
    const resigned = await makeBackupFile(bad.tables, 2, pkResolver(APP_SCHEMA), bad.appVersion, bad.exportedAt);
    const v = await validateBackupText(JSON.stringify(resigned), db);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join(' ')).toMatch(/liftSets row 1/);
  });
});

describe('workout categories + icons', () => {
  it('drill kind / group: explicit wins; old records inferred (shot category, lift, name)', () => {
    expect(kindOf({ category: 'three' })).toBe('shooting');
    expect(kindOf({ category: null })).toBe('skill');
    expect(kindOf({ defaultCategory: 'ft' })).toBe('shooting');
    expect(kindOf({ kind: 'lift', category: null })).toBe('lift');
    expect(groupOf({ name: 'Wing threes', category: 'three' })).toBe('shooting');
    expect(groupOf({ name: 'Layups', category: 'finishing' })).toBe('finishing');
    expect(groupOf({ name: 'Ballhandling', category: null })).toBe('handling');
    expect(groupOf({ name: 'Two-ball dribbling', category: null })).toBe('handling');
    expect(groupOf({ name: 'Mikan drill', category: null })).toBe('finishing');
    expect(groupOf({ name: 'Core plank', category: null })).toBe('gym');
    expect(groupOf({ name: 'Form shooting', category: null })).toBe('shooting');
    expect(groupOf({ name: 'Beat the Pro', category: null })).toBe('shooting'); // neutral name -> shooting
    expect(groupOf({ name: 'Anything', category: 'three', group: 'handling' })).toBe('handling');
  });
  it('workout category: explicit, else majority of clear drills, else shooting', () => {
    expect(inferWorkoutCategory('gym', [])).toBe('gym');
    expect(inferWorkoutCategory(undefined, [])).toBe('shooting');
    expect(inferWorkoutCategory(undefined, [{ name: 'Form shooting', category: null }, { name: 'Wing threes', category: 'three' }, { name: 'Beat the Pro', category: null }])).toBe('shooting');
    expect(inferWorkoutCategory(undefined, [{ name: 'Ballhandling', category: null }])).toBe('handling');
    expect(inferWorkoutCategory(undefined, gymNodes())).toBe('gym');
    expect(inferWorkoutCategory(undefined, [{ name: 'Mikan', category: 'finishing' }, { name: 'Reverse', category: 'finishing' }, { name: 'FT', category: 'ft' }])).toBe('finishing');
    expect(inferWorkoutCategory('not-a-category', [{ name: 'Squat', kind: 'lift', category: null }])).toBe('gym');
  });
  it('each of the 4 categories has its own icon drawing (not one icon recoloured)', () => {
    const drawings = WORKOUT_CATEGORIES.map((c) => {
      const { container, unmount } = render(<CategoryIcon category={c} size={24} />);
      const svg = container.querySelector('svg')!;
      expect(svg.getAttribute('data-icon')).toBe(`cat-${c}`);
      expect(svg.getAttribute('stroke-width')).toBe('1.9'); // PIXEL line style
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      const html = svg.innerHTML;
      unmount();
      return html;
    });
    expect(new Set(drawings).size).toBe(4);
  });
});

describe('faster builder: quick-add presets, custom drill, inline patch', () => {
  it('every preset makes a valid drill; each category has presets incl. the ones Raman needs', () => {
    for (const p of DRILL_PRESETS) {
      const n = { ...nodeFromPreset(p), key: p.id, sortOrder: 10 };
      expect(() => validateNodes([n])).not.toThrow();
      expect(groupOf(n)).toBe(p.group);
    }
    for (const c of WORKOUT_CATEGORIES) expect(presetsFor(c).length).toBeGreaterThanOrEqual(4);
    const names = DRILL_PRESETS.map((p) => p.name);
    for (const n of ['Catch & Shoot 3s', 'Corner 3s', 'Pull-up Midrange', 'Free Throws', 'Form Shooting', 'Pound Dribbles', 'Crossovers', 'Between-the-Legs', 'Two-Ball Dribble', 'Cone Attack',
      'Bench Press', 'Back Squat', 'Trap Bar Deadlift', 'RDL', 'Bulgarian Split Squat', 'Pull-ups', 'Overhead Press', 'Calf Raises', 'Core Circuit', 'Mikan Drill', 'Reverse Layups', 'Eurostep / Floater', 'Contact Finishes']) {
      expect(names).toContain(n);
    }
    expect(new Set(DRILL_PRESETS.map((p) => p.id)).size).toBe(DRILL_PRESETS.length);
  });
  it('custom drill per tab is the right type, and valid', () => {
    expect(customNode('gym')).toMatchObject({ kind: 'lift', category: null, lift: { sets: 3, reps: '8' } });
    expect(customNode('handling')).toMatchObject({ kind: 'skill', targetMinutes: 5 });
    expect(customNode('finishing')).toMatchObject({ kind: 'shooting', category: 'finishing' });
    expect(customNode('shooting')).toMatchObject({ kind: 'shooting', category: 'three' });
    let ns: TemplateNode[] = [];
    for (const c of WORKOUT_CATEGORIES) ns = nodeOps.add(ns, customNode(c));
    expect(() => validateNodes(ns)).not.toThrow();
  });
  const st = { name: 'Squat', kind: 'lift' as const, category: null, setSize: 10, stats: [], notes: '', group: 'gym' as const, sets: 4, reps: '6', weight: '62,5', bodyweight: false, rest: '120', minutes: '' };
  it('buildDrillPatch: switching type clears the other type\'s targets; validation messages', () => {
    expect(buildDrillPatch(st)).toMatchObject({ kind: 'lift', category: null, lift: { sets: 4, reps: '6', weightKg: 62.5, restSec: 120 }, targetMinutes: null });
    expect(buildDrillPatch({ ...st, bodyweight: true })).toMatchObject({ lift: { weightKg: null, bodyweight: true } });
    expect(buildDrillPatch({ ...st, kind: 'shooting', category: 'three', setSize: 15 })).toMatchObject({ kind: 'shooting', category: 'three', setSize: 15, lift: null });
    expect(buildDrillPatch({ ...st, kind: 'skill', minutes: '5' })).toMatchObject({ kind: 'skill', category: null, lift: null, targetMinutes: 5 });
    expect(() => buildDrillPatch({ ...st, name: '  ' })).toThrow(/Name/);
    expect(() => buildDrillPatch({ ...st, reps: '' })).toThrow(/reps/);
    expect(() => buildDrillPatch({ ...st, weight: '60kg' })).toThrow(/Weight/);
    expect(() => buildDrillPatch({ ...st, kind: 'shooting', category: null })).toThrow(/shot type/);
    expect(() => buildDrillPatch({ ...st, kind: 'skill', minutes: '999' })).toThrow(/Minutes/);
  });
  it('repo rejects a half-shooting / half-lift drill and a lift without a target', () => {
    expect(() => validateNodes([node({ key: 'x', name: 'X', kind: 'lift', category: 'three', lift: { sets: 3, reps: '8', weightKg: null } })])).toThrow(/cannot also be a shooting/);
    expect(() => validateNodes([node({ key: 'x', name: 'X', kind: 'lift', lift: null })])).toThrow(/sets and reps/);
    expect(() => validateNodes([node({ key: 'x', name: 'X', kind: 'lift', lift: { sets: 0, reps: '8', weightKg: null } })])).toThrow(/Sets/);
    expect(() => validateNodes([node({ key: 'x', name: 'X', kind: 'shooting', category: null })])).toThrow(/shot type/);
  });
  it('estimate counts lifts (sets × (45 s + rest)) and timed drills', () => {
    expect(estimateMinutes(gymNodes())).toBe(Math.max(5, Math.round((Math.round((3 * 165) / 60) + Math.round((3 * 135) / 60)) / 5) * 5));
    expect(estimateMinutes([node({ key: 'h', name: 'Pound', kind: 'skill', targetMinutes: 12 })])).toBe(10);
  });
  it('template category + target minutes + focus save; scheduling copies kind / lift / category into the workout', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'Leg day', tracker, 'gym');
    await saveTemplate(db, tpl.id, { nodes: gymNodes(), targetMinutes: 50, description: 'Legs + pull' }, tracker);
    await expect(saveTemplate(db, tpl.id, { targetMinutes: 0 }, tracker)).rejects.toThrow(/1–600/);
    await expect(saveTemplate(db, tpl.id, { category: 'yoga' as never }, tracker)).rejects.toThrow(/category/);
    const { workout, entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-12', plannedStartMin: null, plannedDurationMin: null }, tracker);
    expect(workout.category).toBe('gym');
    expect(entries[0]).toMatchObject({ kind: 'lift', group: 'gym', defaultCategory: null, tracksShooting: false, lift: { sets: 3, reps: '5', weightKg: 60, restSec: 120 } });
    expect(liftTargetText(entries[1]!.lift)).toBe('3 × 6-8 · BW');
    // edit a scheduled drill: switch it to a shooting drill and back
    await updateDrillEntry(db, entries[1]!.id, { kind: 'shooting', defaultCategory: 'three', targetAttempts: 10, lift: null }, tracker);
    expect((await workoutTables(db).entries.get(entries[1]!.id))!.tracksShooting).toBe(true);
    await updateDrillEntry(db, entries[1]!.id, { kind: 'lift', defaultCategory: null, lift: { sets: 2, reps: '10', weightKg: null }, targetAttempts: undefined }, tracker);
    expect((await workoutTables(db).entries.get(entries[1]!.id))!).toMatchObject({ kind: 'lift', targetAttempts: 10, tracksShooting: false });
    const added = await addDrillEntry(db, workout.id, { name: 'Calf Raises', category: null, kind: 'lift', lift: { sets: 3, reps: '15', weightKg: null, bodyweight: true } }, tracker);
    expect(kindOf(added)).toBe('lift');
  });
});

describe('gym lift logging', () => {
  it('parse reps / weight (comma decimals, BW, limits)', () => {
    expect(parseReps('8')).toEqual({ ok: true, value: 8 });
    expect(parseReps('')).toEqual({ ok: true, value: null });
    expect(parseReps('8.5').ok).toBe(false);
    expect(parseReps('1000').ok).toBe(false);
    expect(parseWeight('62,5')).toEqual({ ok: true, value: 62.5 });
    expect(parseWeight('')).toEqual({ ok: true, value: null });
    expect(parseWeight('BW')).toEqual({ ok: true, value: null });
    expect(parseWeight('0')).toEqual({ ok: true, value: null });
    expect(parseWeight('-5').ok).toBe(false);
    expect(parseWeight('1200').ok).toBe(false);
    expect(firstReps('8-10')).toBe(8);
    expect(firstReps('AMRAP')).toBeNull();
  });
  it('add / tick / edit / delete sets; reps required to tick; moving the workout moves its sets', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'Leg day', tracker, 'gym');
    await saveTemplate(db, tpl.id, { nodes: gymNodes() }, tracker);
    const { activity, entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-12', plannedStartMin: null, plannedDurationMin: null }, tracker);
    const sq = entries[0]!;
    const s1 = await addLiftSet(db, { drillEntryId: sq.id, reps: 5, weightKg: 60, done: true }, tracker);
    expect(s1).toMatchObject({ setIndex: 1, exercise: 'Back Squat', date: '2026-12-12', workoutId: sq.workoutId });
    const s2 = await addLiftSet(db, { drillEntryId: sq.id, reps: null, weightKg: 62.5, done: false }, tracker);
    expect(s2.setIndex).toBe(2);
    await expect(updateLiftSet(db, s2.id, { done: true }, tracker)).rejects.toThrow(/reps before ticking/);
    await expect(addLiftSet(db, { drillEntryId: sq.id, reps: 5, weightKg: 2000, done: true }, tracker)).rejects.toThrow(/Weight/);
    await updateLiftSet(db, s2.id, { reps: 5, done: true }, tracker);
    // not a lift drill -> refused
    const tpl2 = await createTemplate(db, 'Shoot', tracker);
    await saveTemplate(db, tpl2.id, { nodes: [node({ key: 'a', name: '3s', category: 'three' })] }, tracker);
    const sh = await scheduleTemplate(db, { templateId: tpl2.id, date: '2026-12-12', plannedStartMin: null, plannedDurationMin: null }, tracker);
    await expect(addLiftSet(db, { drillEntryId: sh.entries[0]!.id, reps: 5, weightKg: 60, done: true }, tracker)).rejects.toThrow(/not a gym lift/);
    await setLiftSetDeleted(db, s1.id, true, tracker);
    expect((await db.liftSets.toArray()).filter(countsAsDone)).toHaveLength(1);
    await setLiftSetDeleted(db, s1.id, false, tracker);
    expect((await db.liftSets.toArray()).filter(countsAsDone)).toHaveLength(2);
    await updateActivity(db, activity.id, { date: '2026-12-14' }, tracker);
    expect((await db.liftSets.toArray()).map((s) => s.date)).toEqual(['2026-12-14', '2026-12-14']);
  });
  it('set logger rows: target rows + extra, never fewer than logged; pre-fill from previous set else target', () => {
    expect(liftRowsPlan(0, 3, 0)).toEqual({ total: 3, virtual: 3 });
    expect(liftRowsPlan(2, 3, 1)).toEqual({ total: 4, virtual: 2 });
    expect(liftRowsPlan(4, 3, 0)).toEqual({ total: 4, virtual: 0 });
    expect(liftRowsPlan(1, 3, -1)).toEqual({ total: 2, virtual: 1 });
    expect(liftRowsPlan(0, 3, -5)).toEqual({ total: 0, virtual: 0 });
    expect(prefillFor(null, { sets: 3, reps: '8-10', weightKg: 40 })).toEqual({ reps: 8, weightKg: 40 });
    expect(prefillFor({ reps: 6, weightKg: 62.5 }, { sets: 3, reps: '8', weightKg: 40 })).toEqual({ reps: 6, weightKg: 62.5 });
    expect(prefillFor(null, { sets: 3, reps: '6-8', weightKg: null, bodyweight: true })).toEqual({ reps: 6, weightKg: null });
  });
});

const ts = '2026-12-11T10:00:00.000Z';
const rec = { createdAt: ts, updatedAt: ts, deletedAt: null };
const lift = (id: string, p: Partial<LiftSet>): LiftSet => ({ id, ...rec, workoutId: 'w1', drillEntryId: 'e1', date: '2026-12-11', exercise: 'Back Squat', setIndex: 1, reps: 5, weightKg: 60, done: true, ...p });

describe('stats + Share with APEX with gym lifts (shooting unaffected)', () => {
  const sets = [
    lift('a', { setIndex: 1, reps: 6, weightKg: 60 }),
    lift('b', { setIndex: 2, reps: 6, weightKg: 62.5 }),
    lift('c', { setIndex: 3, reps: 6, weightKg: 62.5 }),
    lift('d', { setIndex: 4, reps: 6, weightKg: 65, done: false }), // not ticked: not counted
    lift('e', { setIndex: 5, reps: 6, weightKg: 70, deletedAt: ts }), // deleted: not counted
    lift('f', { drillEntryId: 'e2', exercise: 'Pull-ups', setIndex: 1, reps: 8, weightKg: null }),
    lift('g', { workoutId: 'w0', drillEntryId: 'e0', date: '2026-12-01', exercise: 'Back Squat', reps: 5, weightKg: 50 }),
  ];
  it('summarizeLifts: ticked sets only, volume = reps × kg (BW = 0), top weight, per exercise, per period', () => {
    const s = summarizeLifts(sets, '2026-12-11', '2026-12-11');
    expect(s).toMatchObject({ sessions: 1, exercises: 2, sets: 4, reps: 26, volumeKg: 1110 });
    expect(s.byExercise[0]).toMatchObject({ name: 'Back Squat', sets: 3, topKg: 62.5, setsText: '6×60, 6×62.5, 6×62.5 kg' });
    expect(s.byExercise[1]).toMatchObject({ name: 'Pull-ups', sets: 1, topKg: null, setsText: '8 reps (BW)' });
    expect(summarizeLifts(sets).sessions).toBe(2);
    expect(summarizeLifts([], '2026-12-11', '2026-12-11')).toMatchObject({ sets: 0, volumeKg: 0, byExercise: [] });
    expect(setsText([{ reps: 8, weightKg: 20 }, { reps: 8, weightKg: null }])).toBe('8×20, 8×BW kg');
  });

  const base: SummaryData = { shots: [], locations: [], shotTypes: [], workouts: [], drillEntries: [], activities: [], activityTypes: [] };
  const shots = [
    { id: 's1', ...rec, context: 'practice' as const, workoutId: null, drillEntryId: null, gameId: null, date: '2026-12-11', category: 'three' as const, shotTypeId: null, locationId: 'sys-loc-3-top', makes: 12, attempts: 30 },
    { id: 's2', ...rec, context: 'practice' as const, workoutId: null, drillEntryId: null, gameId: null, date: '2026-12-11', category: 'ft' as const, shotTypeId: null, locationId: 'sys-loc-ft', makes: 8, attempts: 10 },
  ];
  const w: Workout = { id: 'w1', ...rec, date: '2026-12-11', title: 'Leg day', activityId: null, status: 'completed', completedAt: ts, notes: '', templateId: null, templateName: null, templateVersion: null, category: 'gym' };
  const de = (id: string, name: string, sortOrder: number): DrillEntry => ({ id, ...rec, workoutId: 'w1', parentId: null, sortOrder, name, drillId: null, completed: true, completedAt: ts, notes: '', tracksShooting: false, defaultCategory: null, targetAttempts: 10, kind: 'lift', group: 'gym', lift: { sets: 3, reps: '6', weightKg: 60 } });
  const range = { from: '2026-12-11', to: '2026-12-11' };

  it('shooting numbers are identical with or without lifts; GYM LIFTS section only when lifts exist', () => {
    const without = buildApexSummary({ ...base, shots }, range);
    const withLifts = buildApexSummary({ ...base, shots, liftSets: sets, workouts: [w], drillEntries: [de('e1', 'Back Squat', 10), de('e2', 'Pull-ups', 20)] }, range);
    const shootingPart = (t: string) => t.slice(t.indexOf('SHOOTING — PRACTICE'), t.indexOf('SHOOTING — GAME'));
    expect(shootingPart(withLifts)).toBe(shootingPart(without));
    expect(withLifts).toContain('FG% (no FTs): 40.0% (12/30)');
    expect(without).not.toContain('GYM LIFTS');
    expect(withLifts).toContain('GYM LIFTS\n4 sets · 26 reps · volume 1,110 kg · 2 exercises · 1 session');
    expect(withLifts).toContain('- Back Squat: 3 sets — 6×60, 6×62.5, 6×62.5 kg (top 62.5 kg)');
    expect(withLifts).toContain('- Pull-ups: 1 set — 8 reps (BW)');
    expect(withLifts).toContain('- Fri 11 Dec Leg day [Gym lifts] (completed, drills 2/2 done)');
    expect(withLifts).toContain('- ✓ Back Squat: 3 sets: 6×60, 6×62.5, 6×62.5 kg');
    // the stats engine never sees lifts: same FG% from shots alone
    expect(summarize(shots, 'practice').fg).toMatchObject({ makes: 12, attempts: 30 });
  });
  it('single-workout share lists only that workout\'s lifts', () => {
    const t = buildApexSummary({ ...base, liftSets: sets, workouts: [w], drillEntries: [de('e1', 'Back Squat', 10)] }, range, { workoutId: 'w1' });
    expect(t).toContain('GYM LIFTS\n4 sets · 26 reps · volume 1,110 kg · 2 exercises');
    expect(t).not.toContain('5×50');
    expect(t).toContain('Type: Gym lifts · Drills: 1 of 1 done');
  });
});

describe('Resume with gym lifts', () => {
  it('a lift with logged sets counts as touched -> Resume opens the next drill; Resume route for a lift is the set logger', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'Mixed', tracker);
    await saveTemplate(db, tpl.id, { nodes: [...gymNodes(), node({ key: 'ft', sortOrder: 30, name: 'Free throws', category: 'ft' })] }, tracker);
    const { activity, workout, entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-11', plannedStartMin: null, plannedDurationMin: null }, tracker);
    const all = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    let p = progressOf(activity, workout, all, [], []);
    expect(p.started).toBe(false);
    expect(p.next!.entry.name).toBe('Back Squat');
    expect(p.category).toBe('gym');
    expect(routeForEntry(p.next!.entry)).toBe(`/track/${entries[0]!.id}`);
    // typed reps on a draft (not ticked) is enough to count as started
    await addLiftSet(db, { drillEntryId: entries[0]!.id, reps: 5, weightKg: 60, done: false }, tracker);
    p = progressOf(activity, workout, all, [], await db.liftSets.toArray());
    expect(p.started).toBe(true);
    expect(p.next!.entry.name).toBe('Pull-ups');
    expect(p.back!.entry.name).toBe('Back Squat');
    // deleted sets do not count
    const [only] = await db.liftSets.toArray();
    await setLiftSetDeleted(db, only!.id, true, tracker);
    p = progressOf(activity, workout, all, [], await db.liftSets.toArray());
    expect(p.started).toBe(false);
    expect(p.next!.entry.name).toBe('Back Squat');
    expect(liveLeaves(all).map((e) => e.name)).toEqual(['Back Squat', 'Pull-ups', 'Free throws']);
    expect(routeForEntry(all.find((e) => e.name === 'Free throws'))).toMatch(/^\/track\//);
  });
});
