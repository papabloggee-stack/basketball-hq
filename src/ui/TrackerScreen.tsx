import { useLiveQuery } from 'dexie-react-hooks';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { fitRadius, onCourt, performanceBand, spotState, spotStats, type SpotState, type SpotStat } from '../domain/court';
import { todayLocal } from '../domain/dates';
import { aggregate, formatPct } from '../domain/stats';
import { CATEGORY_LABEL, type ShotCategory, type ShotEntry, type ShotLocation, type ShotType } from '../domain/types';
import { kindOf, type DrillEntry, type Workout } from '../domain/workouts';
import { LiftTracker } from './LiftTracker';
import { validateCounts } from '../domain/validation';
import { friendlyMessage } from '../db/errors';
import { type ShotKey } from '../db/repo/shots';
import { updateSettings } from '../db/repo/settings';
import { pickAfterIndex } from '../domain/resume';
import { setDrillCompleted, setDrillEntrySetSize, workoutTables } from '../db/repo/workouts';
import { createTapQueue } from '../db/tapQueue';
import { useDb } from './context';
import { liveLeaves, routeForEntry } from './homeData';
import { Check, ListChecks, MapPin, Minus, Plus, Share2, Undo2, ChevronRight } from './icons';
import { SetSizePicker, Sheet, Toast } from './kit';
import { typesFor } from './LogScreen';
import { buzz, useSettings } from './settingsHooks';

const CATS: ShotCategory[] = ['three', 'mid', 'finishing', 'ft'];
const PCT_LABEL: Record<ShotCategory, string> = { three: '3PT %', mid: 'MID %', finishing: 'FIN %', ft: 'FT %' };
const PX = 3.5; // court units (2/ft) -> PIXEL viewBox px (7/ft)

/**
 * Shooting tracker (DESIGN-SPEC §9.5): court + summary + editable table + pinned quick-log bar.
 * Quick session: drillEntryId undefined (rows with no workout/drill on the chosen date).
 * Drill mode: rows keyed to that drill entry of a scheduled workout.
 */
type TrackerProps = { drillEntryId?: string; date: string; setDate: (d: string) => void; go?: (route: string, replace?: boolean) => void; onShareWorkout?: (workoutId: string) => void };

/** Route #/track[/<drillEntryId>]: the set logger for a gym lift (FSE-5), else the shooting tracker. */
export function TrackerScreen(props: TrackerProps) {
  const db = useDb();
  const id = props.drillEntryId;
  const res = useLiveQuery(async () => ({ id, e: id ? ((await workoutTables(db).entries.get(id)) as DrillEntry | undefined) : undefined }), [id]);
  if (id && (!res || res.id !== id)) return <p className="meta screen" data-testid="tracker-loading">Loading…</p>;
  if (res?.e && kindOf(res.e) === 'lift') return <LiftTracker drillEntryId={id!} go={props.go} onShareWorkout={props.onShareWorkout} />;
  return <ShotTracker {...props} />;
}

function ShotTracker(props: TrackerProps) {
  const db = useDb();
  const settings = useSettings();
  const queue = useMemo(() => createTapQueue(db), [db]);
  const qState = useSyncExternalStore((cb) => queue.subscribe(cb), () => `${queue.pending}|${queue.failedCount}|${queue.canUndo}`);
  const tb = workoutTables(db);

  const drill = useLiveQuery(() => (props.drillEntryId ? tb.entries.get(props.drillEntryId) : undefined), [props.drillEntryId]) as DrillEntry | undefined;
  const workout = useLiveQuery(() => (drill ? tb.workouts.get(drill.workoutId) : undefined), [drill?.workoutId]) as Workout | undefined;
  const drillMode = !!props.drillEntryId;
  // Other drills of this workout: where "Done with this drill" will take you.
  const siblings = useLiveQuery(() => (drill ? tb.entries.where('workoutId').equals(drill.workoutId).toArray() : []), [drill?.workoutId], [] as DrillEntry[]);
  const nextDrill = useMemo(() => {
    if (!drill) return null;
    const leaves = liveLeaves(siblings);
    const i = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
    return i < 0 ? null : leaves[i]!;
  }, [siblings, drill]);
  const date = drillMode ? (workout?.date ?? props.date) : props.date;

  const [quickCat, setQuickCat] = useState<ShotCategory>('three');
  const category: ShotCategory = drillMode ? (drill?.defaultCategory ?? 'three') : quickCat;
  const setSize = drillMode ? (drill?.targetAttempts ?? 10) : settings.setSizeByCategory[category] ?? 10;

  const locations = useLiveQuery(() => db.shotLocations.orderBy('sortOrder').toArray(), [], [] as ShotLocation[]);
  const types = useLiveQuery(() => db.shotTypes.orderBy('sortOrder').filter((t) => !t.deletedAt).toArray(), [], [] as ShotType[]);
  const res = useLiveQuery(async () => ({ k: `${date}|${props.drillEntryId ?? ''}`, rows: await db.shotEntries.where('date').equals(date).toArray() }), [date, props.drillEntryId]);
  const loaded = res?.k === `${date}|${props.drillEntryId ?? ''}`;
  const rows: ShotEntry[] = useMemo(() => (loaded ? res.rows : []).filter(
    (r) => !r.deletedAt && r.context === 'practice' && r.category === category &&
      (drillMode ? r.drillEntryId === props.drillEntryId : r.drillEntryId === null && r.workoutId === null),
  ), [res, loaded, category, drillMode, props.drillEntryId]);

  const usedLoc = useMemo(() => new Set(rows.map((r) => r.locationId)), [rows]);
  const spotsLocs = useMemo(() => locations.filter((l) => (l.defaultCategory ?? 'three') === category && (!l.deletedAt || usedLoc.has(l.id))), [locations, category, usedLoc]);
  const spots = useMemo(() => spotStats(rows, spotsLocs, category), [rows, spotsLocs, category]);
  const total = useMemo(() => aggregate(rows), [rows]);
  const rowsByLoc = useMemo(() => {
    const m = new Map<string, ShotEntry[]>();
    for (const r of rows) { const k = r.locationId ?? ''; const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
    return m;
  }, [rows]);

  const [shotTypeId, setShotTypeId] = useState<string>('');
  const [contested, setContested] = useState<boolean>(false); // Open by default in workouts (PIXEL §9.5.3)
  const [selected, setSelected] = useState<string | null>(null);
  const [setTaps, setSetTaps] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const typeOptions = typesFor(category, types);
  useEffect(() => {
    setShotTypeId(category === 'ft' ? 'sys-type-free-throw' : (typeOptions[0]?.id ?? ''));
    setContested(false);
    setSelected(null);
    setSetTaps(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, types.length]);

  // Default selection: first spot with no data (else the first spot).
  useEffect(() => {
    if (!loaded || !spots.length) return;
    if (!selected || !spots.some((s) => s.location.id === selected)) {
      // A sub-drill named after a spot (e.g. "Left corner") opens on that spot.
      const nm = drill?.name.trim().toLowerCase() ?? '';
      const named = nm ? spots.find((s) => s.location.name.toLowerCase().startsWith(nm)) : undefined;
      setSelected((named ?? spots.find((s) => s.agg.attempts === 0) ?? spots[0]!).location.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, spots.length, category, selected, drill?.name]);

  const sel = spots.find((s) => s.location.id === selected) ?? null;
  const keyFor = useCallback((locationId: string): ShotKey => ({
    date, context: 'practice', workoutId: drillMode ? (drill?.workoutId ?? null) : null, drillEntryId: drillMode ? props.drillEntryId! : null,
    category, locationId, shotTypeId: shotTypeId || null, contested: category === 'ft' ? null : contested,
  }), [date, drillMode, drill?.workoutId, props.drillEntryId, category, shotTypeId, contested]);
  const selectSpot = useCallback((id: string) => { setSelected(id); setSetTaps(0); }, []);

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  };
  const nextSpot = (from = selected) => {
    const order = spots.map((s) => s.location.id);
    const i = order.indexOf(from ?? '');
    const after = [...order.slice(i + 1), ...order.slice(0, i + 1)];
    const target = after.find((id) => spots.find((s) => s.location.id === id)!.agg.attempts === 0 && id !== from) ?? after[0] ?? null;
    setSelected(target);
    setSetTaps(0);
  };

  async function tap(kind: 'make' | 'miss') {
    if (!sel) return;
    buzz(settings.vibration);
    setErr(null);
    const name = sel.location.name;
    const taps = setTaps + 1;
    setSetTaps(taps);
    const p = queue.tap(keyFor(sel.location.id), { kind }, `${kind === 'make' ? 'Make' : 'Miss'} · ${name}`);
    p.catch((e) => setErr(friendlyMessage(e)));
    if (taps >= setSize && settings.setSizeByCategory) {
      await queue.idle();
      const after = await db.shotEntries.where('date').equals(date).toArray();
      const a = aggregate(after.filter((r) => !r.deletedAt && r.locationId === sel.location.id && r.category === category && (drillMode ? r.drillEntryId === props.drillEntryId : r.drillEntryId === null && r.workoutId === null)));
      showToast(`${name} ${a.makes}/${a.attempts} saved`);
      nextSpot(sel.location.id);
    }
  }
  async function enterSet(makes: number | null) {
    if (!sel) return;
    setSheet(false);
    setErr(null);
    try {
      if (makes === null) {
        await queue.tap(keyFor(sel.location.id), { kind: 'clear' }, `Clear · ${sel.location.name}`);
        showToast(`${sel.location.name} cleared (no data)`);
      } else {
        await queue.tap(keyFor(sel.location.id), { kind: 'set', makes, attempts: setSize }, `Set · ${sel.location.name}`);
        showToast(`${sel.location.name} ${makes}/${setSize} saved`);
      }
      nextSpot(sel.location.id);
    } catch (e) { setErr(friendlyMessage(e)); }
  }
  /** Tick this drill and open the next one that is not done (or go back to Home when none is left). Replaces the history entry so Back doesn't walk through every drill. */
  async function doneNext() {
    if (!drill || !props.drillEntryId) return;
    setErr(null);
    try {
      await queue.idle(); // any shots / table edits still being written
      await setDrillCompleted(db, drill.id, true);
      const leaves = liveLeaves(await tb.entries.where('workoutId').equals(drill.workoutId).toArray());
      const i = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
      if (!props.go) return;
      if (i < 0) props.go('/', true);
      else props.go(routeForEntry(leaves[i]), true);
    } catch (e) { setErr(friendlyMessage(e)); }
  }
  async function untick() {
    if (!drill) return;
    setErr(null);
    try { await setDrillCompleted(db, drill.id, false); showToast(`${drill.name} unticked`); } catch (e) { setErr(friendlyMessage(e)); }
  }
  async function undo() {
    setErr(null);
    const r = await queue.undo().catch((e) => { setErr(friendlyMessage(e)); return null; });
    if (r) { setSetTaps((n) => Math.max(0, n - 1)); showToast(`Undone: ${r.label}`); }
  }
  async function changeSetSize(n: number) {
    if (drillMode && props.drillEntryId) await setDrillEntrySetSize(db, props.drillEntryId, n);
    else await updateSettings(db, { setSizeByCategory: { ...settings.setSizeByCategory, [category]: n } });
  }

  // Desktop keys: M make, X miss, Z undo, arrows change spot.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || sheet) return;
      if (e.key === 'm' || e.key === 'M') void tap('make');
      else if (e.key === 'x' || e.key === 'X') void tap('miss');
      else if (e.key === 'z' || e.key === 'Z') void undo();
      else if (e.key === 'ArrowRight') nextSpot();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const selAgg = sel?.agg;
  void qState;
  return (
    <section className="screen tracker" aria-labelledby="trk-h">
      <div className="card tracker-card">
        <div className="overline-row">
          <span className="overline">Shooting tracker</span>
          {category !== 'ft' ? (
            <div className="toggle2" role="radiogroup" aria-label="Open or contested" data-testid="trk-contested">
              <button type="button" role="radio" aria-checked={!contested} className={!contested ? 'on' : ''} onClick={() => setContested(false)} data-testid="trk-open">Open</button>
              <button type="button" role="radio" aria-checked={contested} className={contested ? 'on' : ''} onClick={() => setContested(true)} data-testid="trk-contested-on">Contested</button>
            </div>
          ) : <span className="chip-static practice">Practice</span>}
        </div>
        <h1 id="trk-h" className="tracker-title" data-testid="tracker-title">{drillMode ? (drill?.name ?? '…') : 'Quick session'}</h1>
        <p className="muted">{drillMode ? `${workout?.title ?? ''} · ${date}` : 'Shots not linked to a workout'}</p>
        {!drillMode && (
          <>
            <label className="field inline"><span>Date</span><input type="date" value={date} onChange={(e) => e.target.value && props.setDate(e.target.value)} data-testid="tracker-date" /></label>
            <div className="seg" role="radiogroup" aria-label="Shot category">
              {CATS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={category === c} className={category === c ? 'on' : ''} onClick={() => setQuickCat(c)} data-testid={`trk-cat-${c}`}>{c === 'three' ? '3PT' : c === 'mid' ? 'Mid' : c === 'finishing' ? 'Finish' : 'FT'}</button>
              ))}
            </div>
          </>
        )}
        <div className="row2">
          <label className="field"><span>Shot type</span>
            <select value={shotTypeId} onChange={(e) => setShotTypeId(e.target.value)} data-testid="trk-type">
              <option value="">— not set —</option>
              {typeOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <div />
        </div>
        <div className="tiles" data-testid="tracker-summary">
          <div className="tile"><span className="stat-label">Made</span><b className="num" data-testid="sum-made">{total.makes}</b></div>
          <div className="tile"><span className="stat-label">Attempts</span><b className="num" data-testid="sum-att">{total.attempts}</b></div>
          <div className="tile"><span className="stat-label">{PCT_LABEL[category]}</span><b className="num accent" data-testid="sum-pct">{formatPct(total.pct)}</b></div>
        </div>
        <Court spots={spots} selected={selected} threshold={settings.smallSampleThreshold} thresholds={settings.perfThresholds} onSelect={selectSpot} />
        <p className="muted court-note" data-testid="court-orientation">Shooter’s view · hoop at top · your right = screen right. Grey hatched = under {settings.smallSampleThreshold} shots (a snapshot, not a skill rating). Dashed empty ring = nothing logged.</p>
        <Legend />
      </div>

      <div className="card">
        <div className="overline-row"><span className="overline">Edit by location</span><span className="muted">Made can’t exceed attempts</span></div>
        <table className="tbl spot-table" data-testid="spot-table">
          <thead><tr><th>Shot location</th><th>Made</th><th>Att.</th><th>%</th></tr></thead>
          <tbody>
            {spots.map((s) => (
              <SpotRow key={`${s.location.id}|${date}|${props.drillEntryId ?? ''}|${category}`} s={s} rows={rowsByLoc.get(s.location.id) ?? NO_ROWS}
                selected={selected === s.location.id} onSelect={selectSpot} keyFor={keyFor} queue={queue} threshold={settings.smallSampleThreshold} />
            ))}
            <tr className="total"><td>Total</td><td className="num">{total.makes}</td><td className="num">{total.attempts}</td><td className="num">{formatPct(total.pct)}</td></tr>
          </tbody>
        </table>
      </div>

      {drillMode && workout && workout.status === 'completed' && props.onShareWorkout && (
        <button type="button" className="btn secondary wide share-entry" onClick={() => props.onShareWorkout!(workout.id)} data-testid="share-apex-workout"><Share2 size={20} aria-hidden="true" /> Share this workout with APEX</button>
      )}

      {err && <div className="banner danger" role="alert" data-testid="tracker-error">{err}{queue.failedCount > 0 && <button type="button" className="ghost" onClick={() => queue.retryFailed()}>Retry</button>}</div>}

      <div className="quickbar" data-testid="quickbar">
        <div className="qb-row1">
          <MapPin size={20} aria-hidden="true" />
          <span className="qb-loc" data-testid="qb-location">{sel?.location.name ?? 'Pick a spot'}</span>
          <span className="muted">Set of {setSize}{setTaps > 0 && setTaps < setSize ? ` · ${setSize - setTaps} to go` : ''}</span>
          <span className="qb-res num" data-testid="qb-result">{selAgg && selAgg.attempts > 0 ? `${selAgg.makes}/${selAgg.attempts} · ${formatPct(selAgg.pct, 0)}` : 'Not logged'}</span>
        </div>
        <div className="qb-row2">
          <button type="button" className="miss" onClick={() => tap('miss')} disabled={!sel} data-testid="miss"><Minus size={24} aria-hidden="true" /> Miss</button>
          <button type="button" className="make" onClick={() => tap('make')} disabled={!sel} data-testid="make"><Plus size={24} aria-hidden="true" /> Make</button>
        </div>
        <div className="qb-row3">
          <button type="button" onClick={undo} disabled={!queue.canUndo} data-testid="undo"><Undo2 size={20} aria-hidden="true" /> Undo</button>
          <button type="button" className="accent-text" onClick={() => setSheet(true)} disabled={!sel} data-testid="enter-set"><ListChecks size={20} aria-hidden="true" /> + Set of {setSize}</button>
          <button type="button" onClick={() => nextSpot()} disabled={!sel} data-testid="next-spot">Next spot <ChevronRight size={20} aria-hidden="true" /></button>
        </div>
        {drillMode && drill && (
          <div className={`qb-row4 ${drill.completed ? 'has-untick' : ''}`}>
            <button type="button" className="done-next" onClick={() => void doneNext()} data-testid="drill-done-next">
              <Check size={22} aria-hidden="true" /> <span>{nextDrill ? <>Done with this drill → <b>{nextDrill.name}</b></> : 'Done with this drill · finish'}</span>
            </button>
            {drill.completed && <button type="button" className="ghost" onClick={() => void untick()} data-testid="drill-untick">Untick</button>}
          </div>
        )}
      </div>

      {sheet && sel && (
        <Sheet title="Enter a set" onClose={() => setSheet(false)} testId="set-sheet">
          <p className="muted">{sel.location.name} · {CATEGORY_LABEL[category]}</p>
          <label className="field"><span>Shots in this set</span></label>
          <SetSizePicker value={setSize} onChange={(n) => void changeSetSize(n)} testId="setsize" />
          <p className="field"><span>How many went in?</span></p>
          <div className="numgrid" data-testid="numgrid">
            {Array.from({ length: setSize + 1 }, (_, n) => (
              <button key={n} type="button" onClick={() => enterSet(n)} data-testid={`grid-${n}`}>{n}</button>
            ))}
            <button type="button" className="nodata" onClick={() => enterSet(null)} data-testid="grid-nodata">No data</button>
          </div>
        </Sheet>
      )}
      {toast && <Toast text={toast} actionLabel={queue.canUndo ? 'Undo' : undefined} onAction={undo} testId="tracker-toast" />}
    </section>
  );
}

const GLYPH: Record<'high' | 'mid' | 'low', string> = {
  high: 'M0 -5 L5 4 L-5 4 Z',
  mid: 'M0 -5 L5 0 L0 5 L-5 0 Z',
  low: 'M0 5 L5 -4 L-5 -4 Z',
};

export const Court = memo(CourtImpl);
function CourtImpl(props: { spots: SpotStat[]; selected: string | null; threshold: number; thresholds: import('../domain/types').PerfThresholds; onSelect: (id: string) => void; dense?: boolean }) {
  const shown = props.spots.filter((s) => onCourt(s.location));
  const pts = shown.map((s) => ({ x: s.location.courtX! * PX, y: s.location.courtY! * PX }));
  const r = fitRadius(pts, props.dense ? 21 : 29, 14, 2);
  const maxY = Math.max(262, ...pts.map((p) => p.y + r + 18));
  return (
    <svg className="court" viewBox={`-6 -6 362 ${maxY + 12}`} role="img" aria-label="Half court, hoop at top, shooter's view" data-testid="court-svg">
      <defs>
        <pattern id="bhq-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" className="hatch-bg" />
          <line x1="0" y1="0" x2="0" y2="6" className="hatch-line" />
        </pattern>
      </defs>
      <rect x="1" y="1" width="348" height={maxY - 2} className="court-floor" />
      <rect x="119" y="1" width="112" height="132" className="court-line" />
      <circle cx="175" cy="133" r="42" className="court-line" />
      <path d="M147 37 A28 28 0 0 0 203 37" className="court-line" />
      <path d="M160 28 H190" className="court-line strong" />
      <circle cx="175" cy="37" r="7" className="court-rim" />
      <path d="M21 1 V98 A166 166 0 0 0 329 98 V1" className="court-line" />
      <text x="342" y="16" className="court-side" textAnchor="end">RIGHT</text>
      <text x="8" y="16" className="court-side">LEFT</text>
      {shown.map((s, i) => {
        const st: SpotState = spotState(s.category, s.agg, { smallSample: props.threshold, thresholds: props.thresholds });
        const { x, y } = pts[i]!;
        const label = s.agg.pct === null ? `${s.location.name}: no data` : `${s.location.name}: ${formatPct(s.agg.pct, 0)}, ${s.agg.makes} of ${s.agg.attempts}${st === 'small' ? ', small sample' : ''}`;
        const sel = props.selected === s.location.id;
        return (
          <g key={s.location.id} className={`spot st-${st} ${sel ? 'selected' : ''}`} transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-label={label} aria-pressed={sel}
            onClick={() => props.onSelect(s.location.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && props.onSelect(s.location.id)}
            data-testid={`spot-${s.location.id}`} data-state={st} data-band={performanceBand(s.category, s.agg.pct, 'practice', props.thresholds) ?? 'none'}>
            <circle r={r + 8} className="spot-hit" />
            {sel && <circle r={r + 4} className="spot-halo" />}
            <circle r={r} className="spot-circle" fill={st === 'small' ? 'url(#bhq-hatch)' : undefined} />
            {s.agg.pct === null ? (
              <>
                <text y={-1} className="spot-pct" textAnchor="middle">—</text>
                {!props.dense && <text y={r * 0.45} className="spot-ma" textAnchor="middle">no data</text>}
              </>
            ) : (
              <>
                <text y={r * 0.05} className="spot-pct" textAnchor="middle" style={{ fontSize: `${Math.max(11, r * 0.66)}px` }}>{formatPct(s.agg.pct, 0)}</text>
                <text y={r * 0.5} className="spot-ma" textAnchor="middle" style={{ fontSize: `${Math.max(9, r * 0.4)}px` }}>{s.agg.makes}/{s.agg.attempts}</text>
              </>
            )}
            {(st === 'high' || st === 'mid' || st === 'low') && <path d={GLYPH[st]} transform={`translate(${r * 0.78} ${-r * 0.78})`} className="spot-glyph" />}
            {!props.dense && <text y={r + 14} className="spot-name" textAnchor="middle">{s.location.name}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-label="Legend">
      <span><i className="sw high" />▲ High</span>
      <span><i className="sw mid" />◆ Mid</span>
      <span><i className="sw low" />▼ Low</span>
      <span><i className="sw small" />Under 20 shots</span>
      <span><i className="sw none" />No data (—)</span>
    </div>
  );
}

/** How long typing must pause before a valid edit is saved. Phones often never fire "blur" (the keyboard just closes), so we cannot rely on it. */
export const EDIT_DEBOUNCE_MS = 600;

const NO_ROWS: ShotEntry[] = [];
const SpotRow = memo(function SpotRow(props: { s: SpotStat; rows: ShotEntry[]; selected: boolean; onSelect: (id: string) => void; keyFor: (loc: string) => ShotKey; queue: ReturnType<typeof createTapQueue>; threshold: number }) {
  const { s } = props;
  const single = props.rows.length === 1 ? props.rows[0]! : null;
  const canEdit = props.rows.length <= 1 && !s.location.deletedAt;
  const [m, setM] = useState(single ? String(single.makes) : '');
  const [a, setA] = useState(single ? String(single.attempts) : '');
  const [err, setErr] = useState<string | null>(null);
  const latest = useRef({ m, a });
  latest.current = { m, a };
  const dirty = useRef(false); // typed text not yet confirmed saved
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);
  const ctx = useRef({ single, props });
  ctx.current = { single, props };

  // Show what is stored, but never overwrite text the user is still typing.
  useEffect(() => {
    if (dirty.current) return;
    setM(single ? String(single.makes) : '');
    setA(single ? String(single.attempts) : '');
  }, [single?.makes, single?.attempts, single?.id]);

  const clearTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  const commit = async (showErrors: boolean) => {
    clearTimer();
    if (busy.current) { again.current = true; return; }
    const { m: mm, a: aa } = latest.current;
    const { single: cur, props: p } = ctx.current;
    if (!cur && mm.trim() === '' && aa.trim() === '') { dirty.current = false; if (mounted.current) setErr(null); return; }
    if (cur && mm === String(cur.makes) && aa === String(cur.attempts)) { dirty.current = false; if (mounted.current) setErr(null); return; }
    if (mm.trim() === '' || aa.trim() === '') { if (mounted.current) setErr(showErrors ? 'Fill in both made and attempts.' : null); return; } // keep what was typed; wait for the other box
    const v = validateCounts(mm, aa);
    if (!v.ok) { if (mounted.current) setErr(v.error); return; } // typed text stays on screen, nothing is saved
    if (mounted.current) setErr(null);
    busy.current = true;
    try {
      await p.queue.tap(p.keyFor(p.s.location.id), cur ? { kind: 'editRow', id: cur.id, makes: v.makes, attempts: v.attempts } : { kind: 'replace', makes: v.makes, attempts: v.attempts }, `Edit · ${p.s.location.name}`);
      if (latest.current.m === mm && latest.current.a === aa) dirty.current = false;
    } catch (e) {
      if (mounted.current) setErr(`${friendlyMessage(e)} Not saved.`);
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; void commit(showErrors); }
    }
  };
  const schedule = () => { clearTimer(); timer.current = setTimeout(() => void commit(true), EDIT_DEBOUNCE_MS); };
  const onType = (which: 'm' | 'a', value: string) => {
    dirty.current = true;
    if (which === 'm') setM(value); else setA(value);
    latest.current = which === 'm' ? { m: value, a: latest.current.a } : { m: latest.current.m, a: value };
    setErr(null);
    schedule();
  };
  // Save pending typing when the app is hidden, closed, or this screen goes away (e.g. Android back gesture).
  const flush = () => { if (dirty.current) void commit(false); };
  useEffect(() => {
    mounted.current = true;
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
      clearTimer();
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const st = spotState(s.category, s.agg, { smallSample: props.threshold });
  return (
    <>
      <tr className={props.selected ? 'sel' : ''} onClick={() => props.onSelect(s.location.id)} data-testid={`row-${s.location.id}`}>
        <td>{s.location.name}{s.location.deletedAt ? ' (archived)' : ''}{props.rows.length > 1 && <div className="muted">{props.rows.length} entries (types) · edit in Log</div>}</td>
        <td>{canEdit ? <input aria-label={`${s.location.name} made`} inputMode="numeric" pattern="[0-9]*" autoComplete="off" className={`num pill ${err ? 'bad' : ''}`} value={m} onChange={(e) => onType('m', e.target.value)} onBlur={() => void commit(true)} data-testid={`pill-made-${s.location.id}`} /> : <span className="num">{s.agg.makes}</span>}</td>
        <td>{canEdit ? <input aria-label={`${s.location.name} attempts`} inputMode="numeric" pattern="[0-9]*" autoComplete="off" className={`num pill ${err ? 'bad' : ''}`} value={a} onChange={(e) => onType('a', e.target.value)} onBlur={() => void commit(true)} data-testid={`pill-att-${s.location.id}`} /> : <span className="num">{s.agg.attempts}</span>}</td>
        <td className={`num pct st-${st}`} data-testid={`pct-${s.location.id}`}>{formatPct(s.agg.pct, 0)}</td>
      </tr>
      {err && <tr><td colSpan={4} className="error" role="alert" data-testid={`err-${s.location.id}`}>⚠ {err} {/Not saved/.test(err) ? '' : 'Not saved yet.'}</td></tr>}
    </>
  );
});

export { todayLocal };
