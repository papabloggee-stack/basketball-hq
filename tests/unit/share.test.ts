import { describe, expect, it } from 'vitest';
import { summarize } from '../../src/domain/stats';
import type { ShotCategory, ShotContext, ShotEntry, ShotLocation, ShotType } from '../../src/domain/types';
import type { Activity, DrillEntry, Workout } from '../../src/domain/workouts';
import { buildApexSummary, presetRange, previousRange, rangeDays, summaryShots, validateRange, type SummaryData } from '../../src/share/summary';

const base = { createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', deletedAt: null };
let n = 0;
const shot = (date: string, category: ShotCategory, makes: number, attempts: number, extra: Partial<ShotEntry> = {}): ShotEntry => ({
  ...base, id: `s${n++}`, context: 'practice' as ShotContext, workoutId: null, drillEntryId: null, gameId: null,
  date, category, shotTypeId: null, locationId: null, makes, attempts, contested: null, ...extra,
});
const loc = (id: string, name: string): ShotLocation => ({ ...base, id, name, sortOrder: 0, isSeed: true });
const typ = (id: string, name: string): ShotType => ({ ...base, id, name, sortOrder: 0, isSeed: true });

const locations = [loc('lw', 'Left wing 3'), loc('rc', 'Right corner 3'), loc('el', 'Left elbow'), loc('pl', 'Paint left side'), loc('ft', 'Free throw')];
const shotTypes = [typ('cs', 'Catch-and-shoot'), typ('pu', 'Off the dribble (pull-up)'), typ('lr', 'Right-hand layup')];

const workout = (id: string, date: string, title: string, status: Workout['status'], notes = ''): Workout => ({
  ...base, id, date, title, activityId: null, status, completedAt: null, notes, templateId: null, templateName: null, templateVersion: null,
});
const entry = (id: string, workoutId: string, name: string, sortOrder: number, extra: Partial<DrillEntry> = {}): DrillEntry => ({
  ...base, id, workoutId, parentId: null, sortOrder, name, drillId: null, completed: false, completedAt: null, notes: '',
  tracksShooting: true, defaultCategory: null, targetAttempts: 10, ...extra,
});
const activity = (id: string, date: string, title: string, status: Activity['status'], workoutId: string | null, notes = ''): Activity => ({
  ...base, id, weekStart: '2026-12-07', date, typeId: workoutId ? 'sys-act-workout' : 'sys-act-strength', title,
  plannedStartMin: null, plannedDurationMin: null, status, completedAt: null, notes, sortOrder: 0, workoutId, rescheduledFromDate: null,
});

/** Known fixture, period = last 7 days ending Fri 11 Dec 2026 → 5–11 Dec; previous = 28 Nov – 4 Dec. */
function fixture(): SummaryData {
  return {
    locations, shotTypes,
    activityTypes: [{ ...base, id: 'sys-act-strength', name: 'Strength', sortOrder: 0, isSeed: true }],
    shots: [
      // practice, current period
      shot('2026-12-06', 'three', 8, 20, { locationId: 'lw', shotTypeId: 'cs', contested: false, workoutId: 'w1', drillEntryId: 'd2' }),
      shot('2026-12-06', 'three', 4, 10, { locationId: 'lw', shotTypeId: 'cs', contested: true, workoutId: 'w1', drillEntryId: 'd2' }),
      shot('2026-12-08', 'three', 5, 12, { locationId: 'rc', shotTypeId: 'pu', contested: false }),
      shot('2026-12-08', 'mid', 6, 10, { locationId: 'el' }),
      shot('2026-12-09', 'finishing', 14, 20, { locationId: 'pl', shotTypeId: 'lr', contested: true }),
      shot('2026-12-09', 'ft', 17, 20, { locationId: 'ft' }),
      shot('2026-12-09', 'three', 9, 9, { locationId: 'lw', deletedAt: '2026-12-09T12:00:00.000Z' }), // deleted: ignored
      shot('2026-12-12', 'three', 5, 5, { locationId: 'rc' }), // after the period: ignored
      // game, current period
      shot('2026-12-07', 'three', 2, 6, { context: 'game', locationId: 'rc' }),
      shot('2026-12-07', 'mid', 3, 5, { context: 'game', locationId: 'el' }),
      shot('2026-12-07', 'ft', 4, 5, { context: 'game', locationId: 'ft' }),
      // practice, previous period: 30/60 FG = 50.0%
      shot('2026-12-01', 'three', 20, 40, { locationId: 'lw' }),
      shot('2026-12-02', 'finishing', 10, 20, { locationId: 'pl' }),
    ],
    workouts: [
      workout('w1', '2026-12-06', 'Shooting day', 'completed', 'Felt good from the wing'),
      workout('w2', '2026-12-09', 'Handles + FT', 'in_progress'),
    ],
    drillEntries: [
      entry('d1', 'w1', 'Form shooting', 0, { completed: true, tracksShooting: false }),
      entry('d2', 'w1', 'Wing threes', 1, { completed: true }),
      entry('d3', 'w1', 'Beat the Pro', 2, { statValues: { score: 14, time: 60, rpe: 7 }, notes: 'Lost focus late' }),
      entry('d4', 'w2', 'Ballhandling', 0, { statValues: { reps: 120 } }),
    ],
    activities: [
      activity('a1', '2026-12-06', 'Shooting day', 'completed', 'w1'),
      activity('a2', '2026-12-08', 'Gym: legs', 'skipped', null, 'Knee sore'),
      activity('a3', '2026-12-09', 'Handles + FT', 'planned', 'w2'),
    ],
  };
}

const RANGE = presetRange('7d', '2026-12-11');
const section = (text: string, title: string) => {
  const i = text.indexOf(title);
  expect(i, `section ${title}`).toBeGreaterThanOrEqual(0);
  const rest = text.slice(i + title.length);
  const end = rest.search(/\n\n/);
  return end === -1 ? rest : rest.slice(0, end);
};

describe('Share with APEX — period ranges', () => {
  it('Today, last 7 and last 30 days are inclusive of today', () => {
    expect(presetRange('today', '2026-12-11')).toEqual({ from: '2026-12-11', to: '2026-12-11' });
    expect(presetRange('7d', '2026-12-11')).toEqual({ from: '2026-12-05', to: '2026-12-11' });
    expect(presetRange('30d', '2026-12-11')).toEqual({ from: '2026-11-12', to: '2026-12-11' });
    expect(rangeDays(RANGE)).toBe(7);
  });
  it('previous period is the equal-length window right before', () => {
    expect(previousRange(RANGE)).toEqual({ from: '2026-11-28', to: '2026-12-04' });
    expect(previousRange({ from: '2026-12-01', to: '2026-12-03' })).toEqual({ from: '2026-11-28', to: '2026-11-30' });
  });
  it('custom range validation', () => {
    expect(validateRange('2026-12-03', '2026-12-01').ok).toBe(false);
    expect(validateRange('', '2026-12-01').ok).toBe(false);
    expect(validateRange('2026-12-01', '2026-12-01')).toEqual({ ok: true, range: { from: '2026-12-01', to: '2026-12-01' } });
  });
});

describe('Share with APEX — summary text with known numbers', () => {
  const text = buildApexSummary(fixture(), RANGE);

  it('prints the period', () => {
    expect(text).toContain('Period: Sat 5 Dec 2026 – Fri 11 Dec 2026 (7 days)');
  });

  it('sessions and workouts completed vs planned', () => {
    const s = section(text, 'SESSIONS & WORKOUTS');
    expect(s).toContain('Scheduled sessions: 1 of 3 completed (1 skipped)');
    expect(s).toContain('Workouts: 1 of 2 completed (1 in progress)');
    expect(s).toContain('- Sun 6 Dec: Shooting day — done');
    expect(s).toContain('- Tue 8 Dec: Gym: legs (Strength) — skipped');
  });

  it('practice totals: FG% excludes free throws; matches the Stats screen engine', () => {
    const p = section(text, 'SHOOTING — PRACTICE');
    // practice FG: 8+4+5+6+14 = 37 made of 20+10+12+10+20 = 72 → 51.4%
    expect(p).toContain('FG% (no FTs): 51.4% (37/72)');
    expect(p).toContain('3PT: 40.5% (17/42)');
    expect(p).toContain('Mid-range: 60.0% (6/10) · small sample');
    expect(p).toContain('Finishing: 70.0% (14/20)');
    expect(p).toContain('FT%: 85.0% (17/20)');
    expect(p).toContain('All shots: 92 attempts incl. FTs (54 made)');
    const st = summarize(fixture().shots, 'practice', RANGE.from, RANGE.to);
    expect(p).toContain(`FG% (no FTs): ${(st.fg.pct! * 100).toFixed(1)}% (${st.fg.makes}/${st.fg.attempts})`);
  });

  it('game shots are kept separate from practice', () => {
    const g = section(text, 'SHOOTING — GAME');
    expect(g).toContain('FG% (no FTs): 45.5% (5/11) · small sample');
    expect(g).toContain('FT%: 80.0% (4/5) · small sample');
    expect(g).not.toContain('37/72');
    expect(section(text, 'SHOOTING — PRACTICE')).not.toContain('5/11');
  });

  it('per-spot and per-zone lines use sum(makes)/sum(attempts) and flag small samples', () => {
    const p = section(text, 'SHOOTING — PRACTICE');
    expect(p).toContain('- Left wing 3: 40.0% (12/30)');
    expect(p).toContain('- Right corner 3: 41.7% (5/12) · small sample');
    expect(p).toContain('- Left elbow: 60.0% (6/10) · small sample');
    expect(p).toContain('- 3PT: 40.5% (17/42)');
    expect(p).toContain('- Free throws: 85.0% (17/20)');
  });

  it('open vs contested split (field goals only) and shot types', () => {
    const p = section(text, 'SHOOTING — PRACTICE');
    expect(p).toContain('- Open: 40.6% (13/32)'); // 8/20 + 5/12
    expect(p).toContain('- Contested: 60.0% (18/30)'); // 4/10 + 14/20
    expect(p).toContain('- Not recorded: 10 attempts'); // mid-range, not recorded
    expect(p).toContain('- Catch-and-shoot: 40.0% (12/30)');
    expect(p).toContain('- Not specified: 60.0% (6/10) · small sample'); // mid 6/10 only (FT excluded from by-shot-type)
  });

  it('drill results include shots, reps, time, score, RPE; notes collected', () => {
    const d = section(text, 'DRILL RESULTS');
    expect(d).toContain('- Sun 6 Dec Shooting day [Shooting] (completed, drills 2/3 done)'); // FSE-5: workout type added
    expect(d).toContain('- ✓ Form shooting');
    expect(d).toContain('- ✓ Wing threes: 12/30 shots, 40.0%');
    expect(d).toContain('- ○ Beat the Pro: time 60 s · score 14 · RPE 7/10');
    expect(d).toContain('- ○ Ballhandling: reps 120');
    const notes = section(text, 'NOTES');
    expect(notes).toContain('Shooting day: Felt good from the wing');
    expect(notes).toContain('Beat the Pro: Lost focus late');
    expect(notes).toContain('Gym: legs: Knee sore');
  });

  it('trend vs previous equal period when both have 50+ FG attempts', () => {
    // previous practice FG 30/60 = 50.0%; current 37/72 = 51.4% → +1.4 pts
    expect(text).toContain('Trend vs previous 7 days (Sat 28 Nov – Fri 4 Dec): FG% up 1.4 pts — 51.4% vs 50.0%');
  });
});

describe('Share with APEX — edge cases', () => {
  it('no data shows "—" and never 0%', () => {
    const empty: SummaryData = { ...fixture(), shots: [], workouts: [], drillEntries: [], activities: [] };
    const t = buildApexSummary(empty, RANGE);
    expect(t).toContain('No practice shots logged.');
    expect(t).toContain('No game shots logged.');
    expect(t).toContain('Nothing scheduled or logged in this period.');
    expect(t).not.toMatch(/0\.0%/);
    const onlyFt: SummaryData = { ...fixture(), shots: [shot('2026-12-10', 'ft', 0, 10)] };
    const t2 = buildApexSummary(onlyFt, RANGE);
    expect(section(t2, 'SHOOTING — PRACTICE')).toContain('FG% (no FTs): —');
    expect(section(t2, 'SHOOTING — PRACTICE')).toContain('FT%: 0.0% (0/10) · small sample'); // real zeros are shown as 0.0%
  });

  it('no trend when either period has fewer than 50 FG attempts', () => {
    const t = buildApexSummary(fixture(), presetRange('today', '2026-12-09'));
    expect(t).toMatch(/Trend vs previous day .*: not shown \(needs 50\+ FG attempts in both periods/);
    const g = buildApexSummary(fixture(), RANGE);
    expect(section(g, 'SHOOTING — GAME')).toContain('not shown (needs 50+ FG attempts');
  });

  it('single completed workout summary only includes that workout', () => {
    const t = buildApexSummary(fixture(), { from: '2026-12-06', to: '2026-12-06' }, { workoutId: 'w1' });
    expect(t).toContain('Workout: Shooting day · Sun 6 Dec 2026 · completed');
    expect(t).toContain('FG% (no FTs): 40.0% (12/30)');
    expect(t).not.toContain('Trend');
    expect(t).not.toContain('Ballhandling');
    expect(summaryShots(fixture(), RANGE, 'w1')).toHaveLength(2);
  });

  it('respects a custom small-sample threshold', () => {
    const t = buildApexSummary(fixture(), RANGE, { smallSampleThreshold: 5 });
    expect(t).not.toContain('small sample');
  });

  it('CSV scope = shots in the period, deleted excluded', () => {
    const rows = summaryShots(fixture(), RANGE);
    expect(rows.every((r) => r.date >= RANGE.from && r.date <= RANGE.to && !r.deletedAt)).toBe(true);
    expect(rows).toHaveLength(9);
  });
});
