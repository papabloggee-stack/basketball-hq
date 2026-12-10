/**
 * Court / performance-band helpers (pure).
 * Bands use design/tokens.json → perfThresholdsDefault (APEX benchmarks, editable):
 *   pct < low_below => low; low_below <= pct < high_from => mid; pct >= high_from => high
 * Bands are only shown when attempts >= smallSampleThreshold (20).
 *   attempts 1..19  => 'small'  (neutral grey hatch, % still shown)
 *   attempts 0/none => 'none'   (dashed empty ring, "—")
 */
import { aggregate, DEFAULT_SMALL_SAMPLE, type Agg, type ShotLike } from './stats';
import { DEFAULT_PERF_THRESHOLDS, MAX_SET_SIZE, MIN_SET_SIZE, type PerfThresholds, type ShotCategory, type ShotContext, type ShotLocation } from './types';

export type Band = 'low' | 'mid' | 'high';
export type SpotState = Band | 'small' | 'none';

/** Colour band from the unrounded ratio (ignores sample size). */
export function performanceBand(category: ShotCategory, pct: number | null, context: ShotContext = 'practice', thresholds: PerfThresholds = DEFAULT_PERF_THRESHOLDS): Band | null {
  if (pct === null) return null;
  const t = thresholds[context === 'game' ? 'game' : 'workout'][category];
  const p = pct * 100;
  return p < t.low_below ? 'low' : p < t.high_from ? 'mid' : 'high';
}

/** What a spot/percentage should look like, including small-sample and no-data states. */
export function spotState(category: ShotCategory, agg: Pick<Agg, 'makes' | 'attempts' | 'pct'>, opts: { context?: ShotContext; thresholds?: PerfThresholds; smallSample?: number } = {}): SpotState {
  if (agg.attempts <= 0 || agg.pct === null) return 'none';
  if (agg.attempts < (opts.smallSample ?? DEFAULT_SMALL_SAMPLE)) return 'small';
  return performanceBand(category, agg.pct, opts.context, opts.thresholds)!;
}

export interface SpotStat {
  location: ShotLocation;
  category: ShotCategory;
  agg: Agg;
  rowCount: number;
}

/** One aggregate per location (sum makes / sum attempts). Includes spots with no data. */
export function spotStats(rows: readonly ShotLike[], locations: readonly ShotLocation[], fallbackCategory: ShotCategory): SpotStat[] {
  return locations.map((location) => {
    const mine = rows.filter((r) => !r.deletedAt && r.locationId === location.id);
    return { location, category: location.defaultCategory ?? fallbackCategory, agg: aggregate(mine), rowCount: mine.length };
  });
}

export function onCourt(l: ShotLocation): boolean {
  return typeof l.courtX === 'number' && typeof l.courtY === 'number';
}

/** Largest circle radius (court units) that keeps the given spots from overlapping. */
export function fitRadius(points: { x: number; y: number }[], max: number, min: number, gap = 1): number {
  let best = max;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) {
      const d = Math.hypot(points[i]!.x - points[j]!.x, points[i]!.y - points[j]!.y);
      best = Math.min(best, d / 2 - gap);
    }
  return Math.max(min, best);
}

export function validateSetSize(raw: string | number): { ok: true; value: number } | { ok: false; error: string } {
  const s = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!/^\d+$/.test(s)) return { ok: false, error: 'Set size must be a whole number.' };
  const n = Number(s);
  if (n < MIN_SET_SIZE) return { ok: false, error: 'Set size must be at least 1.' };
  if (n > MAX_SET_SIZE) return { ok: false, error: `Set size can't be more than ${MAX_SET_SIZE}.` };
  return { ok: true, value: n };
}
