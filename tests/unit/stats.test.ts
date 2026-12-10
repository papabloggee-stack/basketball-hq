import { describe, expect, it } from 'vitest';
import {
  aggregate, compareTrend, efgPct, filterRows, formatAgg, formatPct, groupBy, isSmallSample, pct, periodRange, summarize, tsPct, type ShotLike,
} from '../../src/domain/stats';
import type { ShotCategory } from '../../src/domain/types';

const row = (date: string, category: ShotCategory, makes: number, attempts: number, extra: Partial<ShotLike> = {}): ShotLike => ({
  date, category, makes, attempts, context: 'practice', deletedAt: null, locationId: null, ...extra,
});

describe('Example A — combined % is sum(makes)/sum(attempts), not the average of %', () => {
  const rows = [row('2026-12-07', 'three', 8, 10), row('2026-12-07', 'three', 1, 5), row('2026-12-07', 'three', 15, 25)];
  it('gives 60.0% (24/40), not 53.3%', () => {
    const a = aggregate(rows);
    expect(a).toEqual({ makes: 24, attempts: 40, pct: 0.6, rows: 3 });
    expect(formatAgg(a)).toBe('60.0% (24/40)');
    const avgOfPct = (0.8 + 0.2 + 0.6) / 3;
    expect(formatPct(avgOfPct)).toBe('53.3%');
    expect(a.pct).not.toBeCloseTo(avgOfPct, 3);
  });
});

describe('Example B — missing data vs zero', () => {
  it('no rows => null / "No data"', () => {
    const a = aggregate([]);
    expect(a.pct).toBeNull();
    expect(formatAgg(a)).toBe('— No data');
    expect(formatPct(a.pct)).toBe('—');
  });
  it('0/0 row => null, never 0%', () => {
    expect(aggregate([row('2026-12-07', 'three', 0, 0)]).pct).toBeNull();
    expect(pct(0, 0)).toBeNull();
  });
  it('0/12 => a real 0.0%, flagged small sample', () => {
    const a = aggregate([row('2026-12-07', 'three', 0, 12)]);
    expect(a.pct).toBe(0);
    expect(formatAgg(a)).toBe('0.0% (0/12)');
    expect(isSmallSample(a)).toBe(true);
  });
  it('never produces NaN or Infinity text', () => {
    for (const p of [null, NaN, Infinity]) expect(formatPct(p as number | null)).toBe('—');
  });
});

describe('Example C — one week at every level (APEX: FG% excludes FT)', () => {
  const rows = [
    row('2026-12-07', 'three', 12, 30), // Mon
    row('2026-12-07', 'ft', 8, 10),
    row('2026-12-09', 'three', 9, 25), // Wed
    row('2026-12-09', 'mid', 6, 10),
  ];
  it('daily', () => {
    expect(formatAgg(aggregate(filterRows(rows, { context: 'practice', from: '2026-12-07', to: '2026-12-07' })))).toBe('50.0% (20/40)');
    expect(formatAgg(aggregate(filterRows(rows, { context: 'practice', from: '2026-12-09', to: '2026-12-09' })))).toBe('42.9% (15/35)');
    expect(aggregate(filterRows(rows, { context: 'practice', from: '2026-12-11', to: '2026-12-11' })).pct).toBeNull(); // Friday: no data
  });
  it('weekly summary', () => {
    const [from, to] = periodRange('week', '2026-12-10');
    expect([from, to]).toEqual(['2026-12-07', '2026-12-13']);
    const s = summarize(rows, 'practice', from, to);
    expect(formatAgg(s.three)).toBe('38.2% (21/55)');
    expect(formatAgg(s.ft)).toBe('80.0% (8/10)');
    expect(formatAgg(s.mid)).toBe('60.0% (6/10)');
    expect(formatAgg(s.fg)).toBe('41.5% (27/65)');
    expect(s.finishing.pct).toBeNull();
    expect(s.allShotsVolume).toEqual({ makes: 35, attempts: 75 }); // volume only (35/75 would be 46.7%, never shown as a %)
    expect(isSmallSample(s.ft)).toBe(true);
    expect(isSmallSample(s.three)).toBe(false);
  });
  it('week % differs from the average of daily %', () => {
    const all = aggregate(rows);
    expect(formatPct(all.pct)).toBe('46.7%');
    expect(formatPct((0.5 + 15 / 35) / 2)).toBe('46.4%');
  });
});

describe('separation and filters', () => {
  it('practice and game never mix', () => {
    const rows = [row('2026-12-07', 'three', 5, 10), row('2026-12-07', 'three', 0, 10, { context: 'game' })];
    expect(summarize(rows, 'practice').three.attempts).toBe(10);
    expect(summarize(rows, 'game').three.makes).toBe(0);
  });
  it('soft-deleted rows are ignored', () => {
    const rows = [row('2026-12-07', 'three', 5, 10), row('2026-12-07', 'three', 10, 10, { deletedAt: '2026-12-08T00:00:00Z' })];
    expect(aggregate(rows)).toMatchObject({ makes: 5, attempts: 10 });
  });
  it('contested vs open finishing', () => {
    const rows = [
      row('2026-12-07', 'finishing', 3, 10, { contested: true }),
      row('2026-12-07', 'finishing', 8, 10, { contested: false }),
      row('2026-12-07', 'finishing', 1, 1),
    ];
    const s = summarize(rows, 'practice');
    expect(formatAgg(s.finishingContested)).toBe('30.0% (3/10)');
    expect(formatAgg(s.finishingOpen)).toBe('80.0% (8/10)');
    expect(formatAgg(s.finishing)).toBe('57.1% (12/21)');
  });
  it('month boundaries (week spanning Dec/Jan splits by date)', () => {
    expect(periodRange('month', '2026-12-31')).toEqual(['2026-12-01', '2026-12-31']);
    expect(periodRange('week', '2027-01-01')).toEqual(['2026-12-28', '2027-01-03']);
    const rows = [row('2026-12-30', 'mid', 1, 2), row('2027-01-02', 'mid', 2, 2)];
    expect(aggregate(filterRows(rows, { context: 'practice', from: '2026-12-01', to: '2026-12-31' })).attempts).toBe(2);
    expect(aggregate(filterRows(rows, { context: 'practice', from: '2026-12-28', to: '2027-01-03' })).attempts).toBe(4);
  });
});

describe('trend arrows need >= 50 attempts in BOTH periods (APEX)', () => {
  it('insufficient when either side < 50', () => {
    expect(compareTrend({ makes: 30, attempts: 60, pct: 0.5, rows: 1 }, { makes: 10, attempts: 49, pct: 10 / 49, rows: 1 })).toEqual({ kind: 'insufficient' });
    expect(compareTrend({ makes: 0, attempts: 0, pct: null, rows: 0 }, { makes: 25, attempts: 50, pct: 0.5, rows: 1 })).toEqual({ kind: 'insufficient' });
  });
  it('up/down/flat when both >= 50', () => {
    expect(compareTrend({ makes: 30, attempts: 60, pct: 0.5, rows: 1 }, { makes: 20, attempts: 50, pct: 0.4, rows: 1 })).toMatchObject({ kind: 'up' });
    expect(compareTrend({ makes: 20, attempts: 50, pct: 0.4, rows: 1 }, { makes: 30, attempts: 60, pct: 0.5, rows: 1 })).toMatchObject({ kind: 'down' });
    expect(compareTrend({ makes: 25, attempts: 50, pct: 0.5, rows: 1 }, { makes: 25, attempts: 50, pct: 0.5, rows: 1 })).toMatchObject({ kind: 'flat' });
  });
});

describe('game formulas (Phase 2, APEX)', () => {
  it('eFG% and TS%', () => {
    expect(efgPct(5, 2, 10)).toBeCloseTo(0.6);
    expect(tsPct(14, 10, 4)).toBeCloseTo(14 / (2 * (10 + 1.76)));
    expect(efgPct(0, 0, 0)).toBeNull();
    expect(tsPct(0, 0, 0)).toBeNull();
  });
});

describe('property: parts always sum to the whole (seeded random)', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  it('holds for 200 random datasets', () => {
    const cats: ShotCategory[] = ['three', 'mid', 'ft', 'finishing'];
    for (let k = 0; k < 200; k++) {
      const rows: ShotLike[] = [];
      const n = Math.floor(rnd() * 40);
      for (let i = 0; i < n; i++) {
        const a = Math.floor(rnd() * 30);
        rows.push(row(`2026-12-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`, cats[Math.floor(rnd() * 4)]!, Math.floor(rnd() * (a + 1)), a, { locationId: `L${Math.floor(rnd() * 5)}` }));
      }
      const whole = aggregate(rows);
      for (const key of [(r: ShotLike) => r.category, (r: ShotLike) => r.locationId, (r: ShotLike) => r.date]) {
        let m = 0, at = 0;
        for (const g of groupBy(rows, key).values()) { m += g.makes; at += g.attempts; }
        expect([m, at]).toEqual([whole.makes, whole.attempts]);
      }
      const s = summarize(rows, 'practice');
      expect(s.fg.attempts + s.ft.attempts).toBe(whole.attempts);
      expect(s.three.makes + s.mid.makes + s.finishing.makes).toBe(s.fg.makes);
      if (whole.pct !== null) { expect(whole.pct).toBeGreaterThanOrEqual(0); expect(whole.pct).toBeLessThanOrEqual(1); }
    }
  });
});
