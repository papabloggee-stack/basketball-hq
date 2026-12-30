import type { Table } from 'dexie';
import type { BhqDb } from '../db';
import { saveTracker, type SaveTracker } from '../saveTracker';
import { newId } from '../../domain/ids';
import type { LocalDate } from '../../domain/dates';
import type {
  FilmClip,
  FocusGoal,
  GameCheckin,
  GameCheckinGoal,
  GameLog,
  PhysicalTest,
  ScoutingProfile,
  TurnoverTag,
} from '../../domain/games';

const nowIso = () => new Date().toISOString();

export function v3Tables(db: BhqDb) {
  return {
    focusGoals: db.table('focusGoals') as Table<FocusGoal, string>,
    gameLogs: db.table('gameLogs') as Table<GameLog, string>,
    gameCheckins: db.table('gameCheckins') as Table<GameCheckin, string>,
    filmClips: db.table('filmClips') as Table<FilmClip, string>,
    physicalTests: db.table('physicalTests') as Table<PhysicalTest, string>,
    scoutingProfile: db.table('scoutingProfile') as Table<ScoutingProfile, string>,
  };
}

// ---------- Today's Focus Goals ----------
export async function listFocusGoals(db: BhqDb): Promise<FocusGoal[]> {
  const rows = await v3Tables(db).focusGoals.orderBy('sortOrder').toArray();
  return rows.filter((r) => !r.deletedAt);
}

export async function saveFocusGoals(db: BhqDb, texts: string[], tracker: SaveTracker = saveTracker): Promise<FocusGoal[]> {
  const tb = v3Tables(db);
  const cleaned = texts.map((t) => t.trim()).filter(Boolean).slice(0, 2);
  return tracker.track(db.transaction('rw', tb.focusGoals, async () => {
    const existing = await tb.focusGoals.toArray();
    const now = nowIso();
    for (const row of existing) {
      if (!row.deletedAt) await tb.focusGoals.put({ ...row, deletedAt: now, updatedAt: now });
    }
    const created: FocusGoal[] = [];
    for (let i = 0; i < cleaned.length; i++) {
      const row: FocusGoal = {
        id: newId(),
        text: cleaned[i]!,
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      await tb.focusGoals.put(row);
      created.push(row);
    }
    return created;
  }));
}

// ---------- Game Logs ----------
export interface GameLogInput {
  id?: string;
  date: LocalDate;
  opponent: string;
  result?: 'W' | 'L' | null;
  scoreUs?: number | null;
  scoreThem?: number | null;
  minutes: number;
  pts: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  ftm: number;
  fta: number;
  oreb: number;
  dreb: number;
  ast: number;
  tov: number;
  stl: number;
  pf: number;
  rimOpenMakes?: number;
  rimOpenAtt?: number;
  rimContMakes?: number;
  rimContAtt?: number;
  turnoverTags?: Partial<Record<TurnoverTag, number>>;
  coachFeedback?: string;
  reflection?: string;
}

export async function saveGameLog(db: BhqDb, input: GameLogInput, tracker: SaveTracker = saveTracker): Promise<GameLog> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.gameLogs, async () => {
    const now = nowIso();
    const prev = input.id ? await tb.gameLogs.get(input.id) : undefined;
    const row: GameLog = {
      id: prev?.id ?? newId(),
      date: input.date,
      opponent: input.opponent.trim() || 'Opponent',
      result: input.result ?? null,
      scoreUs: input.scoreUs ?? null,
      scoreThem: input.scoreThem ?? null,
      minutes: Math.max(0, Number(input.minutes) || 0),
      pts: Math.max(0, Number(input.pts) || 0),
      fgm: Math.max(0, Number(input.fgm) || 0),
      fga: Math.max(0, Number(input.fga) || 0),
      tpm: Math.max(0, Number(input.tpm) || 0),
      tpa: Math.max(0, Number(input.tpa) || 0),
      ftm: Math.max(0, Number(input.ftm) || 0),
      fta: Math.max(0, Number(input.fta) || 0),
      oreb: Math.max(0, Number(input.oreb) || 0),
      dreb: Math.max(0, Number(input.dreb) || 0),
      ast: Math.max(0, Number(input.ast) || 0),
      tov: Math.max(0, Number(input.tov) || 0),
      stl: Math.max(0, Number(input.stl) || 0),
      pf: Math.max(0, Number(input.pf) || 0),
      rimOpenMakes: input.rimOpenMakes ?? 0,
      rimOpenAtt: input.rimOpenAtt ?? 0,
      rimContMakes: input.rimContMakes ?? 0,
      rimContAtt: input.rimContAtt ?? 0,
      turnoverTags: input.turnoverTags ?? {},
      coachFeedback: input.coachFeedback?.trim() || '',
      reflection: input.reflection?.trim() || '',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    };
    await tb.gameLogs.put(row);
    return row;
  }));
}

export async function deleteGameLog(db: BhqDb, id: string, tracker: SaveTracker = saveTracker): Promise<void> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.gameLogs, async () => {
    const cur = await tb.gameLogs.get(id);
    if (cur) await tb.gameLogs.put({ ...cur, deletedAt: nowIso(), updatedAt: nowIso() });
  }));
}

// ---------- Game Check-ins (Pre / Post) ----------
export async function saveGameCheckin(
  db: BhqDb,
  input: { id?: string; gameId?: string | null; date: LocalDate; kind: 'pre' | 'post'; goals: GameCheckinGoal[]; warmupDoneIds?: string[]; reflection?: string },
  tracker: SaveTracker = saveTracker,
): Promise<GameCheckin> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.gameCheckins, async () => {
    const now = nowIso();
    const prev = input.id ? await tb.gameCheckins.get(input.id) : undefined;
    const row: GameCheckin = {
      id: prev?.id ?? newId(),
      gameId: input.gameId ?? null,
      date: input.date,
      kind: input.kind,
      goals: input.goals,
      warmupDoneIds: input.warmupDoneIds ?? [],
      reflection: input.reflection?.trim() || '',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    };
    await tb.gameCheckins.put(row);
    return row;
  }));
}

// ---------- Film Clips ----------
export async function addFilmClip(
  db: BhqDb,
  input: { gameId?: string | null; date: LocalDate; url: string; timestamp: string; label: string; tag?: string },
  tracker: SaveTracker = saveTracker,
): Promise<FilmClip> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.filmClips, async () => {
    const now = nowIso();
    const row: FilmClip = {
      id: newId(),
      gameId: input.gameId ?? null,
      date: input.date,
      url: input.url.trim(),
      timestamp: input.timestamp.trim() || '00:00',
      label: input.label.trim() || 'Game clip',
      tag: input.tag?.trim() || '',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await tb.filmClips.put(row);
    return row;
  }));
}

export async function deleteFilmClip(db: BhqDb, id: string, tracker: SaveTracker = saveTracker): Promise<void> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.filmClips, async () => {
    const cur = await tb.filmClips.get(id);
    if (cur) await tb.filmClips.put({ ...cur, deletedAt: nowIso(), updatedAt: nowIso() });
  }));
}

// ---------- Physical Tests ----------
export async function savePhysicalTest(
  db: BhqDb,
  input: Omit<PhysicalTest, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> & { id?: string },
  tracker: SaveTracker = saveTracker,
): Promise<PhysicalTest> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.physicalTests, async () => {
    const now = nowIso();
    const prev = input.id ? await tb.physicalTests.get(input.id) : undefined;
    const row: PhysicalTest = {
      id: prev?.id ?? newId(),
      date: input.date,
      heightCm: input.heightCm ?? null,
      wingspanCm: input.wingspanCm ?? null,
      weightKg: input.weightKg ?? null,
      standingReachCm: input.standingReachCm ?? null,
      verticalCm: input.verticalCm ?? null,
      sprint20mSec: input.sprint20mSec ?? null,
      agilitySec: input.agilitySec ?? null,
      note: input.note?.trim() || '',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    };
    await tb.physicalTests.put(row);
    return row;
  }));
}

export async function deletePhysicalTest(db: BhqDb, id: string, tracker: SaveTracker = saveTracker): Promise<void> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.physicalTests, async () => {
    const cur = await tb.physicalTests.get(id);
    if (cur) await tb.physicalTests.put({ ...cur, deletedAt: nowIso(), updatedAt: nowIso() });
  }));
}

// ---------- Scouting Profile ----------
export const SCOUTING_PROFILE_ID = 'primary';

export async function getScoutingProfile(db: BhqDb): Promise<ScoutingProfile | null> {
  const row = await v3Tables(db).scoutingProfile.get(SCOUTING_PROFILE_ID);
  return row && !row.deletedAt ? row : null;
}

export async function saveScoutingProfile(
  db: BhqDb,
  input: Omit<ScoutingProfile, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>,
  tracker: SaveTracker = saveTracker,
): Promise<ScoutingProfile> {
  const tb = v3Tables(db);
  return tracker.track(db.transaction('rw', tb.scoutingProfile, async () => {
    const now = nowIso();
    const prev = await tb.scoutingProfile.get(SCOUTING_PROFILE_ID);
    const row: ScoutingProfile = {
      id: SCOUTING_PROFILE_ID,
      ...input,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    };
    await tb.scoutingProfile.put(row);
    return row;
  }));
}
