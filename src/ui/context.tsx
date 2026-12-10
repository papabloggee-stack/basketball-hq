import { createContext, useContext, useSyncExternalStore } from 'react';
import type { BhqDb } from '../db/db';
import { saveTracker, type SaveState } from '../db/saveTracker';

export const DbContext = createContext<BhqDb | null>(null);
export function useDb(): BhqDb {
  const db = useContext(DbContext);
  if (!db) throw new Error('Database not ready');
  return db;
}

export function useSaveState(): SaveState {
  return useSyncExternalStore(
    (cb) => saveTracker.subscribe(cb) as unknown as () => void,
    () => saveTracker.get(),
  );
}

export function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
