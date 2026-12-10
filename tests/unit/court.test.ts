import { describe, expect, it } from 'vitest';
import { fitRadius, performanceBand, spotState, spotStats, validateSetSize } from '../../src/domain/court';
import { LOCATION_SEEDS } from '../../src/db/seeds';
import type { ShotLocation } from '../../src/domain/types';

const locs: ShotLocation[] = LOCATION_SEEDS.map((l, i) => ({
  id: l.id, name: l.name, sortOrder: i, isSeed: true, courtX: l.x, courtY: l.y, defaultCategory: l.category, createdAt: '', updatedAt: '', deletedAt: null,
}));

describe('court', () => {
  it('bands are per category; null for no data', () => {
    // workout thresholds (tokens.json): three 35/50, mid 40/55, finishing 65/80, ft 60/75
    expect(performanceBand('three', 0.5)).toBe('high');
    expect(performanceBand('three', 0.4999)).toBe('mid');
    expect(performanceBand('three', 0.35)).toBe('mid');
    expect(performanceBand('three', 0.3499)).toBe('low');
    expect(performanceBand('ft', 0.5)).toBe('low');
    expect(performanceBand('finishing', 0.8)).toBe('high');
    expect(performanceBand('three', 0.34, 'game')).toBe('high'); // game set: 25/33
    expect(performanceBand('three', null)).toBeNull();
  });
  it('spot state: none / small (<20) / band', () => {
    expect(spotState('three', { makes: 0, attempts: 0, pct: null })).toBe('none');
    expect(spotState('three', { makes: 9, attempts: 10, pct: 0.9 })).toBe('small');
    expect(spotState('three', { makes: 0, attempts: 19, pct: 0 })).toBe('small');
    expect(spotState('three', { makes: 10, attempts: 20, pct: 0.5 })).toBe('high');
    expect(spotState('three', { makes: 0, attempts: 20, pct: 0 })).toBe('low');
  });
  it('set size validation and radius fitting', () => {
    expect(validateSetSize('15')).toEqual({ ok: true, value: 15 });
    expect(validateSetSize('0')).toMatchObject({ ok: false });
    expect(validateSetSize('2.5')).toMatchObject({ ok: false });
    expect(validateSetSize('-3')).toMatchObject({ ok: false });
    expect(validateSetSize('201')).toMatchObject({ ok: false });
    expect(fitRadius([{ x: 0, y: 0 }, { x: 10, y: 0 }], 8, 3)).toBe(4);
    expect(fitRadius([{ x: 0, y: 0 }], 8, 3)).toBe(8);
  });
  it('spot stats sum per location and keep empty spots as no data', () => {
    const rows = [
      { locationId: 'sys-loc-3-right-corner', makes: 4, attempts: 10, deletedAt: null },
      { locationId: 'sys-loc-3-right-corner', makes: 3, attempts: 5, deletedAt: null },
      { locationId: 'sys-loc-3-right-corner', makes: 5, attempts: 5, deletedAt: '2026-12-10T00:00:00Z' },
    ];
    const s = spotStats(rows, locs, 'three');
    expect(s).toHaveLength(14);
    const rc = s.find((x) => x.location.id === 'sys-loc-3-right-corner')!;
    expect(rc.agg).toMatchObject({ makes: 7, attempts: 15 });
    expect(rc.rowCount).toBe(2);
    expect(s.find((x) => x.location.id === 'sys-loc-3-left-corner')!.agg.pct).toBeNull();
  });
  it('default spots shown together (all field goals) do not overlap at radius 6', () => {
    const fg = LOCATION_SEEDS.filter((l) => l.category !== 'ft');
    for (let i = 0; i < fg.length; i++)
      for (let j = i + 1; j < fg.length; j++) {
        const a = fg[i]!, b = fg[j]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y), `${a.name} vs ${b.name}`).toBeGreaterThanOrEqual(12);
      }
  });
});
