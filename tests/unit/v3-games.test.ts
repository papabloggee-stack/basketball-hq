import { describe, expect, it } from 'vitest';
import { aggregateGames, astToRatio, efgPct, splitRecentGames, statPer20, tsPct } from '../../src/domain/games';
import { openAppDb } from '../../src/db/db';
import { APP_SCHEMA } from '../../src/db/schema';
import { saveFocusGoals, saveGameCheckin, saveGameLog, savePhysicalTest, saveScoutingProfile, getScoutingProfile, listFocusGoals } from '../../src/db/repo/v3';
import { parseRoute } from '../../src/ui/App';
import { createSaveTracker } from '../../src/db/saveTracker';
import { uniqueName } from './helpers';

describe('v3 APEX per-20 formulas & game aggregation', () => {
  it('computes per-20, AST:TO, eFG%, and TS% accurately', () => {
    expect(statPer20(4, 13)).toBeCloseTo(6.1538, 3);
    expect(statPer20(2, 20)).toBe(2);
    expect(statPer20(2, 0)).toBeNull();

    expect(astToRatio(4, 2).display).toBe('2.00:1');
    expect(astToRatio(2, 3).display).toBe('0.67:1');
    expect(astToRatio(5, 0).display).toBe('∞');
    expect(astToRatio(0, 0).display).toBe('—');

    expect(efgPct(5, 2, 10)).toBeCloseTo(60, 4);
    expect(tsPct(14, 10, 5)).toBeCloseTo((14 / (2 * (10 + 2.2))) * 100, 4);
  });

  it('splits last 5 vs prev 5 games and aggregates turnover tags', async () => {
    const name = uniqueName('v3-games');
    const db = await openAppDb({ name, versions: APP_SCHEMA, safetyName: `${name}-s` });
    const t = createSaveTracker();
    for (let i = 1; i <= 6; i++) {
      await saveGameLog(db, {
        date: `2026-12-0${i}`,
        opponent: `Team ${i}`,
        minutes: 20,
        pts: 10 + i,
        fgm: 4,
        fga: 10,
        tpm: 1,
        tpa: 4,
        ftm: 3,
        fta: 4,
        oreb: 1,
        dreb: 3,
        ast: 4,
        tov: i === 1 ? 5 : 2,
        stl: 2,
        pf: 2,
        turnoverTags: { 'bad-pass': 1, 'lost-handle': 1 },
      }, t);
    }
    const all = await db.table('gameLogs').toArray();
    const { lastN, prevN, lastAgg, prevAgg } = splitRecentGames(all, 5);
    expect(lastN).toHaveLength(5);
    expect(prevN).toHaveLength(1);
    expect(lastAgg.tovPer20).toBe(2);
    expect(prevAgg.tovPer20).toBe(5);
    expect(lastAgg.turnoverTags['bad-pass']).toBe(5);
    expect(lastAgg.taggedTurnoversTotal).toBe(10);
    expect(aggregateGames(all).games).toBe(6);
    db.close();
  });

  it('saves and loads focus goals, check-ins, physical tests, and scouting profile', async () => {
    const name = uniqueName('v3-repos');
    const db = await openAppDb({ name, versions: APP_SCHEMA, safetyName: `${name}-s` });
    const t = createSaveTracker();
    await saveFocusGoals(db, ['TOV <= 2', 'Two-foot finishes'], t);
    const goals = await listFocusGoals(db);
    expect(goals.map((g) => g.text)).toEqual(['TOV <= 2', 'Two-foot finishes']);

    const chk = await saveGameCheckin(db, { date: '2026-12-30', kind: 'pre', goals: [{ id: 'g1', text: 'TOV <= 2', score: 'hit' }] }, t);
    expect(chk.kind).toBe('pre');

    const pt = await savePhysicalTest(db, { date: '2026-12-30', weightKg: 71.4, verticalCm: 66.5, heightCm: 184 }, t);
    expect(pt.weightKg).toBe(71.4);

    await saveScoutingProfile(db, {
      fullName: 'Raman Kataria', age: 15, position: 'Guard', club: 'Moscow', city: 'Moscow', languages: 'EN / RU', fullGameUrls: [],
    }, t);
    const sp = await getScoutingProfile(db);
    expect(sp?.fullName).toBe('Raman Kataria');
    db.close();
  });
});

describe('v3 route parser & legacy route aliases', () => {
  it('maps 4 tabs and preserves all legacy hash routes', () => {
    expect(parseRoute('')).toEqual({ tab: 'home', parts: ['home'] });
    expect(parseRoute('#/schedule')).toEqual({ tab: 'train', parts: ['train', 'schedule'] });
    expect(parseRoute('#/schedule/2026-12-30')).toEqual({ tab: 'train', parts: ['train', 'schedule', '2026-12-30'] });
    expect(parseRoute('#/more')).toEqual({ tab: 'me', parts: ['me'] });
    expect(parseRoute('#/more/data')).toEqual({ tab: 'me', parts: ['me', 'data'] });
    expect(parseRoute('#/data')).toEqual({ tab: 'me', parts: ['me', 'data'] });
    expect(parseRoute('#/more/settings')).toEqual({ tab: 'me', parts: ['me', 'settings'] });
    expect(parseRoute('#/court')).toEqual({ tab: 'stats', parts: ['stats', 'shooting'] });
    expect(parseRoute('#/stats/summary')).toEqual({ tab: 'stats', parts: ['stats', 'summary'] });
    expect(parseRoute('#/recovery')).toEqual({ tab: 'me', parts: ['me', 'recovery'] });
    expect(parseRoute('#/fuel')).toEqual({ tab: 'me', parts: ['me', 'fuel'] });
    expect(parseRoute('#/stats')).toEqual({ tab: 'stats', parts: ['stats'] });
  });
});
