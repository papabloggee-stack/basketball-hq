import { describe, expect, it, vi } from 'vitest';
import { createTapQueue } from '../../src/db/tapQueue';
import { createSaveTracker } from '../../src/db/saveTracker';
import { buildBackup, validateBackupText, exportBackup } from '../../src/backup/backup';
import { seedDefaults } from '../../src/db/repo/vocab';
import { type ShotKey } from '../../src/db/repo/shots';
import { aggregate } from '../../src/domain/stats';
import { freshDb } from './helpers';

const key = (over: Partial<ShotKey> = {}): ShotKey => ({
  date: '2026-12-10', context: 'practice', workoutId: null, drillEntryId: null, category: 'three',
  locationId: 'sys-loc-3-left-wing', shotTypeId: 'sys-type-catch-shoot', contested: false, ...over,
});

describe('table edits through the queue (regression: typed Edit-by-location values)', () => {
  it('replace is absolute: repeating or re-editing never adds up', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    await q.tap(key(), { kind: 'replace', makes: 3, attempts: 15 }, 'e');
    await q.tap(key(), { kind: 'replace', makes: 3, attempts: 15 }, 'e');
    await q.tap(key(), { kind: 'replace', makes: 4, attempts: 15 }, 'e');
    const rows = await db.shotEntries.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ makes: 4, attempts: 15 });
  });

  it('the exact values from the phone bug all commit; totals are 26/60', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    const vals: [string, number, number][] = [['sys-loc-3-left-corner', 3, 3], ['sys-loc-3-left-wing', 3, 15], ['sys-loc-3-top', 4, 12], ['sys-loc-3-right-wing', 6, 19], ['sys-loc-3-right-corner', 10, 11]];
    await Promise.all(vals.map(([locationId, makes, attempts]) => q.tap(key({ locationId }), { kind: 'replace', makes, attempts }, 'e')));
    expect(aggregate(await db.shotEntries.toArray())).toMatchObject({ makes: 26, attempts: 60 });
    expect(tracker.get().status).toBe('saved');
  });

  it('editRow changes the existing row whatever its type/contested flag, is undoable, and rejects makes > attempts', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    await q.tap(key({ contested: true, shotTypeId: null }), { kind: 'make' }, 'm');
    const id = (await db.shotEntries.toArray())[0]!.id;
    await q.tap(key(), { kind: 'editRow', id, makes: 6, attempts: 19 }, 'e');
    expect(await db.shotEntries.get(id)).toMatchObject({ makes: 6, attempts: 19, contested: true });
    await expect(q.tap(key(), { kind: 'editRow', id, makes: 20, attempts: 19 }, 'e')).rejects.toThrow("Makes can't be more than attempts.");
    expect(await db.shotEntries.get(id)).toMatchObject({ makes: 6, attempts: 19 });
    await q.undo();
    expect(await db.shotEntries.get(id)).toMatchObject({ makes: 1, attempts: 1 });
    expect(tracker.get().status).not.toBe('saving');
  });

  it('a rejected edit does not wedge the queue: later taps still save', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    await expect(q.tap(key(), { kind: 'replace', makes: 3, attempts: 1 }, 'bad')).rejects.toThrow();
    await q.tap(key(), { kind: 'make' }, 'ok');
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ makes: 1, attempts: 1 });
    expect(q.pending).toBe(0);
  });

  it('a hung write times out, the queue moves on, and nothing stays "Saving…"', async () => {
    const { db } = await freshDb();
    const tracker = createSaveTracker(50);
    const q = createTapQueue(db, tracker, 120);
    // Make the first write hang forever (like a stuck IndexedDB transaction).
    const real = db.transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
    let hung = false;
    const spy = vi.spyOn(db, 'transaction').mockImplementation(((...a: unknown[]) => {
      if (!hung) { hung = true; return new Promise(() => undefined); }
      return real(...a);
    }) as never);
    const first = q.tap(key(), { kind: 'make' }, 'hangs');
    await new Promise((r) => setTimeout(r, 80));
    expect(tracker.get().status).toBe('error'); // watchdog: not stuck on "saving"
    await expect(first).rejects.toThrow(/taking too long/);
    const second = await q.tap(key(), { kind: 'make' }, 'works').then(() => 'ok');
    expect(second).toBe('ok');
    spy.mockRestore();
    expect(tracker.get().status).toBe('saved');
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ makes: 1, attempts: 1 });
  });

  it('a backup taken after table edits contains the edited values and verifies', async () => {
    const { db, tracker } = await freshDb();
    await seedDefaults(db);
    const q = createTapQueue(db, tracker);
    await q.tap(key(), { kind: 'replace', makes: 3, attempts: 15 }, 'e');
    await q.tap(key({ locationId: 'sys-loc-3-top' }), { kind: 'replace', makes: 4, attempts: 12 }, 'e');
    await q.tap(key(), { kind: 'replace', makes: 5, attempts: 15 }, 'e'); // edited again
    const file = await buildBackup(db);
    const rows = (file.tables.shotEntries as { locationId: string; makes: number; attempts: number }[]);
    const byLoc = Object.fromEntries(rows.map((r) => [r.locationId, [r.makes, r.attempts]]));
    expect(byLoc['sys-loc-3-left-wing']).toEqual([5, 15]);
    expect(byLoc['sys-loc-3-top']).toEqual([4, 12]);
    const { text } = await exportBackup(db);
    const v = await validateBackupText(text, db);
    expect(v.ok).toBe(true);
  });
});

describe('save status watchdog', () => {
  it('shows an error instead of "Saving…" forever, then recovers to Saved when the write finally lands', async () => {
    const t = createSaveTracker(30);
    let release!: () => void;
    const p = t.track(new Promise<void>((r) => { release = r; }));
    expect(t.get().status).toBe('saving');
    await new Promise((r) => setTimeout(r, 60));
    expect(t.get().status).toBe('error');
    release();
    await p;
    expect(t.get().status).toBe('saved');
  });
  it('a failing write surfaces an error and a later success clears it', async () => {
    const t = createSaveTracker();
    await expect(t.track(Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(t.get().status).toBe('error');
    await t.track(Promise.resolve(1));
    expect(t.get().status).toBe('saved');
  });
  it('a throwing listener cannot break saving', async () => {
    const t = createSaveTracker();
    t.subscribe(() => { throw new Error('bad listener'); });
    await expect(t.track(Promise.resolve(2))).resolves.toBe(2);
    expect(t.get().status).toBe('saved');
  });
});
