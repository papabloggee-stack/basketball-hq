import { DEFAULT_SETTINGS, type AppSettings } from '../../domain/types';
import type { BhqDb } from '../db';
import { saveTracker } from '../saveTracker';

export async function getSettings(db: BhqDb): Promise<AppSettings> {
  const row = await db.settings.get('app');
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<AppSettings>) ?? {}) };
}

export function updateSettings(db: BhqDb, patch: Partial<AppSettings>, tracker = saveTracker): Promise<AppSettings> {
  return tracker.track(
    db.transaction('rw', db.settings, async () => {
      const next = { ...(await getSettings(db)), ...patch };
      await db.settings.put({ key: 'app', value: next });
      return next;
    }),
  );
}
