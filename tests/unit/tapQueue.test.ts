import { describe, expect, it } from 'vitest';
import { createTapQueue } from '../../src/db/tapQueue';
import { addShot, type ShotKey } from '../../src/db/repo/shots';
import { aggregate } from '../../src/domain/stats';
import { freshDb } from './helpers';

const key = (over: Partial<ShotKey> = {}): ShotKey => ({
  date: '2026-12-10', context: 'practice', workoutId: null, drillEntryId: null, category: 'three',
  locationId: 'sys-loc-3-right-corner', shotTypeId: 'sys-type-catch-shoot', contested: null, ...over,
});

describe('tracker tap queue', () => {
  it('500 rapid taps fired without awaiting are all saved, in ONE keyed row', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    const ps = [];
    for (let i = 0; i < 500; i++) ps.push(q.tap(key(), { kind: i % 3 === 0 ? 'make' : 'miss' }, 'RC'));
    await Promise.all(ps);
    const rows = await db.shotEntries.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ makes: 167, attempts: 500 });
    expect(tracker.get().status).toBe('saved');
  });

  it('different shot type / contested flag / drill => separate rows; totals = sum of rows', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    await q.tap(key(), { kind: 'make' }, 'a');
    await q.tap(key({ shotTypeId: 'sys-type-pull-up' }), { kind: 'miss' }, 'b');
    await q.tap(key({ category: 'finishing', locationId: 'sys-loc-fin-left', shotTypeId: null, contested: true }), { kind: 'make' }, 'c');
    await q.tap(key({ category: 'finishing', locationId: 'sys-loc-fin-left', shotTypeId: null, contested: false }), { kind: 'make' }, 'd');
    await q.tap(key({ drillEntryId: 'drill-1' }), { kind: 'make' }, 'e');
    const rows = await db.shotEntries.toArray();
    expect(rows).toHaveLength(5);
    expect(aggregate(rows)).toMatchObject({ makes: 4, attempts: 5 });
  });

  it('undo steps back through taps in order (incl. queued ones) and removes rows it created', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    q.tap(key(), { kind: 'make' }, '1');
    q.tap(key(), { kind: 'make' }, '2');
    q.tap(key(), { kind: 'miss' }, '3');
    await q.undo(); // undoes the miss even though taps were not awaited
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ makes: 2, attempts: 2 });
    await q.undo();
    await q.undo();
    expect(await db.shotEntries.count()).toBe(0);
    expect(await q.undo()).toBeNull();
  });

  it('a set adds N attempts; invalid set rejected and nothing stored; clear soft-deletes (undoable)', async () => {
    const { db, tracker } = await freshDb();
    const q = createTapQueue(db, tracker);
    await q.tap(key(), { kind: 'set', makes: 6, attempts: 10 }, 'set');
    await q.tap(key(), { kind: 'set', makes: 3, attempts: 5 }, 'set');
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ makes: 9, attempts: 15 });
    await expect(q.tap(key(), { kind: 'set', makes: 6, attempts: 5 }, 'bad')).rejects.toThrow();
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ makes: 9, attempts: 15 });
    await q.tap(key(), { kind: 'clear' }, 'clear');
    expect((await db.shotEntries.toArray())[0]!.deletedAt).not.toBeNull();
    await q.undo();
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ deletedAt: null, makes: 9 });
  });

  it('manual "Save set" merges into the same keyed row', async () => {
    const { db, tracker } = await freshDb();
    await addShot(db, { ...key(), makes: 4, attempts: 10 }, tracker);
    await addShot(db, { ...key(), makes: 5, attempts: 10 }, tracker);
    expect(await db.shotEntries.count()).toBe(1);
    expect((await db.shotEntries.toArray())[0]).toMatchObject({ makes: 9, attempts: 20 });
  });
});
