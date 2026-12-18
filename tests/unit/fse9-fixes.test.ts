import { describe, expect, it } from 'vitest';
import { drillTypeOf, parseTime24 } from '../../src/domain/workouts';
import { collectFormShootingIds, filterForShotTypeStats, isFormShootingName } from '../../src/domain/stats';
import { SHOT_TYPE_SEEDS, JUMP_SHOT_TYPES } from '../../src/db/seeds';
import { seedDefaults } from '../../src/db/repo/vocab';
import { addActivity, addActivityStep, addDrill, deleteDrillPermanently, removeActivityStep, scheduleTemplate, createTemplate, saveTemplate, toggleActivityStep, workoutTables } from '../../src/db/repo/workouts';
import { buildApexSummary } from '../../src/share/summary';
import { freshDb } from './helpers';

describe('FSE-9 fixes', () => {
  it('Point 2: parseTime24 accepts 24-hour times like 18:30, 6:30, 1830, empty, and rejects invalid', () => {
    expect(parseTime24('18:30')).toEqual({ ok: true, minutes: 18 * 60 + 30, formatted: '18:30' });
    expect(parseTime24('6:30')).toEqual({ ok: true, minutes: 6 * 60 + 30, formatted: '06:30' });
    expect(parseTime24('00:00')).toEqual({ ok: true, minutes: 0, formatted: '00:00' });
    expect(parseTime24('23:59')).toEqual({ ok: true, minutes: 1439, formatted: '23:59' });
    expect(parseTime24('1830')).toEqual({ ok: true, minutes: 1110, formatted: '18:30' });
    expect(parseTime24('')).toEqual({ ok: true, minutes: null, formatted: '' });
    expect(parseTime24('24:00').ok).toBe(false);
    expect(parseTime24('18:60').ok).toBe(false);
    expect(parseTime24('abc').ok).toBe(false);
  });

  it('Point 3: drillTypeOf maps Shooting, Dribbling, Finishing, Gym lift and keeps legacy skill drills', () => {
    expect(drillTypeOf({ kind: 'shooting', category: 'three' })).toBe('shooting');
    expect(drillTypeOf({ kind: 'shooting', category: 'finishing' })).toBe('finishing');
    expect(drillTypeOf({ kind: 'skill', group: 'handling', name: 'Pound dribble' })).toBe('dribbling');
    expect(drillTypeOf({ kind: 'skill', name: 'Mikan layups' })).toBe('finishing');
    expect(drillTypeOf({ kind: 'skill', name: 'Legacy warm-up' })).toBe('dribbling');
    expect(drillTypeOf({ kind: 'lift', group: 'gym' })).toBe('lift');
  });

  it('Point 4: deleteDrillPermanently removes library drill while keeping scheduled workout history intact', async () => {
    const { db } = await freshDb();
    const d = await addDrill(db, { name: 'Accidental drill', category: 'three', kind: 'shooting', group: 'shooting' });
    const tpl = await createTemplate(db, 'Test workout');
    await saveTemplate(db, tpl.id, {
      nodes: [{ key: 'n1', parentKey: null, sortOrder: 10, name: d.name, drillId: d.id, category: 'three', setSize: 10, kind: 'shooting', group: 'shooting' }],
    });
    const { workout } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-18', plannedStartMin: 18 * 60 + 30, plannedDurationMin: 60 });
    await deleteDrillPermanently(db, d.id);
    expect(await workoutTables(db).drills.get(d.id)).toBeUndefined();
    const entries = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.name).toBe('Accidental drill');
  });

  it('Point 5a: Stationary shot type is seeded for existing v1 users without overwriting edits', async () => {
    expect(SHOT_TYPE_SEEDS.some((s) => s.id === 'sys-type-stationary' && s.name === 'Stationary')).toBe(true);
    expect(JUMP_SHOT_TYPES).toContain('sys-type-stationary');
    const { db } = await freshDb();
    // Simulate existing user at seedVersion 1 with a renamed shot type
    await db.shotTypes.add({ id: 'sys-type-catch-shoot', name: 'My C&S', sortOrder: 10, isSeed: true, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', deletedAt: null });
    await db.settings.put({ key: 'app', value: { seedVersion: 1 } });
    expect(await seedDefaults(db)).toBe(true);
    expect((await db.shotTypes.get('sys-type-stationary'))?.name).toBe('Stationary');
    expect((await db.shotTypes.get('sys-type-catch-shoot'))?.name).toBe('My C&S');
  });

  it('Point 5b: Form shooting and free throws are excluded from per-shot-type stats (and share summary) while kept in totals', () => {
    expect(isFormShootingName('Form Shooting')).toBe(true);
    expect(isFormShootingName('1-hand form shots')).toBe(true);
    expect(isFormShootingName('Corner 3s')).toBe(false);

    const formIds = collectFormShootingIds(
      [{ id: 'd-form', name: 'Form Shooting' }, { id: 'd-3pt', name: 'Corner 3s' }],
      [{ id: 'w-form', title: 'Form shooting warmup' }, { id: 'w-main', title: 'Shooting session' }],
    );
    const base = { createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z', deletedAt: null };
    const rows = [
      { ...base, id: 's1', context: 'practice' as const, date: '2026-12-18', category: 'mid' as const, shotTypeId: 'sys-type-stationary', locationId: 'sys-loc-mid-top', makes: 10, attempts: 10, contested: false, workoutId: 'w-main', drillEntryId: 'd-form', gameId: null },
      { ...base, id: 's2', context: 'practice' as const, date: '2026-12-18', category: 'ft' as const, shotTypeId: 'sys-type-stationary', locationId: 'sys-loc-ft', makes: 9, attempts: 10, contested: null, workoutId: 'w-main', drillEntryId: 'd-3pt', gameId: null },
      { ...base, id: 's3', context: 'practice' as const, date: '2026-12-18', category: 'three' as const, shotTypeId: 'sys-type-stationary', locationId: 'sys-loc-3-top', makes: 4, attempts: 10, contested: false, workoutId: 'w-main', drillEntryId: 'd-3pt', gameId: null },
    ];
    const filtered = filterForShotTypeStats(rows, formIds.drillEntryIds, formIds.workoutIds);
    expect(filtered.map((r) => r.id)).toEqual(['s3']);

    const text = buildApexSummary({
      shots: rows,
      locations: [],
      shotTypes: [{ ...base, id: 'sys-type-stationary', name: 'Stationary', sortOrder: 40, isSeed: true }],
      workouts: [{ ...base, id: 'w-main', date: '2026-12-18', title: 'Shooting session', activityId: null, status: 'completed', completedAt: null, notes: '', templateId: null, templateName: null, templateVersion: null }],
      drillEntries: [
        { ...base, id: 'd-form', workoutId: 'w-main', parentId: null, sortOrder: 10, name: 'Form Shooting', drillId: null, completed: true, completedAt: null, notes: '', tracksShooting: true, defaultCategory: 'mid', targetAttempts: 10 },
        { ...base, id: 'd-3pt', workoutId: 'w-main', parentId: null, sortOrder: 20, name: 'Corner 3s', drillId: null, completed: true, completedAt: null, notes: '', tracksShooting: true, defaultCategory: 'three', targetAttempts: 10 },
      ],
      activities: [],
      activityTypes: [],
    }, { from: '2026-12-18', to: '2026-12-18' });
    // Overall totals keep all 30 shots; By shot type only counts s3 (4/10 = 40.0%)
    expect(text).toContain('All shots: 30 attempts incl. FTs (23 made)');
    expect(text).toContain('- Stationary: 40.0% (4/10)');
    expect(text).not.toContain('- Stationary: 76.7%');
  });

  it('Point 8: custom activity steps can be added, toggled (auto-completing when all done), and removed', async () => {
    const { db } = await freshDb();
    const act = await addActivity(db, {
      title: 'Stretch',
      typeId: 'custom',
      date: '2026-12-18',
      plannedStartMin: 18 * 60 + 30,
      plannedDurationMin: 20,
      steps: [{ id: 'st1', title: 'Hamstrings', done: false }, { id: 'st2', title: 'Hip flexors', done: false }],
    });
    expect(act.steps).toHaveLength(2);
    expect(act.status).toBe('planned');

    const a1 = await toggleActivityStep(db, act.id, 'st1');
    expect(a1.status).toBe('planned');
    const a2 = await toggleActivityStep(db, act.id, 'st2');
    expect(a2.status).toBe('completed');

    // Unticking reverts to planned
    const a3 = await toggleActivityStep(db, act.id, 'st1');
    expect(a3.status).toBe('planned');

    // Inline add & remove
    const a4 = await addActivityStep(db, act.id, 'Calves');
    expect(a4.steps).toHaveLength(3);
    const a5 = await removeActivityStep(db, act.id, 'st1');
    expect(a5.steps).toHaveLength(2);
  });
});
