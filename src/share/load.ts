import type { BhqDb } from '../db/db';
import type { Activity, DrillEntry, Workout } from '../domain/workouts';
import type { VocabItem } from '../domain/types';
import type { FilmClip, GameLog } from '../domain/games';
import type { SleepLog } from '../domain/wellbeing';
import type { SummaryData } from './summary';

/** Read-only snapshot of everything the summary needs (local IndexedDB only). */
export async function loadSummaryData(db: BhqDb): Promise<SummaryData> {
  const [shots, locations, shotTypes, workouts, drillEntries, activities, activityTypes, liftSets, games, filmClips, sleepLogs] = await Promise.all([
    db.shotEntries.toArray(),
    db.shotLocations.toArray(),
    db.shotTypes.toArray(),
    db.table('workouts').toArray() as Promise<Workout[]>,
    db.table('drillEntries').toArray() as Promise<DrillEntry[]>,
    db.table('activities').toArray() as Promise<Activity[]>,
    db.table('activityTypes').toArray() as Promise<VocabItem[]>,
    db.liftSets.toArray(),
    db.table('gameLogs').toArray().catch(() => []) as Promise<GameLog[]>,
    db.table('filmClips').toArray().catch(() => []) as Promise<FilmClip[]>,
    db.table('sleepLogs').toArray().catch(() => []) as Promise<SleepLog[]>,
  ]);
  return { shots, locations, shotTypes, workouts, drillEntries, activities, activityTypes, liftSets, games, filmClips, sleepLogs };
}
