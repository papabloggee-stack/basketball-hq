import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings } from '../db/repo/settings';
import { DEFAULT_SETTINGS, type AppSettings } from '../domain/types';
import { useDb } from './context';

export function useSettings(): AppSettings {
  const db = useDb();
  return useLiveQuery(() => getSettings(db), [], DEFAULT_SETTINGS);
}

/** v3 haptic vibration patterns (SPEC §6), respecting settings.vibration. */
export const HAPTICS = {
  make: [18] as number[],
  miss: [10, 20, 10] as number[],
  setComplete: [24, 30, 36] as number[],
  workoutComplete: [30, 40, 30, 40, 60] as number[],
  undo: [12] as number[],
} as const;

/** Short haptic pulse on Android; no-op where unsupported or when turned off. */
export function buzz(enabled: boolean, pattern: number | number[] = 12) {
  if (!enabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch {
    /* ignore */
  }
}

/** Court mode is a per-device display choice (not user data), so it lives in localStorage. */
export function getCourtMode(): boolean {
  try { return localStorage.getItem('bhq-court-mode') === '1'; } catch { return false; }
}
export function setCourtMode(on: boolean) {
  try { localStorage.setItem('bhq-court-mode', on ? '1' : '0'); } catch { /* ignore */ }
  document.documentElement.toggleAttribute('data-theme', false);
  if (on) document.documentElement.setAttribute('data-theme', 'court');
}
