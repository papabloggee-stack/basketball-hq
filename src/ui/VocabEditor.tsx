import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { CATEGORY_LABEL, SHOT_CATEGORIES, type ShotCategory, type ShotLocation, type ShotType } from '../domain/types';
import { friendlyMessage } from '../db/errors';
import { addLocation, addShotType, setVocabArchived, updateVocab } from '../db/repo/vocab';
import { useDb } from './context';

export function VocabEditor() {
  const db = useDb();
  const locations = useLiveQuery(() => db.shotLocations.orderBy('sortOrder').toArray(), [], [] as ShotLocation[]);
  const types = useLiveQuery(() => db.shotTypes.orderBy('sortOrder').toArray(), [], [] as ShotType[]);
  const [newLoc, setNewLoc] = useState('');
  const [newCat, setNewCat] = useState<ShotCategory>('three');
  const [newType, setNewType] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const pendingEdits = useRef(new Map<string, () => Promise<unknown>>());
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(friendlyMessage(e)); } };
  const num = (s: string) => (s.trim() === '' ? null : Number(s));

  // L24: Flush any edited names on unmount/close so blur-save is never missed.
  useEffect(() => {
    const map = pendingEdits.current;
    return () => {
      for (const fn of map.values()) void fn();
      map.clear();
    };
  }, []);

  return (
    <div className="card">
      <h2>Spots &amp; shot types</h2>
      <p className="muted">Defaults from APEX — all editable. Court position: x 0–100 (left→right sideline, shooter’s view), y 0–94 (baseline→half-court).</p>
      {err && <p className="error" role="alert">{err}</p>}
      <details>
        <summary>Spots ({locations.filter((l) => !l.deletedAt).length})</summary>
        <ul className="plain vocab">
          {locations.map((l) => (
            <li key={l.id} className={l.deletedAt ? 'archived' : ''}>
              <input
                aria-label="Spot name"
                defaultValue={l.name}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val !== l.name) pendingEdits.current.set(`loc:${l.id}`, () => updateVocab(db, 'shotLocations', l.id, { name: val }));
                  else pendingEdits.current.delete(`loc:${l.id}`);
                }}
                onBlur={(e) => {
                  pendingEdits.current.delete(`loc:${l.id}`);
                  if (e.target.value !== l.name) void run(() => updateVocab(db, 'shotLocations', l.id, { name: e.target.value }));
                }}
              />
              <select aria-label="Category" value={l.defaultCategory ?? ''} onChange={(e) => run(() => updateVocab(db, 'shotLocations', l.id, { defaultCategory: (e.target.value || null) as ShotCategory | null }))}>
                {SHOT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
              </select>
              <input aria-label="Court x" className="xs num" inputMode="decimal" defaultValue={l.courtX ?? ''} onBlur={(e) => run(() => updateVocab(db, 'shotLocations', l.id, { courtX: num(e.target.value) }))} />
              <input aria-label="Court y" className="xs num" inputMode="decimal" defaultValue={l.courtY ?? ''} onBlur={(e) => run(() => updateVocab(db, 'shotLocations', l.id, { courtY: num(e.target.value) }))} />
              <button type="button" className="ghost" onClick={() => run(() => setVocabArchived(db, 'shotLocations', l.id, !l.deletedAt))}>{l.deletedAt ? 'Unarchive' : 'Archive'}</button>
            </li>
          ))}
        </ul>
        <div className="row-add">
          <input placeholder="New spot name" value={newLoc} onChange={(e) => setNewLoc(e.target.value)} />
          <select value={newCat} onChange={(e) => setNewCat(e.target.value as ShotCategory)}>{SHOT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select>
          <button type="button" className="secondary" disabled={!newLoc.trim()} onClick={() => run(async () => { await addLocation(db, { name: newLoc, defaultCategory: newCat, courtX: 50, courtY: 47 }); setNewLoc(''); })}>Add spot</button>
        </div>
      </details>
      <details>
        <summary>Shot types ({types.filter((t) => !t.deletedAt).length})</summary>
        <ul className="plain vocab">
          {types.map((t) => (
            <li key={t.id} className={t.deletedAt ? 'archived' : ''}>
              <input
                aria-label="Shot type name"
                defaultValue={t.name}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val !== t.name) pendingEdits.current.set(`type:${t.id}`, () => updateVocab(db, 'shotTypes', t.id, { name: val }));
                  else pendingEdits.current.delete(`type:${t.id}`);
                }}
                onBlur={(e) => {
                  pendingEdits.current.delete(`type:${t.id}`);
                  if (e.target.value !== t.name) void run(() => updateVocab(db, 'shotTypes', t.id, { name: e.target.value }));
                }}
              />
              <button type="button" className="ghost" onClick={() => run(() => setVocabArchived(db, 'shotTypes', t.id, !t.deletedAt))}>{t.deletedAt ? 'Unarchive' : 'Archive'}</button>
            </li>
          ))}
        </ul>
        <div className="row-add">
          <input placeholder="New shot type" value={newType} onChange={(e) => setNewType(e.target.value)} />
          <button type="button" className="secondary" disabled={!newType.trim()} onClick={() => run(async () => { await addShotType(db, newType); setNewType(''); })}>Add shot type</button>
        </div>
      </details>
    </div>
  );
}
