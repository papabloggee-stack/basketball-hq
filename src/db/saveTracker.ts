/**
 * Save status: every repository write goes through track().
 * "saved" is set only AFTER the promise resolves, i.e. after the IndexedDB
 * transaction has committed. Errors stay visible until the next successful save.
 */
import { friendlyMessage } from './errors';

export type SaveState =
  | { status: 'idle' }
  | { status: 'saving'; pending: number }
  | { status: 'saved'; at: Date }
  | { status: 'error'; message: string; at: Date };

type Listener = (s: SaveState) => void;

export function createSaveTracker() {
  let state: SaveState = { status: 'idle' };
  let pending = 0;
  let lastError: SaveState | null = null;
  const listeners = new Set<Listener>();
  const emit = (s: SaveState) => {
    state = s;
    listeners.forEach((l) => l(s));
  };
  return {
    get: () => state,
    get pending() {
      return pending;
    },
    subscribe(l: Listener) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async track<T>(work: Promise<T>): Promise<T> {
      pending++;
      emit({ status: 'saving', pending });
      try {
        const v = await work;
        pending--;
        lastError = null;
        emit(pending > 0 ? { status: 'saving', pending } : { status: 'saved', at: new Date() });
        return v;
      } catch (e) {
        pending--;
        lastError = { status: 'error', message: friendlyMessage(e), at: new Date() };
        emit(lastError);
        throw e;
      }
    },
  };
}

export type SaveTracker = ReturnType<typeof createSaveTracker>;
export const saveTracker = createSaveTracker();
