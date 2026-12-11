/**
 * Save status: every repository write goes through track().
 * "saved" is set only AFTER the promise resolves, i.e. after the IndexedDB
 * transaction has committed. Errors stay visible until the next successful save.
 *
 * Watchdog: if a write has not settled after STALL_MS we stop showing "Saving…"
 * and show an error instead ("Not saved, tap to retry"). If the write finishes
 * later, the pill returns to "Saved" by itself. The pill can never hang on "Saving…".
 */
import { friendlyMessage, WriteStalledError } from './errors';

export type SaveState =
  | { status: 'idle' }
  | { status: 'saving'; pending: number }
  | { status: 'saved'; at: Date }
  | { status: 'error'; message: string; at: Date };

type Listener = (s: SaveState) => void;

export const STALL_MS = 8_000;

export function createSaveTracker(stallMs = STALL_MS) {
  let state: SaveState = { status: 'idle' };
  let pending = 0; // writes still running and not (yet) declared stalled
  let stalled = 0; // writes declared stalled that have not settled
  let lastError: SaveState | null = null;
  const listeners = new Set<Listener>();
  const emit = (s: SaveState) => {
    state = s;
    for (const l of [...listeners]) {
      try { l(s); } catch { /* a broken listener must never break saving */ }
    }
  };
  const settleState = () => {
    if (pending > 0) emit({ status: 'saving', pending });
    else if (stalled > 0) emit({ status: 'error', message: new WriteStalledError().message, at: new Date() });
    else if (lastError) emit(lastError);
    else emit({ status: 'saved', at: new Date() });
  };
  return {
    get: () => state,
    get pending() {
      return pending + stalled;
    },
    subscribe(l: Listener) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async track<T>(work: Promise<T>): Promise<T> {
      pending++;
      let done = false;
      let isStalled = false;
      emit({ status: 'saving', pending });
      const timer = setTimeout(() => {
        if (done) return;
        isStalled = true;
        pending--;
        stalled++;
        settleState();
      }, stallMs);
      const finish = () => {
        done = true;
        clearTimeout(timer);
        if (isStalled) stalled--;
        else pending--;
      };
      try {
        const v = await work;
        finish();
        lastError = null;
        settleState();
        return v;
      } catch (e) {
        finish();
        lastError = { status: 'error', message: friendlyMessage(e), at: new Date() };
        if (pending > 0) emit({ status: 'saving', pending });
        else emit(lastError);
        throw e;
      }
    },
  };
}

export type SaveTracker = ReturnType<typeof createSaveTracker>;
export const saveTracker = createSaveTracker();
