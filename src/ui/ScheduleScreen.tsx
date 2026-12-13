import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { addDays, isoWeekNumber, todayLocal, weekStartOf } from '../domain/dates';
import { CATEGORY_LABEL, type ShotEntry } from '../domain/types';
import { STAT_LABEL, clockRange, derivedCompletion, findOverlaps, groupOf, hhmmToMinutes, inferWorkoutCategory, kindOf, liftTargetText, minutesToHhmm, orderTree, validateStatValue, type Activity, type DrillEntry, type StatField, type Workout, type WorkoutTemplate } from '../domain/workouts';
import { countsAsDone, setsText, type LiftSet } from '../domain/lifts';
import { CategoryIcon, CategoryTile } from './categoryIcons';
import { aggregate } from '../domain/stats';
import { friendlyMessage } from '../db/errors';
import { softDeleteShot, updateShot, restoreShot } from '../db/repo/shots';
import {
  addActivity, addDrillEntry, moveDrillEntry, setActivityDeleted, setActivityStatus, setDrillCompleted,
  setDrillEntryDeleted, updateActivity, updateDrillEntry, workoutTables,
} from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, Sheet, Toast } from './kit';
import { NodeSheet } from './WorkoutBuilder';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Minus, Pencil, Plus, Target, Trash2, TriangleAlert } from './icons';
import { AddToScheduleSheet } from './AddToSchedule';
import { Glyph } from './perf';
import { spotState } from '../domain/court';
import { useSettings } from './settingsHooks';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ScheduleScreen(props: { date: string; setDate: (d: string) => void; go: (r: string) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const ws = weekStartOf(props.date);
  const week = useLiveQuery(() => tb.activities.where('weekStart').equals(ws).filter((a) => !a.deletedAt).toArray(), [ws], [] as Activity[]);
  const day = week.filter((a) => a.date === props.date).sort((a, b) => (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999) || a.sortOrder - b.sortOrder);
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  const dayList = week.filter((a) => a.date === props.date);
  const doneN = dayList.filter((a) => a.status === 'completed').length;
  const planned = dayList.reduce((n, a) => n + (a.plannedDurationMin ?? 0), 0);
  const fmtD = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', o);
  const we = addDays(ws, 6);
  const thisWeek = weekStartOf(todayLocal()) === ws;
  const weekTitle = `${fmtD(ws, { day: 'numeric', ...(ws.slice(5, 7) !== we.slice(5, 7) ? { month: 'short' } : {}) })} – ${fmtD(we, { day: 'numeric', month: 'short' })}`.toUpperCase();
  return (
    <section className="screen" aria-label="Schedule">
      <div className="weekbar">
        <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => props.setDate(addDays(props.date, -7))} data-testid="week-prev"><ChevronLeft size={24} /></button>
        <label className="week-title">
          <b>{weekTitle}</b>
          <small className="meta">{thisWeek ? 'This week' : ws < weekStartOf(todayLocal()) ? 'Past week' : 'Upcoming'} · Week {isoWeekNumber(ws)}</small>
          <input type="date" className="week-date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} aria-label="Pick a date" data-testid="sched-day" />
        </label>
        <button type="button" className="icon-btn" aria-label="Next week" onClick={() => props.setDate(addDays(props.date, 7))} data-testid="week-next"><ChevronRight size={24} /></button>
      </div>
      {props.date !== todayLocal() && <div className="center"><button type="button" className="chip-btn" onClick={() => props.setDate(todayLocal())} data-testid="jump-today">Today</button></div>}
      <div className="daytabs" role="tablist" aria-label="Days">
        {DOW.map((d, i) => {
          const date = addDays(ws, i);
          const acts = week.filter((a) => a.date === date);
          return (
            <button key={d} type="button" role="tab" aria-selected={date === props.date} className={`${date === props.date ? 'on' : ''} ${date === todayLocal() ? 'today' : ''}`} onClick={() => props.setDate(date)} data-testid={`day-${date}`}
              aria-label={`${d} ${Number(date.slice(8))}, ${acts.length} planned`}>
              <small>{d.toUpperCase()}</small><b className="num">{Number(date.slice(8))}</b>
              <span className="dots">{acts.slice(0, 4).map((a) => <i key={a.id} className={a.status === 'completed' ? 'f' : ''} />)}</span>
            </button>
          );
        })}
      </div>
      {ws < weekStartOf(todayLocal()) && <p className="quiet-banner">Past week. Edits are kept in history.</p>}
      <div className="day-head">
        <div><h2>{fmtD(props.date, { weekday: 'long', day: 'numeric', month: 'short' }).toUpperCase()}</h2>
          <small className="meta">{dayList.length ? `${doneN} of ${dayList.length} done${planned ? ` · ${Math.floor(planned / 60) ? `${Math.floor(planned / 60)} h ` : ''}${planned % 60 ? `${planned % 60} m` : ''} planned` : ''}` : 'Nothing planned'}</small></div>
        <button type="button" className="btn secondary sm" onClick={() => setAdding(true)} data-testid="day-add"><Plus size={20} aria-hidden="true" /> Add</button>
      </div>
      {day.length === 0 && <EmptyState title="Nothing planned" body="Nothing is added automatically. Add a saved workout or any activity." testId="day-empty" />}
      <ul className="plain" data-testid="day-list">
        {day.map((a) => <ActivityCard key={a.id} a={a} go={props.go} onDeleted={() => setToast({ text: `Removed “${a.title}”`, undo: () => void setActivityDeleted(db, a.id, false) })} />)}
      </ul>
      <button type="button" className="btn dashed wide" onClick={() => setAdding(true)}><Plus size={20} aria-hidden="true" /> Add activity</button>
      {adding && <AddSheet date={props.date} onClose={() => setAdding(false)} go={props.go} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast(null); }} testId="sched-toast" />}
    </section>
  );
}

function AddSheet(props: { date: string; onClose: () => void; go: (r: string) => void }) {
  const db = useDb();
  const templates = useLiveQuery(() => workoutTables(db).templates.orderBy('name').filter((t) => !t.deletedAt).toArray(), [], [] as WorkoutTemplate[]);
  const [pick, setPick] = useState<WorkoutTemplate | null>(null);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [dur, setDur] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const dayActs = useLiveQuery(() => workoutTables(db).activities.where('date').equals(props.date).filter((a) => !a.deletedAt).toArray(), [props.date], [] as Activity[]);
  const start = time ? hhmmToMinutes(time) : null;
  const d = dur.trim() && /^\d+$/.test(dur.trim()) ? Number(dur) : null;
  const overlaps = findOverlaps(dayActs, start, d);
  const addAct = async () => {
    setErr(null);
    if (dur.trim() && (d === null || d < 1 || d > 1440)) { setErr('Duration must be 1–1440 minutes.'); return; }
    try { await addActivity(db, { title, typeId: 'custom', date: props.date, plannedStartMin: start, plannedDurationMin: d }); props.onClose(); } catch (e) { setErr(friendlyMessage(e)); }
  };
  if (pick) return <AddToScheduleSheet template={pick} initialDate={props.date} onClose={props.onClose} onDone={() => props.onClose()} />;
  return (
    <Sheet title={`Add to ${props.date}`} onClose={props.onClose} testId="add-sheet">
      <h3>Workout</h3>
      {templates.length === 0 && <p className="meta">No workouts yet. <button type="button" className="btn ghost inline" onClick={() => { props.onClose(); props.go('/train/workouts'); }}>Build one in Train</button></p>}
      <ul className="plain">
        {templates.map((t) => (
          <li key={t.id}><button type="button" className="btn secondary wide" data-testid="add-template" onClick={() => setPick(t)}>{t.name}</button></li>
        ))}
      </ul>
      <h3>Other activity</h3>
      <label className="field"><span>Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Team practice, school, rest…" data-testid="add-activity-title" /></label>
      <div className="row2">
        <label className="field"><span>Start (optional)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="add-activity-time" /></label>
        <label className="field"><span>Minutes</span><input inputMode="numeric" value={dur} onChange={(e) => setDur(e.target.value)} data-testid="add-activity-duration" /></label>
      </div>
      {overlaps.length > 0 && <div className="overlap-note" role="status" data-testid="overlap-warning"><TriangleAlert size={20} aria-hidden="true" /><span>Overlaps {overlaps.map((o) => `${o.title} (${clockRange(o.plannedStartMin!, o.plannedDurationMin!)})`).join(', ')}</span></div>}
      <button type="button" className="btn secondary wide" data-testid="add-activity-save" onClick={addAct}>{overlaps.length ? 'Add anyway' : 'Add activity'}</button>
      {err && <p className="error" role="alert">{err}</p>}
    </Sheet>
  );
}

function ActivityCard(props: { a: Activity; go: (r: string) => void; onDeleted: () => void }) {
  const db = useDb();
  const { a } = props;
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const isWorkout = !!a.workoutId;
  const prog = useLiveQuery(async () => {
    if (!a.workoutId) return null;
    const es = (await workoutTables(db).entries.where('workoutId').equals(a.workoutId).toArray()).filter((e) => !e.deletedAt);
    const sh = (await db.shotEntries.where('workoutId').equals(a.workoutId).toArray()).filter((x) => !x.deletedAt);
    const w = (await workoutTables(db).workouts.get(a.workoutId)) as Workout | undefined;
    const top = es.filter((e) => !e.parentId);
    const done = top.filter((t) => { const k = es.filter((x) => x.parentId === t.id); return k.length ? k.every((x) => x.completed) : t.completed; }).length;
    return { done, total: top.length, agg: aggregate(sh), category: inferWorkoutCategory(w?.category, es) };
  }, [a.workoutId]);
  const partial = a.status === 'planned' && !!prog && (prog.done > 0 || prog.agg.attempts > 0);
  const status = a.status === 'completed' ? 'Completed' : a.status === 'skipped' ? 'Skipped' : partial ? `In progress${prog!.agg.attempts ? ` · ${Math.round((prog!.agg.makes / prog!.agg.attempts) * 100)}% · ${prog!.agg.makes}/${prog!.agg.attempts}` : ` · ${prog!.done} of ${prog!.total}`}` : 'Planned';
  return (
    <li className={`card act ${a.status} ${isWorkout ? 'cat-basketball' : 'cat-other'}`} data-testid="activity">
      <div className="act-head">
        <button type="button" className="act-main" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="activity-open">
          {prog && <CategoryTile category={prog.category} size="sm" testId="activity-cat" />}
          <span className="act-time"><b className="num">{a.plannedStartMin !== null ? minutesToHhmm(a.plannedStartMin) : '—'}</b><small className="meta">{a.plannedDurationMin ? (a.plannedDurationMin >= 60 ? `${Math.floor(a.plannedDurationMin / 60)} h${a.plannedDurationMin % 60 ? ` ${a.plannedDurationMin % 60} m` : ''}` : `${a.plannedDurationMin} min`) : 'any time'}</small></span>
          <span className="act-title"><b>{a.title}</b><small className={partial ? 'accent' : 'meta'}>{status}{a.rescheduledFromDate ? ` · moved from ${a.rescheduledFromDate}` : ''}</small></span>
          <ChevronDown size={20} className={`chev ${open ? 'up' : ''}`} aria-hidden="true" />
        </button>
        <button type="button" className={`cbox ${a.status === 'completed' ? 'done' : partial ? 'partial' : ''}`} role="checkbox" aria-checked={a.status === 'completed' ? 'true' : partial ? 'mixed' : 'false'} aria-label={`Mark ${a.title} done`}
          onClick={() => void setActivityStatus(db, a.id, a.status === 'completed' ? 'planned' : 'completed')} data-testid="activity-check"><i>{a.status === 'completed' ? <Check size={18} /> : partial ? <Minus size={18} /> : null}</i></button>
      </div>
      {open && (
        <>
          <div className="row-actions">
            <button type="button" className="secondary" onClick={() => setEdit(true)} data-testid="activity-edit">Edit / move</button>
            <button type="button" className="ghost" onClick={() => void setActivityStatus(db, a.id, a.status === 'skipped' ? 'planned' : 'skipped')}>{a.status === 'skipped' ? 'Un-skip' : 'Skip'}</button>
            <button type="button" className="ghost danger-text" onClick={() => setDel(true)} data-testid="activity-delete">Remove</button>
          </div>
          {a.workoutId && <WorkoutInstance workoutId={a.workoutId} go={props.go} />}
        </>
      )}
      {edit && <ActivityEditSheet a={a} onClose={() => setEdit(false)} />}
      {del && <Confirm title={`Remove “${a.title}”?`} body="It disappears from this day. Shots already logged stay in your stats. You can undo right after." action="Remove"
        onCancel={() => setDel(false)} onConfirm={async () => { setDel(false); await setActivityDeleted(db, a.id, true); props.onDeleted(); }} />}
    </li>
  );
}

function ActivityEditSheet(props: { a: Activity; onClose: () => void }) {
  const db = useDb();
  const [title, setTitle] = useState(props.a.title);
  const [date, setDate] = useState(props.a.date);
  const [time, setTime] = useState(props.a.plannedStartMin !== null ? minutesToHhmm(props.a.plannedStartMin) : '');
  const [dur, setDur] = useState(props.a.plannedDurationMin?.toString() ?? '');
  const [notes, setNotes] = useState(props.a.notes);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Sheet title="Edit activity" onClose={props.onClose} testId="activity-sheet">
      <label className="field"><span>Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} data-testid="act-title" /></label>
      <label className="field"><span>Date (moving a workout moves its logged shots too)</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="act-date" /></label>
      <div className="row2">
        <label className="field"><span>Start</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label className="field"><span>Minutes</span><input inputMode="numeric" value={dur} onChange={(e) => setDur(e.target.value)} data-testid="act-dur" /></label>
      </div>
      <label className="field"><span>Notes</span><input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      {err && <p className="error" role="alert" data-testid="act-error">{err}</p>}
      <button type="button" className="primary" data-testid="act-save" onClick={async () => {
        setErr(null);
        if (dur.trim() && !/^\d+$/.test(dur.trim())) { setErr('Duration must be a whole number of minutes.'); return; }
        try {
          await updateActivity(db, props.a.id, { title, date, notes, plannedStartMin: time ? hhmmToMinutes(time) : null, plannedDurationMin: dur.trim() ? Number(dur) : null });
          props.onClose();
        } catch (e) { setErr(friendlyMessage(e)); }
      }}>Save</button>
    </Sheet>
  );
}

/** A scheduled (or past) workout: every drill, sub-drill, stat and logged shot is editable here. */
export function WorkoutInstance(props: { workoutId: string; go: (r: string) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const entries = useLiveQuery(() => tb.entries.where('workoutId').equals(props.workoutId).toArray(), [props.workoutId], [] as DrillEntry[]);
  const shots = useLiveQuery(() => db.shotEntries.where('workoutId').equals(props.workoutId).filter((s) => !s.deletedAt).toArray(), [props.workoutId], [] as ShotEntry[]);
  const lifts = useLiveQuery(() => db.liftSets.where('workoutId').equals(props.workoutId).filter((s) => !s.deletedAt).toArray(), [props.workoutId], [] as LiftSet[]);
  const live = entries.filter((e) => !e.deletedAt);
  const tree = orderTree(live, (e) => e.id, (e) => e.parentId);
  const [editId, setEditId] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);
  const [shotsFor, setShotsFor] = useState<string | null>(null);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(friendlyMessage(e)); } };
  const editing = live.find((e) => e.id === editId);
  const deleting = live.find((e) => e.id === delId);

  return (
    <div className="instance" data-testid="workout-instance">
      {err && <p className="error" role="alert">{err}</p>}
      <ol className="plain tree">
        {tree.map(({ item: e, depth }) => {
          const kids = live.filter((k) => k.parentId === e.id);
          const comp = derivedCompletion(e, live);
          const mine = shots.filter((s) => s.drillEntryId === e.id);
          const agg = aggregate(mine);
          const sib = live.filter((s) => s.parentId === e.parentId).sort((x, y) => x.sortOrder - y.sortOrder);
          const i = sib.findIndex((s) => s.id === e.id);
          const kind = kindOf(e);
          const doneSets = kind === 'lift' ? lifts.filter((l) => l.drillEntryId === e.id && countsAsDone(l)).sort((x, y) => x.setIndex - y.setIndex) : [];
          return (
            <li key={e.id} className={`node d${depth}`} data-testid={depth ? 'inst-subdrill' : 'inst-drill'}>
              <div className="drow">
                <button type="button" className={`cbox ${comp.completed ? 'done' : comp.done > 0 ? 'partial' : ''}`} role="checkbox" aria-checked={comp.completed ? 'true' : comp.done > 0 ? 'mixed' : 'false'} aria-label={`Mark ${e.name} done`} disabled={kids.length > 0}
                  onClick={() => run(() => setDrillCompleted(db, e.id, !e.completed))} data-testid="inst-check"><i>{comp.completed ? <Check size={18} /> : comp.done > 0 ? <Minus size={18} /> : null}</i></button>
                <button type="button" className="drow-main" onClick={() => setEditId(e.id)} data-testid="inst-edit">
                  <b><CategoryIcon category={groupOf(e)} size={16} className={`inline-cat c-${groupOf(e)}`} /> {e.name}</b>
                  <small className="meta">
                    {kids.length ? `${comp.done} of ${comp.total} done` : kind === 'lift' ? `Gym lift · ${liftTargetText(e.lift)}` : e.defaultCategory ? `${CATEGORY_LABEL[e.defaultCategory]} · ${e.targetAttempts}/spot` : e.targetMinutes ? `Timed · ${e.targetMinutes} min` : 'Check-off only'}
                    {e.statFields?.length ? ` · ${e.statFields.map((f) => `${STAT_LABEL[f]}${e.statValues?.[f] != null ? ` ${e.statValues[f]}` : ''}`).join(' · ')}` : ''}
                  </small>
                  {e.notes && <small className="note-preview">{e.notes}</small>}
                </button>
                {kind !== 'lift' && e.defaultCategory && <button type="button" className="btn primary sm compact-track compact-only" onClick={() => props.go(`/track/${e.id}`)} data-testid="inst-track-inline">Track</button>}
                {kind === 'lift' && <button type="button" className="btn primary sm compact-track compact-only" onClick={() => props.go(`/track/${e.id}`)} data-testid="inst-track-lift-inline">Sets</button>}
                <button type="button" className="icon-btn row-menu compact-only" aria-label={`More actions for ${e.name}`} onClick={() => setRowMenu(e.id)} data-testid="inst-menu"><Ellipsis size={22} aria-hidden="true" /></button>
                {kind === 'lift' && (doneSets.length
                  ? <span className="res lift-res" data-testid="inst-lift-res"><b className="num">{doneSets.length} set{doneSets.length === 1 ? '' : 's'}</b><small className="num">{setsText(doneSets)}</small></span>
                  : <button type="button" className="btn outline sm" onClick={() => props.go(`/track/${e.id}`)} data-testid="inst-log"><Plus size={18} aria-hidden="true" /> Log</button>)}
                <ResultBlock agg={kids.length ? aggregate(shots.filter((s) => s.drillEntryId === e.id || kids.some((k) => k.id === s.drillEntryId))) : agg} category={e.defaultCategory}
                  onLog={e.defaultCategory ? () => props.go(`/track/${e.id}`) : undefined} />
              </div>
              {(e.statFields?.length ?? 0) > 0 && <StatInputs entry={e} />}
              <div className="row-actions desk-only">
                {e.defaultCategory && <button type="button" className="btn primary sm" onClick={() => props.go(`/track/${e.id}`)} data-testid="inst-track">Track shots</button>}
                {kind === 'lift' && <button type="button" className="btn primary sm" onClick={() => props.go(`/track/${e.id}`)} data-testid="inst-track-lift">Log sets</button>}
                {mine.length > 0 && <button type="button" className="ghost sm" onClick={() => setShotsFor(e.id)} data-testid="inst-shots">Edit shots</button>}
                <button type="button" className="icon" aria-label={`Move ${e.name} up`} disabled={i === 0} onClick={() => run(() => moveDrillEntry(db, e.id, -1))} data-testid="inst-up">↑</button>
                <button type="button" className="icon" aria-label={`Move ${e.name} down`} disabled={i === sib.length - 1} onClick={() => run(() => moveDrillEntry(db, e.id, 1))} data-testid="inst-down">↓</button>
                {!e.parentId && <button type="button" className="ghost sm" onClick={() => run(() => addDrillEntry(db, props.workoutId, { name: 'New sub-drill', parentId: e.id, category: e.defaultCategory, setSize: e.targetAttempts }))} data-testid="inst-add-sub">+ Sub</button>}
                <button type="button" className="icon danger-text" aria-label={`Delete ${e.name}`} onClick={() => setDelId(e.id)} data-testid="inst-del">✕</button>
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className="secondary" onClick={() => run(async () => { const n = await addDrillEntry(db, props.workoutId, { name: 'New drill', category: null }); setEditId(n.id); })} data-testid="inst-add">+ Add drill to this day</button>
      {rowMenu && (() => {
        const e = live.find((x) => x.id === rowMenu);
        if (!e) return null;
        const sib = live.filter((x) => x.parentId === e.parentId).sort((x, y) => x.sortOrder - y.sortOrder);
        const i = sib.findIndex((x) => x.id === e.id);
        const close = () => setRowMenu(null);
        return (
          <Sheet title={e.name} onClose={close} testId="inst-menu-sheet">
            <ul className="plain menu-list">
              {e.defaultCategory && <li><button type="button" className="list-row nav" onClick={() => { close(); props.go(`/track/${e.id}`); }} data-testid="inst-track"><Target size={20} /> <span className="grow"><b>Track shots</b></span></button></li>}
              {kindOf(e) === 'lift' && <li><button type="button" className="list-row nav" onClick={() => { close(); props.go(`/track/${e.id}`); }} data-testid="inst-track-lift"><Plus size={20} /> <span className="grow"><b>Log sets</b></span></button></li>}
              {shots.some((x) => x.drillEntryId === e.id) && <li><button type="button" className="list-row nav" onClick={() => { close(); setShotsFor(e.id); }} data-testid="inst-shots"><Pencil size={20} /> <span className="grow"><b>Edit shots</b></span></button></li>}
              <li><button type="button" className="list-row nav" onClick={() => { close(); setEditId(e.id); }}><Pencil size={20} /> <span className="grow"><b>Edit drill</b></span></button></li>
              <li><button type="button" className="list-row nav" disabled={i === 0} onClick={() => { close(); void run(() => moveDrillEntry(db, e.id, -1)); }} data-testid="inst-up"><ArrowUp size={20} /> <span className="grow"><b>Move up</b></span></button></li>
              <li><button type="button" className="list-row nav" disabled={i === sib.length - 1} onClick={() => { close(); void run(() => moveDrillEntry(db, e.id, 1)); }} data-testid="inst-down"><ArrowDown size={20} /> <span className="grow"><b>Move down</b></span></button></li>
              {!e.parentId && <li><button type="button" className="list-row nav" onClick={() => { close(); void run(() => addDrillEntry(db, props.workoutId, { name: 'New sub-drill', parentId: e.id, category: e.defaultCategory, setSize: e.targetAttempts })); }} data-testid="inst-add-sub"><Plus size={20} /> <span className="grow"><b>Add sub-drill</b></span></button></li>}
              <li><button type="button" className="list-row nav danger-text" onClick={() => { close(); setDelId(e.id); }} data-testid="inst-del"><Trash2 size={20} /> <span className="grow"><b>Delete</b></span><small className="meta">This day only · undo right after</small></button></li>
            </ul>
          </Sheet>
        );
      })()}
      {editing && (
        <NodeSheet title="Edit drill (this day only)" node={{ name: editing.name, category: editing.defaultCategory, setSize: editing.targetAttempts, statFields: editing.statFields, notes: editing.notes, kind: editing.kind, group: editing.group, lift: editing.lift, targetMinutes: editing.targetMinutes }}
          onClose={() => setEditId(null)}
          onSave={(p) => updateDrillEntry(db, editing.id, { name: p.name, defaultCategory: p.category ?? null, targetAttempts: p.setSize, statFields: p.statFields, notes: p.notes, kind: p.kind, group: p.group, lift: p.lift, targetMinutes: p.targetMinutes }).then(() => undefined)} />
      )}
      {deleting && (
        <Confirm title={`Delete “${deleting.name}”?`} action="Delete" body="Removed from this day only (with its sub-drills). Logged shots stay in your stats. You can undo right after."
          onCancel={() => setDelId(null)} onConfirm={() => { const d = deleting; setDelId(null); void run(async () => { await setDrillEntryDeleted(db, d.id, true); setToast({ text: `Deleted “${d.name}”`, undo: () => void setDrillEntryDeleted(db, d.id, false) }); }); }} />
      )}
      {shotsFor && <ShotsSheet rows={shots.filter((s) => s.drillEntryId === shotsFor)} onClose={() => setShotsFor(null)} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast(null); }} />}
    </div>
  );
}

function StatInputs(props: { entry: DrillEntry }) {
  const db = useDb();
  const [draft, setDraft] = useState<Partial<Record<StatField, string>>>({});
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stats-grid">
      {props.entry.statFields!.map((f) => {
        const saved = props.entry.statValues?.[f];
        const val = draft[f] ?? (saved == null ? '' : String(saved));
        return (
          <label key={f} className="field"><span>{STAT_LABEL[f]}</span>
            <input inputMode="numeric" value={val} data-testid={`stat-${f}`} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })}
              onBlur={async () => {
                const v = validateStatValue(f, val);
                if (!v.ok) { setErr(v.error); return; }
                setErr(null);
                try { await updateDrillEntry(db, props.entry.id, { statValues: { [f]: v.value } }); setDraft((d) => { const n = { ...d }; delete n[f]; return n; }); } catch (e) { setErr(friendlyMessage(e)); }
              }} />
          </label>
        );
      })}
      {err && <p className="error" role="alert" data-testid="stat-error">{err}</p>}
    </div>
  );
}

function ShotsSheet(props: { rows: ShotEntry[]; onClose: () => void }) {
  const db = useDb();
  const locs = useLiveQuery(() => db.shotLocations.toArray(), [], []);
  const [err, setErr] = useState<string | null>(null);
  const [undo, setUndo] = useState<ShotEntry | null>(null);
  return (
    <Sheet title="Logged shots" onClose={props.onClose} testId="shots-sheet">
      {props.rows.map((r) => <ShotRow key={r.id} r={r} label={locs.find((l) => l.id === r.locationId)?.name ?? CATEGORY_LABEL[r.category]} setErr={setErr}
        onDelete={async () => { await softDeleteShot(db, r.id); setUndo(r); }} />)}
      {err && <p className="error" role="alert" data-testid="shot-edit-error">{err}</p>}
      {undo && <Toast text="Entry deleted" actionLabel="Undo" onAction={() => { void restoreShot(db, undo.id); setUndo(null); }} />}
    </Sheet>
  );
}

function ShotRow(props: { r: ShotEntry; label: string; setErr: (s: string | null) => void; onDelete: () => void }) {
  const db = useDb();
  const [m, setM] = useState(String(props.r.makes));
  const [a, setA] = useState(String(props.r.attempts));
  return (
    <div className="shot-row" data-testid="shot-row">
      <span>{props.label}</span>
      <input inputMode="numeric" aria-label="Makes" value={m} onChange={(e) => setM(e.target.value)} data-testid="shot-makes" />
      <span>/</span>
      <input inputMode="numeric" aria-label="Attempts" value={a} onChange={(e) => setA(e.target.value)} data-testid="shot-attempts" />
      <button type="button" className="secondary sm" data-testid="shot-save" onClick={async () => { props.setErr(null); try { await updateShot(db, props.r.id, { makes: m, attempts: a }); } catch (e) { props.setErr(friendlyMessage(e)); } }}>Save</button>
      <button type="button" className="icon danger-text" aria-label="Delete entry" onClick={props.onDelete}>✕</button>
    </div>
  );
}

/** Result block (DESIGN-SPEC §6.9): % with glyph + colour and made/att, or a Log button when nothing is logged. */
function ResultBlock(props: { agg: ReturnType<typeof aggregate>; category: DrillEntry['defaultCategory']; onLog?: () => void }) {
  const st = useSettings();
  if (!props.category) return null;
  if (props.agg.attempts === 0) return props.onLog ? <button type="button" className="btn outline sm" onClick={props.onLog} data-testid="inst-log"><Plus size={18} aria-hidden="true" /> Log</button> : <span className="res nodata">—</span>;
  const s = spotState(props.category, props.agg, { smallSample: st.smallSampleThreshold, thresholds: st.perfThresholds });
  return (
    <span className={`res st-${s}`} data-state={s}>
      <b className="num">{s !== 'none' && s !== 'small' && <Glyph band={s} />}{Math.round((props.agg.pct ?? 0) * 100)}%</b>
      <small className="num">{props.agg.makes}/{props.agg.attempts}</small>
    </span>
  );
}
