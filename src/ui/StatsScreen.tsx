import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useContext, useState } from 'react';
import { collectFormShootingIds, compareTrend, filterForShotTypeStats, filterRows, formatAgg, groupBy, isSmallSample, periodRange, previousPeriodAnchor, summarize, type Period } from '../domain/stats';
import type { ShotEntry, ShotLocation, ShotType } from '../domain/types';
import { getSettings } from '../db/repo/settings';
import { DEFAULT_SETTINGS } from '../domain/types';
import { useDb } from './context';
import { StatsControlsSlot, useCompactPhone } from './App';
import { CalendarDays, Info } from './icons';
import { StatCard } from './StatCard';
import { fmtVolume, summarizeLifts, type LiftSet } from '../domain/lifts';
import { CategoryIcon } from './categoryIcons';
import { workoutTables } from '../db/repo/workouts';
import type { DrillEntry, Workout } from '../domain/workouts';

export function StatsScreen(props: { date: string; setDate: (d: string) => void }) {
  const db = useDb();
  const slot = useContext(StatsControlsSlot);
  const compact = useCompactPhone();
  const [about, setAbout] = useState(false);
  const [period, setPeriod] = useState<Period>('week');
  const [from, to] = periodRange(period, props.date);
  const [pFrom, pTo] = periodRange(period, previousPeriodAnchor(period, props.date));
  const settings = useLiveQuery(() => getSettings(db), [], DEFAULT_SETTINGS);
  const rows = useLiveQuery(() => db.shotEntries.where('date').between(pFrom, to, true, true).toArray(), [pFrom, to], [] as ShotEntry[]);
  // undefined = still loading. The names must be here BEFORE the by-spot tables draw (see Table).
  const locations = useLiveQuery(() => db.shotLocations.toArray(), []) as ShotLocation[] | undefined;
  const types = useLiveQuery(() => db.shotTypes.toArray(), []) as ShotType[] | undefined;
  const lifts = useLiveQuery(() => db.liftSets.where('date').between(from, to, true, true).toArray(), [from, to], [] as LiftSet[]);
  const tb = workoutTables(db);
  const drillEntries = useLiveQuery(() => tb.entries.toArray(), [], [] as DrillEntry[]);
  const workouts = useLiveQuery(() => tb.workouts.toArray(), [], [] as Workout[]);
  const gym = summarizeLifts(lifts, from, to);
  const th = settings.smallSampleThreshold;
  const cur = summarize(rows, 'practice', from, to);
  const prev = summarize(rows, 'practice', pFrom, pTo);
  const tr = (a: keyof typeof cur) => compareTrend(cur[a] as never, prev[a] as never, settings.trendMinAttempts);
  const inPeriod = filterRows(rows, { context: 'practice', from, to });
  const byLoc = [...groupBy(inPeriod, (r) => r.locationId)].sort((a, b) => b[1].attempts - a[1].attempts);
  const formIds = collectFormShootingIds(drillEntries, workouts);
  const typeRows = filterForShotTypeStats(inPeriod, formIds.drillEntryIds, formIds.workoutIds);
  const byType = [...groupBy(typeRows, (r) => r.shotTypeId)].sort((a, b) => b[1].attempts - a[1].attempts);
  const name = (list: { id: string; name: string }[], id: string, what: string) => (id === '(none)' ? 'Not specified' : (list.find((x) => x.id === id)?.name ?? `Unknown ${what}`));

  return (
    <section className="screen" aria-labelledby="stats-h">
      <div className="stats-title-row">
        <h1 id="stats-h">Shooting stats</h1>
        <button type="button" className="icon-btn compact-only" aria-label="About shooting stats" aria-expanded={about} onClick={() => setAbout((a) => !a)} data-testid="stats-about"><Info size={18} aria-hidden="true" /></button>
      </div>
      <p className={`muted ${compact && !about ? 'desk-only' : ''}`}>Practice only (games are kept separate). Percent = total makes ÷ total attempts.</p>
      {(() => {
        const controls = (
          <>
            <div className={`seg ${compact ? 'period-seg' : 'desk-only'}`} role="radiogroup" aria-label="Period">
              {(['day', 'week', 'month'] as const).map((p) => (
                <button key={p} type="button" role="radio" aria-checked={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)} data-testid={`period-${p}`}>
                  {compact ? p[0]!.toUpperCase() : p[0]!.toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
            {compact ? (
              <label className="date-chip" aria-label="Including date"><CalendarDays size={20} aria-hidden="true" /><input type="date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} /></label>
            ) : (
              <label className="field inline">
                <span>Including date</span>
                <input type="date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} />
              </label>
            )}
          </>
        );
        return compact && slot ? createPortal(controls, slot) : controls;
      })()}
      <p className={compact ? 'stats-caption num' : 'muted'} data-testid="period-range">{from === to ? from : `${from} → ${to}`}</p>
      <div className="stat-grid" data-testid="stat-grid">
        <StatCard label="FG% (no FTs)" agg={cur.fg} threshold={th} trend={tr('fg')} testId="stat-fg" />
        <StatCard label="3PT" agg={cur.three} threshold={th} trend={tr('three')} testId="stat-three" />
        <StatCard label="Mid-range" agg={cur.mid} threshold={th} trend={tr('mid')} testId="stat-mid" />
        <StatCard label="Finishing" agg={cur.finishing} threshold={th} trend={tr('finishing')} testId="stat-finishing" />
        <StatCard label="Free throws" agg={cur.ft} threshold={th} trend={tr('ft')} testId="stat-ft" />
        <StatCard label="Finishing — contested" agg={cur.finishingContested} threshold={th} testId="stat-fin-contested" />
        <StatCard label="Finishing — open" agg={cur.finishingOpen} threshold={th} testId="stat-fin-open" />
        <div className="stat-card volume" data-testid="stat-volume">
          <div className="stat-label">All shots (volume)</div>
          <div className="stat-value num">{cur.allShotsVolume.attempts}</div>
          <div className="stat-sub">attempts incl. FTs · {cur.allShotsVolume.makes} made</div>
        </div>
      </div>
      <h2>By spot</h2>
      <Table rows={locations ? byLoc.map(([id, a]) => ({ id, name: name(locations, id, 'spot'), agg: a })) : null} th={th} testId="by-location" />
      <h2>By shot type</h2>
      <p className="muted stats-note">Excludes free throws and form shooting.</p>
      <Table rows={types ? byType.map(([id, a]) => ({ id, name: name(types, id, 'shot type'), agg: a })) : null} th={th} testId="by-type" />
      {gym.sets > 0 && (
        <section className="gym-stats" aria-labelledby="gym-h" data-testid="gym-stats">
          <h2 id="gym-h" className="with-icon"><span className="cat-tile c-gym sm"><CategoryIcon category="gym" size={20} /></span> Gym lifts</h2>
          <p className="muted">Ticked sets only. Kept separate from shooting — lifts never change your shooting %.</p>
          <div className="tiles gym-tiles">
            <div className="tile"><span className="stat-label">Sessions</span><b className="num" data-testid="gym-sessions">{gym.sessions}</b></div>
            <div className="tile"><span className="stat-label">Sets</span><b className="num" data-testid="gym-sets">{gym.sets}</b></div>
            <div className="tile"><span className="stat-label">Volume</span><b className="num vol" data-testid="gym-volume">{fmtVolume(gym.volumeKg)}</b></div>
          </div>
          <table className="tbl" data-testid="gym-by-exercise">
            <thead><tr><th>Exercise</th><th>Sets</th><th>Top</th></tr></thead>
            <tbody>
              {gym.byExercise.map((e) => (
                <tr key={e.name.toLowerCase()} data-testid="gym-row"><td><b>{e.name}</b><div className="meta">{e.setsText}</div></td><td className="num">{e.sets}</td><td className="num">{e.topKg !== null ? `${e.topKg} kg` : 'BW'}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </section>
  );
}

/**
 * Rows are keyed by the spot/type ID, never by the displayed name. (Keying by name caused the 11 Dec bug: while the names were
 * still loading every row was called "Unknown", React got duplicate keys and left stale "Unknown" copies of rows on screen.)
 * `rows === null` means the names are still loading: draw nothing rather than a row we would have to rename a moment later.
 */
function Table(props: { rows: { id: string; name: string; agg: ReturnType<typeof summarize>['fg'] }[] | null; th: number; testId: string }) {
  if (!props.rows) return <p className="muted" data-testid={`${props.testId}-loading`}>Loading…</p>;
  if (!props.rows.length) return <p className="empty" data-testid={`${props.testId}-empty`}>No data for this period.</p>;
  return (
    <table className="tbl" data-testid={props.testId}>
      <thead><tr><th>Name</th><th>Result</th></tr></thead>
      <tbody>
        {props.rows.map((r) => (
          <tr key={r.id} data-testid={`by-row-${r.id}`}><td>{r.name}</td><td className="num">{formatAgg(r.agg)}{isSmallSample(r.agg, props.th) && <span className="tag">small</span>}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
