/**
 * Save status: every repository write goes through track().
 * "saved" is set only AFTER the promise resolves, i.e. after the IndexedDB
 * transaction has committed. Real storage errors stay visible until cleared
 * on navigation or the next successful save.
 *
 * Validation errors (ValidationError) are NEVER promoted to global save errors:
 * forms display them inline next to the offending field (AUDIT L20).
 */
import { classifyError, friendlyMessage, WriteStalledError } from './errors';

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
  let hadSaved = false;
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
    else if (hadSaved) emit({ status: 'saved', at: new Date() });
    else emit({ status: 'idle' });
  };
  return {
    get: () => state,
    get pending() {
      return pending + stalled;
    },
    clearError() {
      if (lastError || state.status === 'error') {
        lastError = null;
        settleState();
      }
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
        hadSaved = true;
        lastError = null;
        settleState();
        return v;
      } catch (e) {
        finish();
        // L20: Validation errors stay inline on the form and never leak into the global save banner.
        if (classifyError(e) === 'validation') {
          settleState();
          throw e;
        }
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
