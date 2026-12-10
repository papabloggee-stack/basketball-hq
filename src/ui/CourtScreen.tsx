import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { onCourt, performanceBand, spotStats, type SpotStat } from '../domain/court';
import { aggregate, filterRows, formatPct, isSmallSample, periodRange, type Period } from '../domain/stats';
import { CATEGORY_LABEL, DEFAULT_SETTINGS, type ShotCategory, type ShotEntry, type ShotLocation } from '../domain/types';
import { validateCounts } from '../domain/validation';
import { friendlyMessage } from '../db/errors';
import { addShot, updateShot } from '../db/repo/shots';
import { getSettings } from '../db/repo/settings';
import { useDb } from './context';

type View = ShotCategory | 'fg';
const VIEWS: { id: View; label: string }[] = [
  { id: 'three', label: '3PT' },
  { id: 'mid', label: 'Mid' },
  { id: 'finishing', label: 'Finish' },
  { id: 'ft', label: 'FT' },
  { id: 'fg', label: 'All FG' },
];

/**
 * Half-court shooting view (pulled forward from Phase 3 at Raman's request).
 * Orientation: shooter's view, hoop at the TOP, shooter's right = screen right.
 */
export function CourtScreen(props: { date: string; setDate: (d: string) => void; onLogSpot: (c: ShotCategory, id: string) => void }) {
  const db = useDb();
  const [view, setView] = useState<View>('three');
  const [period, setPeriod] = useState<Period>('day');
  const [from, to] = periodRange(period, props.date);
  const settings = useLiveQuery(() => getSettings(db), [], DEFAULT_SETTINGS);
  const locations = useLiveQuery(() => db.shotLocations.orderBy('sortOrder').toArray(), [], [] as ShotLocation[]);
  const res = useLiveQuery(async () => ({ key: `${from}|${to}`, rows: await db.shotEntries.where('date').between(from, to, true, true).toArray() }), [from, to]);
  const loaded = res?.key === `${from}|${to}`;
  const rows = filterRows(loaded ? res.rows : ([] as ShotEntry[]), { context: 'practice', from, to });
  const cats: ShotCategory[] = view === 'fg' ? ['three', 'mid', 'finishing'] : [view];
  // Live spots of this view, plus archived spots that still have data in the period (history stays visible).
  const usedIds = new Set(rows.map((r) => r.locationId));
  const viewLocs = locations.filter((l) => cats.includes(l.defaultCategory ?? 'three') && (!l.deletedAt || usedIds.has(l.id)));
  const viewRows = rows.filter((r) => cats.includes(r.category) && viewLocs.some((l) => l.id === r.locationId));
  const spots = spotStats(viewRows, viewLocs, view === 'fg' ? 'three' : view);
  const total = aggregate(viewRows);
  const th = settings.smallSampleThreshold;
  const pctLabel = view === 'fg' ? 'FG%' : view === 'three' ? '3PT%' : view === 'mid' ? 'Mid%' : view === 'finishing' ? 'Finish%' : 'FT%';
  const editable = period === 'day';
  const inputs = useRef(new Map<string, HTMLInputElement>());

  return (
    <section className="screen" aria-labelledby="court-h">
      <h1 id="court-h">Shot chart</h1>
      <div className="seg" role="radiogroup" aria-label="Shot category">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={view === v.id} className={view === v.id ? 'on' : ''} onClick={() => setView(v.id)} data-testid={`court-view-${v.id}`}>{v.label}</button>
        ))}
      </div>
      <div className="seg" role="radiogroup" aria-label="Period">
        {(['day', 'week', 'month'] as const).map((p) => (
          <button key={p} type="button" role="radio" aria-checked={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)} data-testid={`court-period-${p}`}>{p[0]!.toUpperCase() + p.slice(1)}</button>
        ))}
      </div>
      <label className="field inline">
        <span>{period === 'day' ? 'Date' : 'Including'}</span>
        <input type="date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} data-testid="court-date" />
      </label>

      <div className="court-totals" data-testid="court-totals">
        <div><span className="stat-label">Made</span><b className="num" data-testid="court-made">{total.makes}</b></div>
        <div><span className="stat-label">Attempts</span><b className="num" data-testid="court-attempts">{total.attempts}</b></div>
        <div>
          <span className="stat-label">{pctLabel}</span>
          <b className="num" data-testid="court-pct">{formatPct(total.pct)}</b>
          {isSmallSample(total, th) && <span className="tag">small sample</span>}
        </div>
      </div>

      <Court spots={spots} threshold={th} onTap={(s) => {
        const el = inputs.current.get(s.location.id);
        if (el && !el.disabled) { el.scrollIntoView({ block: 'center' }); el.focus(); } else props.onLogSpot(s.category, s.location.id);
      }} />
      <p className="muted court-orient" data-testid="court-orientation">Shooter’s view · hoop at top · your right = screen right</p>
      <Legend />

      <table className="tbl spot-table" data-testid="spot-table">
        <thead><tr><th>Spot</th><th>Made</th><th>Att.</th><th>%</th></tr></thead>
        <tbody>
          {spots.map((s) => (
            <SpotRow key={`${s.location.id}|${from}|${to}`} s={s} th={th} editable={editable} date={props.date} rows={viewRows.filter((r) => r.locationId === s.location.id)}
              register={(el) => { if (el) inputs.current.set(s.location.id, el); else inputs.current.delete(s.location.id); }} />
          ))}
        </tbody>
      </table>
      {!editable && <p className="muted">Week and month totals are read-only here. Edit single days, or individual sets in Log.</p>}
      <p className="muted">Colours: proposed ranges per category (pending APEX). Spots and positions are editable in Data → Spots &amp; shot types.</p>
    </section>
  );
}

function Court(props: { spots: SpotStat[]; threshold: number; onTap: (s: SpotStat) => void }) {
  const R = 6;
  return (
    <svg className="court" viewBox="-4 -4 108 102" role="img" aria-label="Half-court shot chart, hoop at top" data-testid="court-svg">
      <rect x="0" y="0" width="100" height="94" className="court-floor" />
      {/* lane, free-throw circle, restricted area, backboard, rim */}
      <rect x="34" y="0" width="32" height="38" className="court-line" />
      <path d="M38 38 A12 12 0 0 0 62 38" className="court-line" />
      <path d="M38 38 A12 12 0 0 1 62 38" className="court-line dashed" />
      <path d="M42 10.5 A8 8 0 0 0 58 10.5" className="court-line" />
      <line x1="44" y1="8" x2="56" y2="8" className="court-line strong" />
      <circle cx="50" cy="10.5" r="1.5" className="court-rim" />
      {/* 3-point line: straight corners + arc (radius 23.75 ft) */}
      <path d="M6 0 L6 28.4 A47.5 47.5 0 0 0 94 28.4 L94 0" className="court-line" />
      {/* half-court line + centre circle */}
      <path d="M38 94 A12 12 0 0 1 62 94" className="court-line" />
      <text x="96" y="4" className="court-side" textAnchor="end">RIGHT</text>
      <text x="4" y="4" className="court-side" textAnchor="start">LEFT</text>
      {props.spots.filter((s) => onCourt(s.location)).map((s) => {
        const band = performanceBand(s.category, s.agg.pct);
        const small = isSmallSample(s.agg, props.threshold);
        const x = s.location.courtX!, y = s.location.courtY!;
        const label = s.agg.pct === null ? `${s.location.name}: no data` : `${s.location.name}: ${formatPct(s.agg.pct, 0)}, ${s.agg.makes} of ${s.agg.attempts}${small ? ', small sample' : ''}`;
        return (
          <g key={s.location.id} className={`spot ${band ?? 'none'} ${small ? 'small' : ''}`} transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-label={label}
            onClick={() => props.onTap(s)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && props.onTap(s)} data-testid={`spot-${s.location.id}`} data-band={band ?? 'none'}>
            {small && <circle r={R + 1.6} className="spot-small-ring" />}
            <circle r={R} className="spot-circle" />
            {s.agg.pct === null ? (
              <text y="1.3" className="spot-pct" textAnchor="middle">—</text>
            ) : (
              <>
                <text y="-0.4" className="spot-pct" textAnchor="middle">{formatPct(s.agg.pct, 0)}</text>
                <text y="3.4" className="spot-ma" textAnchor="middle">{s.agg.makes}/{s.agg.attempts}</text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Legend() {
  return (
    <div className="legend" aria-label="Legend">
      <span><i className="sw high" />High</span>
      <span><i className="sw mid" />Medium</span>
      <span><i className="sw low" />Low</span>
      <span><i className="sw none" />No data (—)</span>
      <span><i className="sw small" />Under 20 attempts</span>
    </div>
  );
}

function SpotRow(props: { s: SpotStat; th: number; editable: boolean; date: string; rows: ShotEntry[]; register: (el: HTMLInputElement | null) => void }) {
  const db = useDb();
  const { s } = props;
  const single = props.rows.length === 1 ? props.rows[0]! : null;
  const canEdit = props.editable && props.rows.length <= 1 && !s.location.deletedAt;
  const [m, setM] = useState(props.rows.length ? String(s.agg.makes) : '');
  const [a, setA] = useState(props.rows.length ? String(s.agg.attempts) : '');
  const [err, setErr] = useState<string | null>(null);
  const latest = useRef({ m, a });
  latest.current = { m, a };
  useEffect(() => {
    setM(props.rows.length ? String(s.agg.makes) : '');
    setA(props.rows.length ? String(s.agg.attempts) : '');
  }, [s.agg.makes, s.agg.attempts, props.rows.length]);

  const commit = async () => {
    const { m: mm, a: aa } = latest.current;
    if (mm.trim() === '' && aa.trim() === '' && !single) { setErr(null); return; } // nothing entered = no data
    if (single && mm === String(single.makes) && aa === String(single.attempts)) { setErr(null); return; }
    const v = validateCounts(mm, aa);
    if (!v.ok) { if (mm.trim() !== '' && aa.trim() !== '') setErr(v.error); else setErr(null); return; }
    setErr(null);
    try {
      if (single) await updateShot(db, single.id, { makes: mm, attempts: aa });
      else await addShot(db, { date: props.date, category: s.category, locationId: s.location.id, shotTypeId: s.category === 'ft' ? 'sys-type-free-throw' : null, makes: mm, attempts: aa });
    } catch (e) { setErr(friendlyMessage(e)); }
  };
  const small = isSmallSample(s.agg, props.th);
  return (
    <>
      <tr data-testid={`row-${s.location.id}`}>
        <td>{s.location.name}{s.location.deletedAt ? ' (archived)' : ''}<div className="muted">{CATEGORY_LABEL[s.category]}{props.rows.length > 1 ? ` · ${props.rows.length} sets` : ''}</div></td>
        <td>{canEdit ? <input ref={props.register} aria-label={`${s.location.name} made`} inputMode="numeric" className="num cell" value={m} onChange={(e) => setM(e.target.value)} onBlur={commit} data-testid={`made-${s.location.id}`} /> : <span className="num">{props.rows.length ? s.agg.makes : '—'}</span>}</td>
        <td>{canEdit ? <input aria-label={`${s.location.name} attempts`} inputMode="numeric" className="num cell" value={a} onChange={(e) => setA(e.target.value)} onBlur={commit} data-testid={`att-${s.location.id}`} /> : <span className="num">{props.rows.length ? s.agg.attempts : '—'}</span>}</td>
        <td className="num" data-testid={`pct-${s.location.id}`}>{formatPct(s.agg.pct, 0)}{small && <span className="tag">small</span>}</td>
      </tr>
      {err && <tr><td colSpan={4} className="error" role="alert" data-testid={`err-${s.location.id}`}>{err} (not saved)</td></tr>}
    </>
  );
}
