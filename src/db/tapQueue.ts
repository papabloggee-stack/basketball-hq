/**
 * Tracker tap queue.
 *  - Every tap (MAKE / MISS / set / clear / undo) becomes one committed IndexedDB transaction.
 *  - Taps are SERIALISED in a promise chain, so fast tapping never loses or reorders writes
 *    (each write reads the current row inside its own transaction).
 *  - Undo steps back through the last 20 committed taps (restores the before-image).
 *  - A failed write is kept in `failed` (never silently dropped) and can be retried.
 */
import { nowIso } from '../domain/ids';
import type { ShotEntry } from '../domain/types';
import type { BhqDb } from './db';
import { mergeIntoKeyed, findKeyed, type ShotKey } from './repo/shots';
import { saveTracker, type SaveTracker } from './saveTracker';
import { ValidationError } from './errors';

export type TapOp =
  | { kind: 'make' }
  | { kind: 'miss' }
  | { kind: 'set'; makes: number; attempts: number }
  | { kind: 'clear' };

export interface UndoRecord {
  label: string;
  key: ShotKey;
  before: ShotEntry | null;
  afterId: string | null;
}

export const UNDO_DEPTH = 20;

export function createTapQueue(db: BhqDb, tracker: SaveTracker = saveTracker) {
  let chain: Promise<unknown> = Promise.resolve();
  const undoStack: UndoRecord[] = [];
  const failed: { key: ShotKey; op: TapOp; label: string; error: unknown }[] = [];
  let pending = 0;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  async function run(key: ShotKey, op: TapOp, label: string): Promise<UndoRecord | null> {
    if (op.kind === 'clear') {
      return db.transaction('rw', db.shotEntries, async () => {
        const cur = await findKeyed(db, key);
        if (!cur) return null;
        const t = nowIso();
        await db.shotEntries.put({ ...cur, deletedAt: t, updatedAt: t });
        return { label, key, before: cur, afterId: cur.id };
      });
    }
    const [m, a] = op.kind === 'make' ? [1, 1] : op.kind === 'miss' ? [0, 1] : [op.makes, op.attempts];
    if (op.kind === 'set' && (!Number.isInteger(m) || !Number.isInteger(a) || m < 0 || a < 0 || m > a)) throw new ValidationError("Makes can't be more than attempts.");
    const r = await mergeIntoKeyed(db, key, m, a);
    return { label, key, before: r.before, afterId: r.after.id };
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    pending++;
    notify();
    const p = chain.then(work);
    chain = p.catch(() => undefined).finally(() => {
      pending--;
      notify();
    });
    return tracker.track(p);
  }

  return {
    tap(key: ShotKey, op: TapOp, label: string): Promise<UndoRecord | null> {
      return enqueue(async () => {
        try {
          const rec = await run(key, op, label);
          if (rec) {
            undoStack.push(rec);
            if (undoStack.length > UNDO_DEPTH) undoStack.shift();
          }
          return rec;
        } catch (e) {
          if (!(e instanceof ValidationError)) failed.push({ key, op, label, error: e });
          throw e;
        }
      });
    },
    /** Undo the most recent committed tap (runs after any taps still in the queue). */
    undo(): Promise<UndoRecord | null> {
      return enqueue(async () => {
        const rec = undoStack.pop();
        if (!rec) return null;
        await db.transaction('rw', db.shotEntries, async () => {
          if (rec.before) await db.shotEntries.put({ ...rec.before, updatedAt: nowIso() });
          else if (rec.afterId) await db.shotEntries.delete(rec.afterId); // row was created by that tap
        });
        return rec;
      });
    },
    retryFailed(): Promise<unknown> {
      const items = failed.splice(0);
      return Promise.allSettled(items.map((f) => this.tap(f.key, f.op, f.label)));
    },
    get canUndo() { return undoStack.length > 0; },
    get lastLabel() { return undoStack[undoStack.length - 1]?.label ?? null; },
    get pending() { return pending; },
    get failedCount() { return failed.length; },
    idle: () => chain,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}

export type TapQueue = ReturnType<typeof createTapQueue>;
