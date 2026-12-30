import type { LocalDate } from './dates';
import type { BaseRecord, UUID } from './types';

export const TURNOVER_TAGS = [
  'bad-pass',
  'lost-handle',
  'charge-off-foul',
  'travel',
  'three-second',
  'other',
] as const;
export type TurnoverTag = (typeof TURNOVER_TAGS)[number];

export const TURNOVER_TAG_LABEL: Record<TurnoverTag, string> = {
  'bad-pass': 'Bad pass',
  'lost-handle': 'Lost handle',
  'charge-off-foul': 'Charge / Off. foul',
  travel: 'Travel',
  'three-second': '3-second',
  other: 'Other',
};

export const TURNOVER_TAG_COLOR: Record<TurnoverTag, string> = {
  'bad-pass': '#EF4444',
  'lost-handle': '#F59E0B',
  'charge-off-foul': '#38BDF8',
  travel: '#94A3B8',
  'three-second': '#A78BFA',
  other: '#64748B',
};

export interface FocusGoal extends BaseRecord {
  text: string;
  sortOrder: number;
}

export interface GameLog extends BaseRecord {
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
  /** Optional rim finishing splits in game */
  rimOpenMakes?: number;
  rimOpenAtt?: number;
  rimContMakes?: number;
  rimContAtt?: number;
  turnoverTags: Partial<Record<TurnoverTag, number>>;
  coachFeedback?: string;
  reflection?: string;
}

export type GoalScore = 'hit' | 'partial' | 'missed' | null;

export interface GameCheckinGoal {
  id: string;
  text: string;
  score?: GoalScore;
  note?: string;
}

export interface GameCheckin extends BaseRecord {
  gameId: UUID | null;
  date: LocalDate;
  kind: 'pre' | 'post';
  goals: GameCheckinGoal[];
  warmupDoneIds?: string[];
  reflection?: string;
}

export interface FilmClip extends BaseRecord {
  gameId: UUID | null;
  date: LocalDate;
  url: string;
  timestamp: string;
  label: string;
  tag?: string;
}

export interface PhysicalTest extends BaseRecord {
  date: LocalDate;
  heightCm?: number | null;
  wingspanCm?: number | null;
  weightKg?: number | null;
  standingReachCm?: number | null;
  verticalCm?: number | null;
  sprint20mSec?: number | null;
  agilitySec?: number | null;
  note?: string;
}

export interface ScoutingProfile extends BaseRecord {
  fullName: string;
  age: number;
  position: string;
  gradYear?: string;
  club: string;
  city: string;
  languages: string;
  bio?: string;
  headshotDataUrl?: string | null;
  highlightUrl?: string;
  highlightLabel?: string;
  fullGameUrls: { label: string; url: string; note?: string }[];
  teamHistory?: string;
}

export const DEFAULT_PREGAME_WARMUP = [
  { id: 'wu-dynamic', label: '5 min dynamic warm-up (RESET)' },
  { id: 'wu-ankle', label: 'Ankle & hip activation' },
  { id: 'wu-form', label: '10 form shots close to rim' },
] as const;

export const APEX_WEIGHT_GOAL_KG = 75.0;
export const APEX_VERTICAL_GAIN_CM = 6.0;
export const APEX_TOV20_GOAL = 2.0;

export function emptyTurnoverTags(): Record<TurnoverTag, number> {
  return {
    'bad-pass': 0,
    'lost-handle': 0,
    'charge-off-foul': 0,
    travel: 0,
    'three-second': 0,
    other: 0,
  };
}

export function statPer20(total: number, totalMinutes: number): number | null {
  if (totalMinutes <= 0) return null;
  return (total / totalMinutes) * 20;
}

export function astToRatio(ast: number, tov: number): { value: number | null; display: string } {
  if (ast === 0 && tov === 0) return { value: null, display: '—' };
  if (tov === 0) return { value: Infinity, display: '∞' };
  const val = ast / tov;
  return { value: val, display: `${val.toFixed(2)}:1` };
}

export function pctOrNull(makes: number, attempts: number): number | null {
  if (attempts <= 0) return null;
  return (makes / attempts) * 100;
}

export function efgPct(fgm: number, tpm: number, fga: number): number | null {
  if (fga <= 0) return null;
  return ((fgm + 0.5 * tpm) / fga) * 100;
}

export function tsPct(pts: number, fga: number, fta: number): number | null {
  const denom = 2 * (fga + 0.44 * fta);
  if (denom <= 0) return null;
  return (pts / denom) * 100;
}

export interface GameAggregate {
  games: number;
  minutes: number;
  pts: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  ftm: number;
  fta: number;
  reb: number;
  ast: number;
  tov: number;
  stl: number;
  pf: number;
  tovPer20: number | null;
  ptsPer20: number | null;
  rebPer20: number | null;
  stlPer20: number | null;
  pfPer20: number | null;
  ftaPer20: number | null;
  astTo: { value: number | null; display: string };
  ftPct: number | null;
  efgPct: number | null;
  tsPct: number | null;
  rimOpenPct: number | null;
  rimOpenAtt: number;
  rimContPct: number | null;
  rimContAtt: number;
  turnoverTags: Record<TurnoverTag, number>;
  taggedTurnoversTotal: number;
}

export function aggregateGames(logs: readonly GameLog[]): GameAggregate {
  const alive = logs.filter((g) => !g.deletedAt);
  let minutes = 0, pts = 0, fgm = 0, fga = 0, tpm = 0, tpa = 0, ftm = 0, fta = 0;
  let reb = 0, ast = 0, tov = 0, stl = 0, pf = 0;
  let rimOpenMakes = 0, rimOpenAtt = 0, rimContMakes = 0, rimContAtt = 0;
  const tags = emptyTurnoverTags();
  for (const g of alive) {
    minutes += g.minutes || 0;
    pts += g.pts || 0;
    fgm += g.fgm || 0;
    fga += g.fga || 0;
    tpm += g.tpm || 0;
    tpa += g.tpa || 0;
    ftm += g.ftm || 0;
    fta += g.fta || 0;
    reb += (g.oreb || 0) + (g.dreb || 0);
    ast += g.ast || 0;
    tov += g.tov || 0;
    stl += g.stl || 0;
    pf += g.pf || 0;
    rimOpenMakes += g.rimOpenMakes || 0;
    rimOpenAtt += g.rimOpenAtt || 0;
    rimContMakes += g.rimContMakes || 0;
    rimContAtt += g.rimContAtt || 0;
    for (const t of TURNOVER_TAGS) {
      tags[t] += g.turnoverTags?.[t] ?? 0;
    }
  }
  const taggedTurnoversTotal = TURNOVER_TAGS.reduce((s, t) => s + tags[t], 0);
  return {
    games: alive.length,
    minutes, pts, fgm, fga, tpm, tpa, ftm, fta, reb, ast, tov, stl, pf,
    tovPer20: statPer20(tov, minutes),
    ptsPer20: statPer20(pts, minutes),
    rebPer20: statPer20(reb, minutes),
    stlPer20: statPer20(stl, minutes),
    pfPer20: statPer20(pf, minutes),
    ftaPer20: statPer20(fta, minutes),
    astTo: astToRatio(ast, tov),
    ftPct: pctOrNull(ftm, fta),
    efgPct: efgPct(fgm, tpm, fga),
    tsPct: tsPct(pts, fga, fta),
    rimOpenPct: pctOrNull(rimOpenMakes, rimOpenAtt),
    rimOpenAtt,
    rimContPct: pctOrNull(rimContMakes, rimContAtt),
    rimContAtt,
    turnoverTags: tags,
    taggedTurnoversTotal,
  };
}

/** Sort games chronologically (oldest -> newest) and split into last N and previous N. */
export function splitRecentGames(logs: readonly GameLog[], n = 5): {
  chronological: GameLog[];
  lastN: GameLog[];
  prevN: GameLog[];
  lastAgg: GameAggregate;
  prevAgg: GameAggregate;
} {
  const chronological = logs
    .filter((g) => !g.deletedAt)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const lastN = chronological.slice(-n);
  const prevN = chronological.slice(Math.max(0, chronological.length - n * 2), Math.max(0, chronological.length - n));
  return {
    chronological,
    lastN,
    prevN,
    lastAgg: aggregateGames(lastN),
    prevAgg: aggregateGames(prevN),
  };
}

export type GameTrendMetric = 'tov20' | 'astTo' | 'ftPct' | 'tsPct';

export function gameMetricValue(g: GameLog, metric: GameTrendMetric): number | null {
  if (metric === 'tov20') return statPer20(g.tov, g.minutes);
  if (metric === 'astTo') {
    if (g.ast === 0 && g.tov === 0) return null;
    return g.tov === 0 ? g.ast : g.ast / g.tov;
  }
  if (metric === 'ftPct') return pctOrNull(g.ftm, g.fta);
  return tsPct(g.pts, g.fga, g.fta);
}
