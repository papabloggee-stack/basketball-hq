import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { formatPct, pct } from '../domain/stats';
import { CATEGORY_LABEL, SHOT_CATEGORIES, type ShotCategory, type ShotEntry, type ShotLocation, type ShotType } from '../domain/types';
import { validateCounts } from '../domain/validation';
import { friendlyMessage } from '../db/errors';
import { addShot, restoreShot, softDeleteShot, updateShot } from '../db/repo/shots';
import { FINISH_TYPES, JUMP_SHOT_TYPES } from '../db/seeds';
import { useDb } from './context';

export function typesFor(cat: ShotCategory, all: ShotType[]): ShotType[] {
  const want = cat === 'finishing' ? FINISH_TYPES : cat === 'ft' ? ['sys-type-free-throw'] : JUMP_SHOT_TYPES;
  const preferred = all.filter((t) => want.includes(t.id));
  const custom = all.filter((t) => !t.isSeed);
  return [...preferred, ...custom];
}

export function LogScreen(props: { date: string; setDate: (d: string) => void; preset?: { category: ShotCategory; locationId: string } | null }) {
  const db = useDb();
  const locations = useLiveQuery(() => db.shotLocations.orderBy('sortOrder').filter((l) => !l.deletedAt).toArray(), [], [] as ShotLocation[]);
  const types = useLiveQuery(() => db.shotTypes.orderBy('sortOrder').filter((l) => !l.deletedAt).toArray(), [], [] as ShotType[]);
  // Result carries its date so a stale list from the previous day is never shown under a new date.
  const dayResult = useLiveQuery(
    async () => ({ date: props.date, rows: await db.shotEntries.where('date').equals(props.date).filter((r) => !r.deletedAt && r.context === 'practice').sortBy('createdAt') }),
    [props.date],
  );
  const loaded = dayResult?.date === props.date;
  const entries: ShotEntry[] = loaded ? dayResult.rows : [];

  const [category, setCategory] = useState<ShotCategory>(props.preset?.category ?? 'three');
  const [locationId, setLocationId] = useState<string>(props.preset?.locationId ?? '');
  const [shotTypeId, setShotTypeId] = useState<string>('');
  const [contested, setContested] = useState<'' | 'yes' | 'no'>('');
  const [makes, setMakes] = useState('');
  const [attempts, setAttempts] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ id: string; label: string } | null>(null);

  useEffect(() => {
    if (props.preset) { setCategory(props.preset.category); setLocationId(props.preset.locationId); }
  }, [props.preset]);

  const locs = locations.filter((l) => (l.defaultCategory ?? category) === category);
  const typeOptions = typesFor(category, types);

  useEffect(() => {
    if (locationId && !locs.some((l) => l.id === locationId)) setLocationId('');
    if (category === 'ft') setShotTypeId('sys-type-free-throw');
    else if (shotTypeId && !typeOptions.some((t) => t.id === shotTypeId)) setShotTypeId('');
    if (!locationId && locs.length === 1) setLocationId(locs[0]!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, locations.length, types.length]);

  async function save() {
    setError(null);
    setWarning(null);
    const v = validateCounts(makes, attempts);
    if (!v.ok) { setError(v.error); return; }
    try {
      await addShot(db, {
        date: props.date, category, locationId: locationId || null, shotTypeId: shotTypeId || null,
        makes, attempts, contested: category === 'finishing' && contested ? contested === 'yes' : null,
      });
      if (v.warning) setWarning(v.warning);
      setMakes('');
    } catch (e) {
      setError(friendlyMessage(e));
    }
  }

  const locName = (id: string | null) => (id ? (locations.find((l) => l.id === id)?.name ?? 'Unknown spot') : 'No spot');

  return (
    <section className="screen" aria-labelledby="log-h">
      <h1 id="log-h">Log shots</h1>
      <div className="card">
        <label className="field">
          <span>Date</span>
          <input type="date" value={props.date} max="2100-12-31" onChange={(e) => e.target.value && props.setDate(e.target.value)} data-testid="log-date" />
        </label>
        <div className="seg" role="radiogroup" aria-label="Category">
          {SHOT_CATEGORIES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={category === c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)} data-testid={`cat-${c}`}>
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <div className="row2">
          <label className="field">
            <span>Spot</span>
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)} data-testid="log-location">
              <option value="">— none —</option>
              {locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Shot type</span>
            <select value={shotTypeId} onChange={(e) => setShotTypeId(e.target.value)} data-testid="log-type">
              <option value="">— none —</option>
              {typeOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>
        {category === 'finishing' && (
          <div className="seg small" role="radiogroup" aria-label="Contested or contact">
            <span className="seg-label">Contested / contact?</span>
            {(['', 'no', 'yes'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={contested === v} className={contested === v ? 'on' : ''} onClick={() => setContested(v)} data-testid={`contested-${v || 'unset'}`}>
                {v === '' ? 'Not noted' : v === 'yes' ? 'Contested' : 'Open'}
              </button>
            ))}
          </div>
        )}
        <div className="row2 counts">
          <label className="field">
            <span>Makes</span>
            <input inputMode="numeric" autoComplete="off" value={makes} onChange={(e) => setMakes(e.target.value)} className="big num" data-testid="log-makes" aria-invalid={!!error} />
          </label>
          <label className="field">
            <span>Attempts</span>
            <input inputMode="numeric" autoComplete="off" value={attempts} onChange={(e) => setAttempts(e.target.value)} className="big num" data-testid="log-attempts" aria-invalid={!!error} />
          </label>
        </div>
        <div className="chips" aria-label="Quick attempts">
          {[2, 5, 10, 20, 25].map((n) => (
            <button key={n} type="button" className="chip" onClick={() => setAttempts(String(n))}>{n}</button>
          ))}
        </div>
        {error && <p className="error" role="alert" data-testid="log-error">{error}</p>}
        {warning && <p className="warn">{warning}</p>}
        <button type="button" className="primary" onClick={save} data-testid="log-save">Save set</button>
      </div>

      <h2>Sets on {props.date}</h2>
      {loaded && entries.length === 0 && <p className="empty" data-testid="entries-empty">No sets logged for this day yet.</p>}
      <ul className="entries" data-testid="entries" data-date={loaded ? props.date : ''}>
        {entries.map((r) => (
          <EntryRow key={r.id} row={r} label={`${CATEGORY_LABEL[r.category]} · ${locName(r.locationId)}${r.contested === true ? ' · contested' : r.contested === false ? ' · open' : ''}`}
            onDelete={async () => { await softDeleteShot(db, r.id); setUndo({ id: r.id, label: locName(r.locationId) }); setTimeout(() => setUndo((u) => (u?.id === r.id ? null : u)), 10_000); }} />
        ))}
      </ul>
      {undo && (
        <div className="toast" role="status" data-testid="undo-toast">
          Set deleted ({undo.label}).
          <button type="button" onClick={async () => { await restoreShot(db, undo.id); setUndo(null); }}>Undo</button>
        </div>
      )}
    </section>
  );
}

function EntryRow(props: { row: ShotEntry; label: string; onDelete: () => void }) {
  const db = useDb();
  const { row } = props;
  const [m, setM] = useState(String(row.makes));
  const [a, setA] = useState(String(row.attempts));
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ m, a });
  latest.current = { m, a };

  useEffect(() => { setM(String(row.makes)); setA(String(row.attempts)); }, [row.makes, row.attempts]);

  const commit = async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const { m: mm, a: aa } = latest.current;
    if (mm === String(row.makes) && aa === String(row.attempts)) { setErr(null); return; }
    const v = validateCounts(mm, aa);
    if (!v.ok) { setErr(v.error); return; }
    setErr(null);
    try { await updateShot(db, row.id, { makes: mm, attempts: aa }); } catch (e) { setErr(friendlyMessage(e)); }
  };
  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(commit, 500);
  };
  useEffect(() => {
    const flush = () => { if (document.visibilityState === 'hidden' && timer.current) void commit(); };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => { document.removeEventListener('visibilitychange', flush); window.removeEventListener('pagehide', flush); };
  });

  const p = pct(row.makes, row.attempts);
  return (
    <li className="entry" data-testid="entry">
      <div className="entry-main">
        <div className="entry-label">{props.label}</div>
        <div className="entry-pct num" data-testid="entry-pct">{p === null ? '— No data' : formatPct(p)}</div>
      </div>
      <div className="entry-edit">
        <input aria-label="Makes" inputMode="numeric" value={m} onChange={(e) => { setM(e.target.value); schedule(); }} onBlur={commit} className="num" data-testid="entry-makes" />
        <span>/</span>
        <input aria-label="Attempts" inputMode="numeric" value={a} onChange={(e) => { setA(e.target.value); schedule(); }} onBlur={commit} className="num" data-testid="entry-attempts" />
        <button type="button" className="ghost" onClick={props.onDelete} aria-label="Delete set" data-testid="entry-delete">Delete</button>
      </div>
      {err && <p className="error" role="alert" data-testid="entry-error">{err} (not saved)</p>}
    </li>
  );
}
