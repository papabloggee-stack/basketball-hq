import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useContext, useEffect, useRef, useState } from 'react';
import { spotState, spotStats, type SpotStat } from '../domain/court';
import { Court, Legend } from './TrackerScreen';
import { Glyph } from './perf';
import { aggregate, filterRows, formatPct, isSmallSample, periodRange, type Period } from '../domain/stats';
import { CATEGORY_LABEL, DEFAULT_SETTINGS, type ShotCategory, type ShotEntry, type ShotLocation } from '../domain/types';
import { validateCounts } from '../domain/validation';
import { friendlyMessage } from '../db/errors';
import { addShot, updateShot } from '../db/repo/shots';
import { getSettings } from '../db/repo/settings';
import { useDb } from './context';
import { StatsControlsSlot, useCompactPhone } from './App';
import { CalendarDays } from './icons';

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
export function CourtScreen(props: { date: string; setDate: (d: string) => void; onLogSpot: (c: ShotCategory, id: string) => void; go?: (r: string) => void }) {
  const db = useDb();
  const slot = useContext(StatsControlsSlot);
  const compact = useCompactPhone();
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
      <h2 id="court-h" className="sr-only">Shot chart</h2>
      <div className="seg" role="radiogroup" aria-label="Shot category">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={view === v.id} className={view === v.id ? 'on' : ''} onClick={() => setView(v.id)} data-testid={`court-view-${v.id}`}>{v.label}</button>
        ))}
      </div>
      {(() => {
        const controls = (
          <>
            <div className={`seg ${compact ? 'period-seg' : 'desk-only'}`} role="radiogroup" aria-label="Period">
              {(['day', 'week', 'month'] as const).map((p) => (
                <button key={p} type="button" role="radio" aria-checked={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)} data-testid={`court-period-${p}`}>{compact ? p[0]!.toUpperCase() : p[0]!.toUpperCase() + p.slice(1)}</button>
              ))}
            </div>
            {compact ? (
              <label className="date-chip" aria-label={period === 'day' ? 'Date' : 'Including date'}><CalendarDays size={20} aria-hidden="true" /><input type="date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} data-testid="court-date" /></label>
            ) : (
              <label className="field inline">
                <span>{period === 'day' ? 'Date' : 'Including'}</span>
                <input type="date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} data-testid="court-date" />
              </label>
            )}
          </>
        );
        return compact && slot ? createPortal(controls, slot) : controls;
      })()}
      {compact && <p className="stats-caption num" data-testid="court-range-caption">{from === to ? from : `${from} → ${to}`} · workout shots</p>}

      {total.attempts > 0 && <div className="court-totals" data-testid="court-totals">
        <div><span className="stat-label">Made</span><b className="num" data-testid="court-made">{total.makes}</b></div>
        <div><span className="stat-label">Attempts</span><b className="num" data-testid="court-attempts">{total.attempts}</b></div>
        <div>
          <span className="stat-label">{pctLabel}</span>
          <b className={`num sum-pct-${spotState(view === 'fg' ? 'mid' : view, total, { smallSample: th, thresholds: settings.perfThresholds })}`} data-testid="court-pct" data-state={spotState(view === 'fg' ? 'mid' : view, total, { smallSample: th, thresholds: settings.perfThresholds })}>{formatPct(total.pct)}</b>
          {isSmallSample(total, th) && <span className="tag">small sample</span>}
        </div>
      </div>}

      {total.attempts === 0 ? (
        <div className="v3-empty-card" data-testid="stats-shooting-empty">
          <svg width="56" height="42" viewBox="0 0 56 42" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="52" height="38" rx="6" stroke="#334155" strokeWidth="1.5" strokeDasharray="4 3" />
            <rect x="18" y="2" width="20" height="16" stroke="#334155" strokeWidth="1.5" />
            <circle cx="28" cy="10" r="3.2" stroke="#FF6B1A" strokeWidth="2" />
            <path d="M10 2 C10 26 46 26 46 2" stroke="#334155" strokeWidth="1.5" />
          </svg>
          <div className="v3-title-md">No shots logged in this period</div>
          <p className="muted" style={{ fontSize: 13.5, maxWidth: 280 }}>
            Log at least {settings.smallSampleThreshold} attempts per spot to unlock performance bands, or {settings.trendMinAttempts}+ to show trend arrows.
          </p>
          <button type="button" className="btn primary" onClick={() => props.go ? props.go('/track') : props.onLogSpot('three', 'sys-loc-3-top')} data-testid="shooting-empty-cta">
            Start shooting session
          </button>
        </div>
      ) : (
      <>
      <div className="card court-card">
      <Court dense spots={spots} selected={null} threshold={th} thresholds={settings.perfThresholds} onSelect={(id) => {
        const s = spots.find((x) => x.location.id === id);
        if (!s) return;
        const el = inputs.current.get(s.location.id);
        if (el && !el.disabled) { el.scrollIntoView({ block: 'center' }); el.focus(); } else props.onLogSpot(s.category, s.location.id);
      }} />
      </div>
      <p className="meta court-orient" data-testid="court-orientation">Shooter’s view · hoop at top · your right = screen right. Grey hatched = under {th} shots (a hint, not proof). Dashed empty ring = no data.</p>
      <Legend />

      <div className="card table-card"><table className="tbl spot-table" data-testid="spot-table">
        <thead><tr><th>Spot</th><th>Made</th><th>Att.</th><th>%</th></tr></thead>
        <tbody>
          {spots.map((s) => (
            <SpotRow key={`${s.location.id}|${from}|${to}`} s={s} th={th} editable={editable} date={props.date} rows={viewRows.filter((r) => r.locationId === s.location.id)}
              register={(el) => { if (el) inputs.current.set(s.location.id, el); else inputs.current.delete(s.location.id); }} />
          ))}
        </tbody>
      </table></div>
      {view === 'finishing' && (() => {
        const finOpen = aggregate(viewRows.filter((r) => r.contested === false));
        const finCont = aggregate(viewRows.filter((r) => r.contested === true));
        const finR = aggregate(viewRows.filter((r) => r.hand === 'R'));
        const finL = aggregate(viewRows.filter((r) => r.hand === 'L'));
        const fin1 = aggregate(viewRows.filter((r) => r.takeoff === '1-foot'));
        const fin2 = aggregate(viewRows.filter((r) => r.takeoff === '2-foot'));
        const zoneRows = spots.filter((s) => s.agg.attempts > 0);
        if (!total.attempts) return null;
        const th2 = settings.smallSampleThreshold;
        const stOf = (a: ReturnType<typeof aggregate>) => spotState('finishing', a, { smallSample: th2, thresholds: settings.perfThresholds });
        const smallTag = (a: ReturnType<typeof aggregate>) => (isSmallSample(a, th2) ? ' · small sample' : '');
        const gap = finOpen.pct !== null && finCont.pct !== null ? Math.round(finOpen.pct - finCont.pct) : null;
        const noted = finOpen.attempts + finCont.attempts;
        const bar = (a: ReturnType<typeof aggregate>) => (
          <div className="v3-split-bar" aria-hidden="true"><i className={`st-${stOf(a)}`} style={{ width: `${a.pct ?? 0}%` }} /></div>
        );
        const line = (label: string, a: ReturnType<typeof aggregate>, id?: string) => (
          <div className="v3-split-line" data-testid={id}>
            <div className="row between" style={{ gap: 8 }}>
              <span>{label}</span>
              <span className="v3-mono" style={{ fontSize: 12.5 }}>{a.attempts ? `${a.makes}/${a.attempts} · ` : ''}<b className={`sum-pct-${stOf(a)}`}>{a.attempts ? formatPct(a.pct, 0) : '—'}</b>{a.attempts ? smallTag(a) : ''}</span>
            </div>
            {bar(a)}
          </div>
        );
        return (
          <div className="col" style={{ gap: 10 }} data-testid="shooting-finishing-splits">
            <div className="v3-card v3-finish-hero col" style={{ gap: 10 }} data-testid="fin-hero-split">
              <div className="row between" style={{ gap: 8 }}>
                <span className="v3-eyebrow ember">Open vs Contested · key split</span>
                {gap !== null && <span className="v3-pill" data-testid="fin-hero-gap">Gap {Math.abs(gap)} pts</span>}
              </div>
              <div className="grid-2" style={{ gap: 8 }}>
                <div className="v3-card-quiet" data-testid="fin-split-open"><div className="v3-eyebrow">Open</div><div className={`v3-stat-lg sum-pct-${stOf(finOpen)}`} style={{ marginTop: 4 }}>{finOpen.attempts ? formatPct(finOpen.pct, 0) : '—'}</div><div className="dim v3-mono" style={{ fontSize: 11.5 }}>{finOpen.makes}/{finOpen.attempts}{smallTag(finOpen)}</div></div>
                <div className="v3-card-quiet" data-testid="fin-split-contested"><div className="v3-eyebrow">Contested</div><div className={`v3-stat-lg sum-pct-${stOf(finCont)}`} style={{ marginTop: 4 }}>{finCont.attempts ? formatPct(finCont.pct, 0) : '—'}</div><div className="dim v3-mono" style={{ fontSize: 11.5 }}>{finCont.makes}/{finCont.attempts}{smallTag(finCont)}</div></div>
              </div>
              {bar(finOpen)}
              {bar(finCont)}
              <p className="meta" style={{ margin: 0 }} data-testid="fin-hero-note">
                {gap !== null
                  ? `Contested finishes are ${Math.abs(gap)} pts ${gap >= 0 ? 'lower' : 'higher'} than open ones.`
                  : 'Log finishes as Open or Contested to compare them.'}
                {noted < total.attempts ? ` ${total.attempts - noted} of ${total.attempts} finishes have no Open/Contested note.` : ''}
              </p>
            </div>
            <div className="v3-card col" style={{ gap: 8 }} data-testid="fin-by-hand">
              <span className="v3-eyebrow">By hand</span>
              {line('Right hand', finR)}
              {line('Left hand', finL)}
            </div>
            <div className="v3-card col" style={{ gap: 8 }} data-testid="fin-by-takeoff">
              <span className="v3-eyebrow">By takeoff</span>
              {line('1-foot', fin1)}
              {line('2-foot', fin2)}
            </div>
            {zoneRows.length > 0 && (
              <div className="v3-card col" style={{ gap: 8 }} data-testid="fin-by-zone">
                <span className="v3-eyebrow">By zone</span>
                {zoneRows.map((z) => line(z.location.name.replace(/^Paint (left|middle|right)( side)?$/i, (_m, w: string) => `Paint · ${w[0]!.toUpperCase()}${w.slice(1).toLowerCase()}`), z.agg, `fin-zone-${z.location.id}`))}
              </div>
            )}
          </div>
        );
      })()}
      {view === 'ft' && (() => {
        const ftNorm = aggregate(viewRows.filter((r) => r.tired === false));
        const ftTired = aggregate(viewRows.filter((r) => r.tired === true));
        if (!ftNorm.attempts && !ftTired.attempts) return null;
        return (
          <div className="v3-card col" style={{ gap: 10 }} data-testid="shooting-ft-splits">
            <span className="v3-eyebrow">Free throws · Normal vs Tired</span>
            <div className="grid-2" style={{ gap: 8 }}>
              <div className="v3-card-quiet"><div className="v3-eyebrow">Normal</div><div className={`v3-stat-md sum-pct-${spotState('ft', ftNorm, { smallSample: settings.smallSampleThreshold, thresholds: settings.perfThresholds })}`} style={{ marginTop: 4 }}>{formatPct(ftNorm.pct, 0)}</div><div className="dim v3-mono" style={{ fontSize: 11.5 }}>{ftNorm.makes}/{ftNorm.attempts}{isSmallSample(ftNorm, settings.smallSampleThreshold) ? ' · small' : ''}</div></div>
              <div className="v3-card-quiet"><div className="v3-eyebrow">Tired (mid-workout)</div><div className={`v3-stat-md sum-pct-${spotState('ft', ftTired, { smallSample: settings.smallSampleThreshold, thresholds: settings.perfThresholds })}`} style={{ marginTop: 4, ...(isSmallSample(ftTired, settings.smallSampleThreshold) || !ftTired.attempts ? {} : { color: '#FCD34D' }) }}>{formatPct(ftTired.pct, 0)}</div><div className="dim v3-mono" style={{ fontSize: 11.5 }}>{ftTired.makes}/{ftTired.attempts}{isSmallSample(ftTired, settings.smallSampleThreshold) ? ' · small' : ''}</div></div>
            </div>
          </div>
        );
      })()}
      {!editable && <p className="muted">Week and month totals are read-only here. Edit single days, or individual sets in Log.</p>}
      <p className="meta">Colour bands per shot type are editable in Me → Settings. Spots and positions are editable in Me → Data &amp; backup.</p>
      </>
      )}
    </section>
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
  const st = spotState(s.category, s.agg, { smallSample: props.th });
  return (
    <>
      <tr data-testid={`row-${s.location.id}`}>
        <td>{s.location.name}{s.location.deletedAt ? ' (archived)' : ''}<div className="muted">{CATEGORY_LABEL[s.category]}{props.rows.length > 1 ? ` · ${props.rows.length} sets` : ''}</div></td>
        <td>{canEdit ? <input ref={props.register} aria-label={`${s.location.name} made`} inputMode="numeric" className="num cell" value={m} onChange={(e) => setM(e.target.value)} onBlur={commit} data-testid={`made-${s.location.id}`} /> : <span className="num">{props.rows.length ? s.agg.makes : '—'}</span>}</td>
        <td>{canEdit ? <input aria-label={`${s.location.name} attempts`} inputMode="numeric" className="num cell" value={a} onChange={(e) => setA(e.target.value)} onBlur={commit} data-testid={`att-${s.location.id}`} /> : <span className="num">{props.rows.length ? s.agg.attempts : '—'}</span>}</td>
        <td className={`num pct st-${st}`} data-testid={`pct-${s.location.id}`}>{st !== 'none' && st !== 'small' && <Glyph band={st} />}{formatPct(s.agg.pct, 0)}{small && <span className="tag">small</span>}</td>
      </tr>
      {err && <tr><td colSpan={4} className="error" role="alert" data-testid={`err-${s.location.id}`}>{err} (not saved)</td></tr>}
    </>
  );
}
