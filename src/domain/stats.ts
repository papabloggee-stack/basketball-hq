/**
 * Statistics engine — the ONLY place percentages are calculated.
 *
 * Rules (ARCHITECTURE.md §3, APEX defaults):
 *  - Combined % = sum(makes) / sum(attempts). Never an average of percentages.
 *  - attempts = 0 or no rows  -> pct = null ("No data"), never 0%.
 *  - Always carry the sample size (attempts). < smallSampleThreshold (20) is flagged.
 *  - FG% = three + mid + finishing (NO free throws). FT% separate.
 *  - "All shots" is a VOLUME count only (no percentage).
 *  - Practice and game rows are never mixed: every function takes a context filter.
 *  - Soft-deleted rows are ignored.
 *  - Rounding happens only when formatting for display.
 */
import { addDays, monthRange, weekStartOf, type LocalDate } from './dates';
import type { ShotCategory, ShotContext, ShotEntry } from './types';

export const DEFAULT_SMALL_SAMPLE = 20;
export const DEFAULT_TREND_MIN = 50;

export interface Agg {
  makes: number;
  attempts: number;
  /** makes/attempts as a fraction 0..1, or null when attempts === 0 */
  pct: number | null;
  /** number of rows that contributed (including 0/0 rows) */
  rows: number;
}

export type ShotLike = Pick<ShotEntry, 'makes' | 'attempts'> &
  Partial<Pick<ShotEntry, 'deletedAt' | 'context' | 'category' | 'date' | 'locationId' | 'shotTypeId' | 'contested' | 'drillEntryId' | 'workoutId'>>;

export function pct(makes: number, attempts: number): number | null {
  return attempts > 0 ? makes / attempts : null;
}

const alive = (r: ShotLike) => !r.deletedAt;

export function aggregate(rows: readonly ShotLike[]): Agg {
  let makes = 0;
  let attempts = 0;
  let n = 0;
  for (const r of rows) {
    if (!alive(r)) continue;
    makes += r.makes;
    attempts += r.attempts;
    n++;
  }
  return { makes, attempts, pct: pct(makes, attempts), rows: n };
}

export function isSmallSample(a: Pick<Agg, 'attempts'>, threshold = DEFAULT_SMALL_SAMPLE): boolean {
  return a.attempts > 0 && a.attempts < threshold;
}

export const FG_CATEGORIES: readonly ShotCategory[] = ['three', 'mid', 'finishing'];

export interface Filter {
  context: ShotContext; // required on purpose: practice and game never mix by accident
  from?: LocalDate; // inclusive
  to?: LocalDate; // inclusive
  categories?: readonly ShotCategory[];
  locationId?: string;
  shotTypeId?: string;
  contested?: boolean;
}

export function filterRows<T extends ShotLike>(rows: readonly T[], f: Filter): T[] {
  return rows.filter(
    (r) =>
      alive(r) &&
      r.context === f.context &&
      (f.from === undefined || (r.date !== undefined && r.date >= f.from)) &&
      (f.to === undefined || (r.date !== undefined && r.date <= f.to)) &&
      (f.categories === undefined || (r.category !== undefined && f.categories.includes(r.category))) &&
      (f.locationId === undefined || r.locationId === f.locationId) &&
      (f.shotTypeId === undefined || r.shotTypeId === f.shotTypeId) &&
      (f.contested === undefined || r.contested === f.contested),
  );
}

export function groupBy<T extends ShotLike>(rows: readonly T[], key: (r: T) => string | null | undefined): Map<string, Agg> {
  const buckets = new Map<string, T[]>();
  for (const r of rows) {
    if (!alive(r)) continue;
    const k = key(r) ?? '(none)';
    const b = buckets.get(k);
    if (b) b.push(r);
    else buckets.set(k, [r]);
  }
  const out = new Map<string, Agg>();
  for (const [k, b] of buckets) out.set(k, aggregate(b));
  return out;
}

export interface Summary {
  fg: Agg; // three + mid + finishing
  three: Agg;
  mid: Agg;
  finishing: Agg;
  ft: Agg;
  finishingContested: Agg;
  finishingOpen: Agg;
  /** Volume only: total attempts incl. FT. Intentionally no percentage. */
  allShotsVolume: { makes: number; attempts: number };
}

export function summarize(rows: readonly ShotLike[], context: ShotContext, from?: LocalDate, to?: LocalDate): Summary {
  const base = filterRows(rows, { context, from, to });
  const cat = (c: ShotCategory) => aggregate(base.filter((r) => r.category === c));
  const fin = base.filter((r) => r.category === 'finishing');
  const all = aggregate(base);
  return {
    fg: aggregate(base.filter((r) => r.category !== undefined && FG_CATEGORIES.includes(r.category))),
    three: cat('three'),
    mid: cat('mid'),
    finishing: cat('finishing'),
    ft: cat('ft'),
    finishingContested: aggregate(fin.filter((r) => r.contested === true)),
    finishingOpen: aggregate(fin.filter((r) => r.contested === false)),
    allShotsVolume: { makes: all.makes, attempts: all.attempts },
  };
}

export type Period = 'day' | 'week' | 'month';

export function periodRange(period: Period, d: LocalDate): [LocalDate, LocalDate] {
  if (period === 'day') return [d, d];
  if (period === 'week') {
    const s = weekStartOf(d);
    return [s, addDays(s, 6)];
  }
  return monthRange(d);
}

export function previousPeriodAnchor(period: Period, d: LocalDate): LocalDate {
  if (period === 'day') return addDays(d, -1);
  if (period === 'week') return addDays(weekStartOf(d), -7);
  return addDays(monthRange(d)[0], -1);
}

export type Trend = { kind: 'up' | 'down' | 'flat'; deltaPts: number } | { kind: 'insufficient' };

/** Trend arrow only if BOTH periods have >= minAttempts (APEX: 50). deltaPts in percentage points. */
export function compareTrend(current: Agg, previous: Agg, minAttempts = DEFAULT_TREND_MIN, flatBandPts = 1): Trend {
  if (current.pct === null || previous.pct === null) return { kind: 'insufficient' };
  if (current.attempts < minAttempts || previous.attempts < minAttempts) return { kind: 'insufficient' };
  const deltaPts = (current.pct - previous.pct) * 100;
  if (Math.abs(deltaPts) < flatBandPts) return { kind: 'flat', deltaPts };
  return { kind: deltaPts > 0 ? 'up' : 'down', deltaPts };
}

/** Display: "41.5%" or "—" for no data. Rounds only here. */
export function formatPct(p: number | null, decimals = 1): string {
  if (p === null || !Number.isFinite(p)) return '—';
  return `${(p * 100).toFixed(decimals)}%`;
}

export function formatAgg(a: Agg, decimals = 1): string {
  return a.pct === null ? '— No data' : `${formatPct(a.pct, decimals)} (${a.makes}/${a.attempts})`;
}

/** Game shooting (Phase 2) — APEX formulas. Return null when denominators are 0. */
export function efgPct(fgm: number, tpm: number, fga: number): number | null {
  return fga > 0 ? (fgm + 0.5 * tpm) / fga : null;
}
export function tsPct(pts: number, fga: number, fta: number): number | null {
  const d = 2 * (fga + 0.44 * fta);
  return d > 0 ? pts / d : null;
}

/** Matches form-shooting drills/workouts (e.g. "Form Shooting", "1-hand form shooting", "Form shots"). */
const FORM_SHOOTING_RE = /\bform\s*shoot|\bform\s*shot/i;

export function isFormShootingName(name: string | null | undefined): boolean {
  return !!name && FORM_SHOOTING_RE.test(name);
}

/** Collect IDs of drill entries and workouts whose names indicate form shooting. */
export function collectFormShootingIds(
  drillEntries: readonly { id: string; name: string }[],
  workouts: readonly { id: string; title: string }[],
): { drillEntryIds: Set<string>; workoutIds: Set<string> } {
  const drillEntryIds = new Set<string>();
  const workoutIds = new Set<string>();
  for (const d of drillEntries) if (isFormShootingName(d.name)) drillEntryIds.add(d.id);
  for (const w of workouts) if (isFormShootingName(w.title)) workoutIds.add(w.id);
  return { drillEntryIds, workoutIds };
}

/**
 * Filter rows for the "By shot type" percentage breakdown:
 * excludes free throws (category === 'ft' or shotTypeId === 'sys-type-free-throw')
 * and form shooting (linked drill entry or workout named Form Shooting).
 * Overall totals and other breakdowns are NOT affected.
 */
export function filterForShotTypeStats<T extends ShotLike & { workoutId?: string | null; drillEntryId?: string | null; shotTypeId?: string | null }>(
  rows: readonly T[],
  formDrillEntryIds: ReadonlySet<string>,
  formWorkoutIds: ReadonlySet<string>,
): T[] {
  return rows.filter((r) => {
    if (!alive(r)) return false;
    if (r.category === 'ft' || r.shotTypeId === 'sys-type-free-throw') return false;
    if (r.drillEntryId && formDrillEntryIds.has(r.drillEntryId)) return false;
    if (r.workoutId && formWorkoutIds.has(r.workoutId)) return false;
    return true;
  });
}
