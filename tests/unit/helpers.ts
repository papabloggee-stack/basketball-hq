import { createDb, openAppDb, type BhqDb } from '../../src/db/db';
import { APP_SCHEMA, type SchemaVersion } from '../../src/db/schema';
import { createSaveTracker } from '../../src/db/saveTracker';

let n = 0;
export function uniqueName(prefix = 'bhq-test') {
  return `${prefix}-${Date.now()}-${n++}`;
}
export async function freshDb(versions: SchemaVersion[] = APP_SCHEMA): Promise<{ db: BhqDb; name: string; safetyName: string; tracker: ReturnType<typeof createSaveTracker> }> {
  const name = uniqueName();
  const safetyName = `${name}-safety`;
  const db = await openAppDb({ name, versions, safetyName });
  return { db, name, safetyName, tracker: createSaveTracker() };
}
export { createDb };
