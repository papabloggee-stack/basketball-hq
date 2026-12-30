import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { countsAsDone, fmtVolume, parseReps, parseWeight, setsText, setVolume, type LiftSet } from '../domain/lifts';
import { firstReps, fmtKg, liftTargetText, type DrillEntry, type Workout } from '../domain/workouts';
import { pickAfterIndex } from '../domain/resume';
import { friendlyMessage } from '../db/errors';
import { addLiftSet, liveSetsFor, setLiftSetDeleted, updateLiftSet } from '../db/repo/lifts';
import { setDrillCompleted, workoutTables } from '../db/repo/workouts';
import { shortDate } from '../share/summary';
import { useDb } from './context';
import { liveLeaves, routeForEntry } from './homeData';
import { CategoryIcon } from './categoryIcons';
import { Check, Plus, Share2, Timer, X } from './icons';
import { Toast } from './kit';
import { buzz, HAPTICS, useSettings } from './settingsHooks';

interface RowDefaults { reps: number | null; weightKg: number | null }

/** Rows to show: logged sets first (in order), then not-yet-logged rows up to the target (pure; unit-tested). */
export function liftRowsPlan(logged: number, targetSets: number, extra: number): { total: number; virtual: number } {
  const total = Math.max(logged, Math.max(0, targetSets + extra));
  return { total, virtual: total - logged };
}

/** Pre-fill for a new set: copy the previous set, else the target (reps "8-10" -> 8). */
export function prefillFor(prev: Pick<LiftSet, 'reps' | 'weightKg'> | null | undefined, target: DrillEntry['lift']): RowDefaults {
  if (prev) return { reps: prev.reps, weightKg: prev.weightKg };
  return { reps: firstReps(target?.reps), weightKg: typeof target?.weightKg === 'number' ? target.weightKg : null };
}

/**
 * Gym lift set logger (FSE-5). Each row: weight (kg, empty = bodyweight) · reps · tap-to-complete tick · remove.
 * Rows that are not logged yet are only drafts on screen (nothing is written until you type in them or tick them).
 */
export function LiftTracker(props: { drillEntryId: string; go?: (route: string, replace?: boolean) => void; onShareWorkout?: (workoutId: string) => void }) {
  const db = useDb();
  const settings = useSettings();
  const tb = workoutTables(db);
  const drill = useLiveQuery(() => tb.entries.get(props.drillEntryId), [props.drillEntryId]) as DrillEntry | undefined;
  const workout = useLiveQuery(() => (drill ? tb.workouts.get(drill.workoutId) : undefined), [drill?.workoutId]) as Workout | undefined;
  const siblings = useLiveQuery(() => (drill ? tb.entries.where('workoutId').equals(drill.workoutId).toArray() : []), [drill?.workoutId], [] as DrillEntry[]);
  const allMine = useLiveQuery(() => db.liftSets.where('drillEntryId').equals(props.drillEntryId).toArray(), [props.drillEntryId], [] as LiftSet[]);
  // Last time you did this exercise (another workout): shown as a hint for picking today's weight.
  const lastTime = useLiveQuery(async () => {
    if (!drill || !workout) return null;
    const nm = drill.name.trim().toLowerCase();
    const prev = (await db.liftSets.where('date').below(workout.date).toArray()).filter((s) => countsAsDone(s) && s.exercise.trim().toLowerCase() === nm);
    if (!prev.length) return null;
    const date = prev.reduce((m, s) => (s.date > m ? s.date : m), prev[0]!.date);
    return { date, sets: prev.filter((s) => s.date === date).sort((a, b) => a.setIndex - b.setIndex) };
  }, [drill?.name, workout?.date]);
  const sets = useMemo(() => liveSetsFor(allMine, props.drillEntryId), [allMine, props.drillEntryId]);
  const [extra, setExtra] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [restSec, setRestSec] = useState<number>(0);
  const [restRunning, setRestRunning] = useState(false);
  useEffect(() => {
    if (!restRunning || restSec <= 0) return;
    const t = setTimeout(() => {
      if (restSec <= 1) { setRestSec(0); setRestRunning(false); buzz(settings.vibration, HAPTICS.setComplete); }
      else setRestSec((x) => x - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [restRunning, restSec, settings.vibration]);
  const toggleRest = () => { if (restRunning) setRestRunning(false); else if (restSec > 0) setRestRunning(true); else { setRestSec(90); setRestRunning(true); } };
  const restLabel = `${String(Math.floor((restSec || 90) / 60)).padStart(2, '0')}:${String((restSec || 90) % 60).padStart(2, '0')}`;
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const nextDrill = useMemo(() => {
    if (!drill) return null;
    const leaves = liveLeaves(siblings);
    const i = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
    return i < 0 ? null : leaves[i]!;
  }, [siblings, drill]);
  useEffect(() => setExtra(0), [props.drillEntryId]);

  if (drill === undefined) return <p className="meta screen">Loading…</p>;
  if (!drill) return <p className="meta screen">Drill not found.</p>;
  const target = drill.lift ?? null;
  const plan = liftRowsPlan(sets.length, target?.sets ?? 3, extra);
  const done = sets.filter(countsAsDone);
  const reps = done.reduce((n, s) => n + (s.reps ?? 0), 0);
  const volume = done.reduce((n, s) => n + setVolume(s), 0);
  const run = async <T,>(f: () => Promise<T>): Promise<T | undefined> => { setErr(null); try { return await f(); } catch (e) { setErr(friendlyMessage(e)); return undefined; } };

  async function doneNext() {
    if (!drill) return;
    setErr(null);
    try {
      await setDrillCompleted(db, drill.id, true);
      const leaves = liveLeaves(await tb.entries.where('workoutId').equals(drill.workoutId).toArray());
      const i = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
      if (!props.go) return;
      if (i < 0) props.go('/', true);
      else props.go(routeForEntry(leaves[i]), true);
    } catch (e) { setErr(friendlyMessage(e)); }
  }
  const removeSet = async (s: LiftSet | null) => {
    setExtra((x) => x - 1);
    if (!s) return;
    await run(async () => {
      await setLiftSetDeleted(db, s.id, true);
      setToast({ text: `Set removed`, undo: () => { setExtra((x) => x + 1); void setLiftSetDeleted(db, s.id, false); } });
    });
  };

  const rows: { set: LiftSet | null; defaults: RowDefaults; key: string }[] = [];
  sets.forEach((s) => rows.push({ set: s, defaults: { reps: s.reps, weightKg: s.weightKg }, key: s.id }));
  for (let i = 0; i < plan.virtual; i++) rows.push({ set: null, defaults: prefillFor(sets.at(-1), target), key: `v${sets.length + i}` });

  return (
    <section className="screen tracker lift-tracker" aria-labelledby="lift-h" data-testid="lift-tracker">
      <div className="card tracker-card">
        <div className="overline-row">
          <span className="overline lift-overline"><CategoryIcon category="gym" size={18} /> Gym lift</span>
          {target && <span className="chip" data-testid="lift-target">Target {liftTargetText(target)}</span>}
          <button type="button" className={`v3-pill ${restRunning ? 'ember' : ''}`} style={{ cursor: 'pointer' }} onClick={toggleRest} data-testid="lift-rest-timer">
            <Timer size={13} aria-hidden="true" /> <span className="v3-mono">{restLabel}</span>
          </button>
        </div>
        <h1 id="lift-h" className="tracker-title" data-testid="tracker-title">{drill.name}</h1>
        <p className="muted">{workout?.title ?? ''}{workout ? ` · ${workout.date}` : ''}</p>
        {drill.notes && <p className="note-preview">{drill.notes}</p>}
        {lastTime && <p className="meta last-time" data-testid="lift-last-time">Last time ({shortDate(lastTime.date)}): {setsText(lastTime.sets)}</p>}
        <div className="tiles desk-only" data-testid="lift-summary">
          <div className="tile"><span className="stat-label">Sets done</span><b className="num" data-testid="lift-sum-sets">{done.length}{target ? <small>/{target.sets}</small> : null}</b></div>
          <div className="tile"><span className="stat-label">Reps</span><b className="num" data-testid="lift-sum-reps">{reps}</b></div>
          <div className="tile"><span className="stat-label">Volume</span><b className="num vol" data-testid="lift-sum-volume">{fmtVolume(volume)}</b></div>
        </div>
        <p className="lift-summary-line compact-only" data-testid="lift-summary-compact">
          <b className="num" data-testid="lift-sum-sets-compact">{done.length}{target ? `/${target.sets}` : ''}</b> sets · <b className="num" data-testid="lift-sum-reps-compact">{reps}</b> reps · <b className="num" data-testid="lift-sum-volume-compact">{fmtVolume(volume)}</b>
        </p>
      </div>

      <div className="card">
        <div className="lift-head" aria-hidden="true"><span>Set</span><span>kg</span><span>Reps</span><span>Done</span><span /></div>
        <ol className="plain lift-rows" data-testid="lift-rows">
          {rows.map((r, i) => (
            <SetRow key={r.key} index={i + 1} set={r.set} defaults={r.defaults} drillEntryId={drill.id} vibration={settings.vibration}
              onError={setErr} onRemove={() => void removeSet(r.set)} />
          ))}
        </ol>
        <button type="button" className="btn dashed wide" onClick={() => setExtra((x) => x + 1)} data-testid="lift-add-set"><Plus size={20} aria-hidden="true" /> Add set</button>
        <p className="meta">Empty kg = bodyweight (BW). Only ticked sets count in Stats. Shooting % never includes lifts.</p>
      </div>

      {workout && workout.status === 'completed' && props.onShareWorkout && (
        <button type="button" className="btn secondary wide share-entry" onClick={() => props.onShareWorkout!(workout.id)} data-testid="share-apex-workout"><Share2 size={20} aria-hidden="true" /> Share this workout with APEX</button>
      )}
      {err && <div className="banner danger" role="alert" data-testid="tracker-error">{err}</div>}

      <div className="quickbar lift-bar" data-testid="quickbar">
        <div className={`qb-row4 ${drill.completed ? 'has-untick' : ''}`}>
          <button type="button" className="done-next" onClick={() => void doneNext()} data-testid="drill-done-next">
            <Check size={22} aria-hidden="true" /> <span>{nextDrill ? <>Done with this drill → <b>{nextDrill.name}</b></> : 'Done with this drill · finish'}</span>
          </button>
          {drill.completed && <button type="button" className="ghost" onClick={() => void run(() => setDrillCompleted(db, drill.id, false))} data-testid="drill-untick">Untick</button>}
        </div>
      </div>
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast(null); }} testId="lift-toast" />}
    </section>
  );
}

function SetRow(props: { index: number; set: LiftSet | null; defaults: RowDefaults; drillEntryId: string; vibration: boolean; onError: (e: string | null) => void; onRemove: () => void }) {
  const db = useDb();
  const s = props.set;
  const [w, setW] = useState(props.defaults.weightKg === null ? '' : fmtKg(props.defaults.weightKg));
  const [r, setR] = useState(props.defaults.reps === null ? '' : String(props.defaults.reps));
  const [dirty, setDirty] = useState(false);
  // A draft row follows the pre-fill (previous set) until you type in it.
  useEffect(() => {
    if (s || dirty) return;
    setW(props.defaults.weightKg === null ? '' : fmtKg(props.defaults.weightKg));
    setR(props.defaults.reps === null ? '' : String(props.defaults.reps));
  }, [props.defaults.reps, props.defaults.weightKg]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep inputs in step with the stored row (e.g. after Undo), unless you are typing.
  useEffect(() => {
    if (!s) return;
    setW(s.weightKg === null ? '' : fmtKg(s.weightKg));
    setR(s.reps === null ? '' : String(s.reps));
  }, [s?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const parse = (wText = w) => {
    const rw = parseWeight(wText), rr = parseReps(r);
    if (!rw.ok) { props.onError(rw.error); return null; }
    if (!rr.ok) { props.onError(rr.error); return null; }
    return { weightKg: rw.value, reps: rr.value };
  };
  // Writes for one row run one after another (typing then tapping the tick fires blur + click together on a phone:
  // the tick must still win, and a draft row must be created only once).
  const chain = useRef<Promise<void>>(Promise.resolve());
  const row = useRef<LiftSet | null>(s);
  useEffect(() => { if (s) row.current = s; }, [s]);
  const commit = (done?: boolean, wText = w) => {
    const v = parse(wText);
    if (!v) return Promise.resolve();
    chain.current = chain.current.then(async () => {
      const cur = row.current;
      const nextDone = done ?? cur?.done ?? false;
      if (nextDone && !(v.reps && v.reps > 0)) { props.onError('Enter the reps before ticking the set.'); return; }
      props.onError(null);
      if (cur && cur.reps === v.reps && cur.weightKg === v.weightKg && cur.done === nextDone) return;
      if (!cur && !nextDone && (!v.reps || (v.reps === props.defaults.reps && v.weightKg === props.defaults.weightKg))) return; // untouched / empty draft: write nothing
      try {
        if (cur) row.current = await updateLiftSet(db, cur.id, { ...v, done: nextDone });
        else row.current = await addLiftSet(db, { drillEntryId: props.drillEntryId, ...v, done: nextDone });
      } catch (e) { props.onError(friendlyMessage(e)); }
    });
    return chain.current;
  };
  const isDone = !!s?.done;
  const bw = w.trim() === '' || /^0([.,]0*)?$/.test(w.trim());
  return (
    <li className={`lift-row ${isDone ? 'done' : ''} ${s ? '' : 'draft'}`} data-testid="lift-row" data-done={isDone ? 'true' : 'false'} data-logged={s ? 'true' : 'false'}>
      <span className="set-no num">{props.index}</span>
      <span className="w-cell">
        <input inputMode="decimal" aria-label={`Set ${props.index} weight in kg`} value={w} placeholder="BW" onChange={(e) => { setDirty(true); setW(e.target.value); }} onBlur={() => void commit()} data-testid="lift-weight" />
        <button type="button" className={`bw ${bw ? 'on' : ''}`} aria-pressed={bw} aria-label={`Set ${props.index}: bodyweight`} onClick={() => { setDirty(true); setW(''); if (s) void commit(undefined, ''); }} data-testid="lift-bw">BW</button>
      </span>
      <input inputMode="numeric" aria-label={`Set ${props.index} reps`} value={r} placeholder="–" onChange={(e) => { setDirty(true); setR(e.target.value); }} onBlur={() => void commit()} data-testid="lift-reps" />
      <button type="button" className={`set-check ${isDone ? 'on' : ''}`} role="checkbox" aria-checked={isDone} aria-label={`Set ${props.index} done`}
        onClick={() => { buzz(props.vibration); void commit(!isDone); }} data-testid="lift-check"><Check size={22} aria-hidden="true" /></button>
      <button type="button" className="icon-btn set-del" aria-label={`Remove set ${props.index}`} onClick={props.onRemove} data-testid="lift-remove"><X size={20} aria-hidden="true" /></button>
    </li>
  );
}
