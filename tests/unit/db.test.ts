import { describe, expect, it } from 'vitest';
import { addShot, restoreShot, revertLastEdit, shotsInRange, softDeleteShot, updateShot } from '../../src/db/repo/shots';
import { addLocation, seedDefaults, setVocabArchived, updateVocab } from '../../src/db/repo/vocab';
import { getSettings } from '../../src/db/repo/settings';
import { LOCATION_SEEDS, SEED_VERSION, SHOT_TYPE_SEEDS } from '../../src/db/seeds';
import { createSaveTracker, type SaveState } from '../../src/db/saveTracker';
import { classifyError } from '../../src/db/errors';
import { freshDb } from './helpers';

const base = { date: '2026-12-10', category: 'three' as const, locationId: 'sys-loc-3-right-corner', shotTypeId: 'sys-type-catch-shoot' };

describe('storage: shot entries', () => {
  it('adds, reads back, and stats-relevant fields persist', async () => {
    const { db, tracker } = await freshDb();
    const r = await addShot(db, { ...base, makes: '4', attempts: '10' }, tracker);
    const got = await db.shotEntries.get(r.id);
    expect(got).toMatchObject({ makes: 4, attempts: 10, context: 'practice', deletedAt: null, category: 'three' });
    expect(got!.createdAt).toBe(got!.updatedAt);
  });

  it('rejects invalid input and stores NOTHING', async () => {
    const { db, tracker } = await freshDb();
    for (const [m, a] of [['11', '10'], ['-1', '5'], ['2.5', '5'], ['', '5'], ['3', '']]) {
      await expect(addShot(db, { ...base, makes: m!, attempts: a! }, tracker)).rejects.toThrow();
    }
    await expect(addShot(db, { ...base, date: '2026-02-30', makes: 1, attempts: 2 }, tracker)).rejects.toThrow();
    await expect(addShot(db, { ...base, category: 'ft', contested: true, makes: 1, attempts: 2 }, tracker)).resolves.not.toHaveProperty('contested');
    expect(await db.shotEntries.count()).toBe(1); // only the valid last one
    expect(tracker.get().status).toBe('saved');
  });

  it('update rejects makes > attempts and keeps the old value', async () => {
    const { db, tracker } = await freshDb();
    const r = await addShot(db, { ...base, makes: 4, attempts: 10 }, tracker);
    await expect(updateShot(db, r.id, { attempts: '3' }, tracker)).rejects.toThrow("Makes can't be more than attempts.");
    expect((await db.shotEntries.get(r.id))!.attempts).toBe(10);
  });

  it('editing a past entry writes a before-image; revert restores it', async () => {
    const { db, tracker } = await freshDb();
    const r = await addShot(db, { ...base, date: '2026-12-01', makes: 4, attempts: 10 }, tracker);
    await updateShot(db, r.id, { makes: '6' }, tracker, '2026-12-10');
    expect((await db.shotEntries.get(r.id))!.makes).toBe(6);
    expect(await db.editLog.count()).toBe(1);
    expect(await revertLastEdit(db, r.id, tracker)).toBe(true);
    expect((await db.shotEntries.get(r.id))!.makes).toBe(4);
  });

  it('soft delete hides from queries; restore brings it back', async () => {
    const { db, tracker } = await freshDb();
    const r = await addShot(db, { ...base, makes: 4, attempts: 10 }, tracker);
    await softDeleteShot(db, r.id, tracker);
    expect(await shotsInRange(db, '2026-12-01', '2026-12-31')).toHaveLength(0);
    expect(await db.shotEntries.count()).toBe(1); // still physically there
    await restoreShot(db, r.id, tracker);
    expect(await shotsInRange(db, '2026-12-01', '2026-12-31')).toHaveLength(1);
  });

  it('open/contested flag applies to field-goal categories, never free throws', async () => {
    const { db, tracker } = await freshDb();
    const f = await addShot(db, { ...base, category: 'finishing', locationId: 'sys-loc-fin-left', contested: true, makes: 2, attempts: 5 }, tracker);
    expect((await db.shotEntries.get(f.id))!.contested).toBe(true);
    const t = await addShot(db, { ...base, category: 'three', locationId: 'sys-loc-3-top', contested: false, makes: 1, attempts: 2 }, tracker);
    expect((await db.shotEntries.get(t.id))!.contested).toBe(false);
    const moved = await updateShot(db, f.id, { category: 'ft' }, tracker);
    expect(moved.contested).toBeUndefined();
    // open and contested at the same spot are separate keyed entries
    const a = await addShot(db, { ...base, category: 'three', locationId: 'sys-loc-3-top', contested: true, makes: 1, attempts: 1 }, tracker);
    expect(a.id).not.toBe(t.id);
  });
});

describe('seeding (APEX defaults, editable)', () => {
  it('seeds 14 locations + shot types once, never overwrites edits or archived items', async () => {
    const { db, tracker } = await freshDb();
    expect(await seedDefaults(db)).toBe(true);
    expect(await db.shotLocations.count()).toBe(14);
    expect(LOCATION_SEEDS.filter((l) => l.category === 'three')).toHaveLength(5);
    expect(LOCATION_SEEDS.filter((l) => l.category === 'mid')).toHaveLength(5);
    expect(LOCATION_SEEDS.filter((l) => l.category === 'finishing')).toHaveLength(3);
    expect(LOCATION_SEEDS.filter((l) => l.category === 'ft')).toHaveLength(1);
    expect(await db.shotTypes.count()).toBe(SHOT_TYPE_SEEDS.length);
    await updateVocab(db, 'shotLocations', 'sys-loc-3-left-corner', { name: 'My corner', courtX: 6 }, tracker);
    await setVocabArchived(db, 'shotTypes', 'sys-type-dunk', true, tracker);
    expect(await seedDefaults(db)).toBe(false);
    expect((await db.shotLocations.get('sys-loc-3-left-corner'))!.name).toBe('My corner');
    expect((await db.shotTypes.get('sys-type-dunk'))!.deletedAt).not.toBeNull();
    expect((await getSettings(db)).seedVersion).toBe(SEED_VERSION);
  });
  it('orientation: right corner is on screen-right (x > 50), hoop at top (corners near y=0)', () => {
    const rc = LOCATION_SEEDS.find((l) => l.id === 'sys-loc-3-right-corner')!;
    const lc = LOCATION_SEEDS.find((l) => l.id === 'sys-loc-3-left-corner')!;
    expect(rc.x).toBeGreaterThan(50);
    expect(lc.x).toBeLessThan(50);
    expect(LOCATION_SEEDS.find((l) => l.id === 'sys-loc-3-top')!.y).toBeGreaterThan(rc.y);
    expect(LOCATION_SEEDS.find((l) => l.id === 'sys-loc-3-right-wing')!.x).toBeGreaterThan(50);
  });
  it('custom locations validate coordinates and names', async () => {
    const { db, tracker } = await freshDb();
    await expect(addLocation(db, { name: '  ', defaultCategory: 'mid' }, tracker)).rejects.toThrow();
    await expect(addLocation(db, { name: 'Deep', defaultCategory: 'three', courtX: 150, courtY: 10 }, tracker)).rejects.toThrow();
    const ok = await addLocation(db, { name: 'Logo 3', defaultCategory: 'three', courtX: 50, courtY: 80 }, tracker);
    expect(ok.id).toMatch(/-4/);
  });
});

describe('save tracker', () => {
  it('shows saving -> saved only after commit, error on failure', async () => {
    const t = createSaveTracker();
    const states: SaveState['status'][] = [];
    t.subscribe((s) => states.push(s.status));
    let resolve!: () => void;
    const p = t.track(new Promise<void>((r) => (resolve = r)));
    expect(t.get().status).toBe('saving');
    resolve();
    await p;
    expect(t.get().status).toBe('saved');
    await expect(t.track(Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' })))).rejects.toThrow();
    const s = t.get();
    expect(s.status).toBe('error');
    expect(s.status === 'error' && s.message).toMatch(/out of storage/);
    expect(states).toEqual(['saving', 'saved', 'saving', 'error']);
  });
  it('classifies Dexie-style errors', () => {
    expect(classifyError({ name: 'AbortError', inner: { name: 'QuotaExceededError' } })).toBe('quota');
    expect(classifyError({ name: 'VersionError' })).toBe('version-newer');
    expect(classifyError({ name: 'MissingAPIError' })).toBe('unavailable');
    expect(classifyError({ name: 'DatabaseClosedError' })).toBe('closed');
  });
});
