import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { addDays, todayLocal, weekStartOf } from '../domain/dates';
import { CATEGORY_LABEL, type ShotEntry } from '../domain/types';
import { STAT_LABEL, derivedCompletion, hhmmToMinutes, minutesToHhmm, orderTree, validateStatValue, type Activity, type DrillEntry, type StatField, type WorkoutTemplate } from '../domain/workouts';
import { aggregate, pct } from '../domain/stats';
import { friendlyMessage } from '../db/errors';
import { softDeleteShot, updateShot, restoreShot } from '../db/repo/shots';
import {
  addActivity, addDrillEntry, moveDrillEntry, scheduleTemplate, setActivityDeleted, setActivityStatus, setDrillCompleted,
  setDrillEntryDeleted, updateActivity, updateDrillEntry, workoutTables,
} from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, Sheet, Toast } from './kit';
import { NodeSheet } from './WorkoutBuilder';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ScheduleScreen(props: { date: string; setDate: (d: string) => void; go: (r: string) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const ws = weekStartOf(props.date);
  const week = useLiveQuery(() => tb.activities.where('weekStart').equals(ws).filter((a) => !a.deletedAt).toArray(), [ws], [] as Activity[]);
  const day = week.filter((a) => a.date === props.date).sort((a, b) => (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999) || a.sortOrder - b.sortOrder);
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  return (
    <section className="screen" aria-labelledby="sched-h">
      <h1 id="sched-h">Schedule</h1>
      <div className="weeknav">
        <button type="button" className="icon" aria-label="Previous week" onClick={() => props.setDate(addDays(props.date, -7))} data-testid="week-prev">‹</button>
        <input type="date" value={props.date} onChange={(e) => e.target.value && props.setDate(e.target.value)} aria-label="Date" data-testid="sched-day" />
        <button type="button" className="icon" aria-label="Next week" onClick={() => props.setDate(addDays(props.date, 7))} data-testid="week-next">›</button>
        <button type="button" className="ghost sm" onClick={() => props.setDate(todayLocal())}>Today</button>
      </div>
      <div className="days" role="tablist" aria-label="Days">
        {DOW.map((d, i) => {
          const date = addDays(ws, i);
          const n = week.filter((a) => a.date === date).length;
          return (
            <button key={d} type="button" role="tab" aria-selected={date === props.date} className={`${date === props.date ? 'on' : ''} ${date === todayLocal() ? 'today' : ''}`} onClick={() => props.setDate(date)} data-testid={`day-${date}`}>
              <span>{d}</span><b>{date.slice(8)}</b>{n > 0 && <i className="dot" aria-label={`${n} planned`} />}
            </button>
          );
        })}
      </div>
      {day.length === 0 && <EmptyState title="Nothing planned" body="Add a workout from your library or any other activity." testId="day-empty" />}
      <ul className="plain" data-testid="day-list">
        {day.map((a) => <ActivityCard key={a.id} a={a} go={props.go} onDeleted={() => setToast({ text: `Removed “${a.title}”`, undo: () => void setActivityDeleted(db, a.id, false) })} />)}
      </ul>
      <button type="button" className="primary" onClick={() => setAdding(true)} data-testid="day-add">+ Add to {props.date}</button>
      {adding && <AddSheet date={props.date} onClose={() => setAdding(false)} go={props.go} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast(null); }} testId="sched-toast" />}
    </section>
  );
}

function AddSheet(props: { date: string; onClose: () => void; go: (r: string) => void }) {
  const db = useDb();
  const templates = useLiveQuery(() => workoutTables(db).templates.orderBy('name').filter((t) => !t.deletedAt).toArray(), [], [] as WorkoutTemplate[]);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [dur, setDur] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const parse = () => {
    const start = time ? hhmmToMinutes(time) : null;
    const d = dur.trim() ? Number(dur) : null;
    if (dur.trim() && (!/^\d+$/.test(dur.trim()) || d! < 1 || d! > 1440)) throw new Error('Duration must be 1–1440 minutes.');
    return { start, d };
  };
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); props.onClose(); } catch (e) { setErr(e instanceof Error && !('kind' in e) ? e.message : friendlyMessage(e)); } };
  return (
    <Sheet title={`Add to ${props.date}`} onClose={props.onClose} testId="add-sheet">
      <div className="row2">
        <label className="field"><span>Start (optional)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label className="field"><span>Minutes</span><input inputMode="numeric" value={dur} onChange={(e) => setDur(e.target.value)} /></label>
      </div>
      <h3>Workout</h3>
      {templates.length === 0 && <p className="muted">No workouts yet. <button type="button" className="ghost" onClick={() => { props.onClose(); props.go('/train'); }}>Build one in Train</button></p>}
      <ul className="plain">
        {templates.map((t) => (
          <li key={t.id}><button type="button" className="secondary wide" data-testid="add-template" onClick={() => run(async () => { const p = parse(); await scheduleTemplate(db, { templateId: t.id, date: props.date, plannedStartMin: p.start, plannedDurationMin: p.d }); })}>{t.name}</button></li>
        ))}
      </ul>
      <h3>Other activity</h3>
      <label className="field"><span>Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Team practice, school, rest…" data-testid="add-activity-title" /></label>
      <button type="button" className="secondary" data-testid="add-activity-save" onClick={() => run(async () => { const p = parse(); await addActivity(db, { title, typeId: 'custom', date: props.date, plannedStartMin: p.start, plannedDurationMin: p.d }); })}>Add activity</button>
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
  return (
    <li className={`card act ${a.status}`} data-testid="activity">
      <div className="act-head">
        <button type="button" className="check" role="checkbox" aria-checked={a.status === 'completed'} aria-label={`Mark ${a.title} done`}
          onClick={() => void setActivityStatus(db, a.id, a.status === 'completed' ? 'planned' : 'completed')} data-testid="activity-check">{a.status === 'completed' ? '✓' : ''}</button>
        <button type="button" className="node-main" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="activity-open">
          <b>{a.title}</b>
          <span className="muted">{a.plannedStartMin !== null ? minutesToHhmm(a.plannedStartMin) : 'Any time'}{a.plannedDurationMin ? ` · ${a.plannedDurationMin} min` : ''}{a.status === 'skipped' ? ' · skipped' : ''}{a.rescheduledFromDate ? ` · moved from ${a.rescheduledFromDate}` : ''}</span>
        </button>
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
  const live = entries.filter((e) => !e.deletedAt);
  const tree = orderTree(live, (e) => e.id, (e) => e.parentId);
  const [editId, setEditId] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);
  const [shotsFor, setShotsFor] = useState<string | null>(null);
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
          return (
            <li key={e.id} className={`node d${depth}`} data-testid={depth ? 'inst-subdrill' : 'inst-drill'}>
              <div className="act-head">
                <button type="button" className="check" role="checkbox" aria-checked={comp.completed} aria-label={`Mark ${e.name} done`} disabled={kids.length > 0}
                  onClick={() => run(() => setDrillCompleted(db, e.id, !e.completed))} data-testid="inst-check">{comp.completed ? '✓' : kids.length ? `${comp.done}/${comp.total}` : ''}</button>
                <button type="button" className="node-main" onClick={() => setEditId(e.id)} data-testid="inst-edit">
                  <b>{e.name}</b>
                  <span className="muted">
                    {e.defaultCategory ? `${CATEGORY_LABEL[e.defaultCategory]} · ${e.targetAttempts}/spot` : 'Check-off'}
                    {agg.attempts > 0 ? ` · ${agg.makes}/${agg.attempts} (${Math.round((pct(agg.makes, agg.attempts) ?? 0) * 100)}%)` : ''}
                  </span>
                </button>
              </div>
              {(e.statFields?.length ?? 0) > 0 && <StatInputs entry={e} />}
              <div className="row-actions">
                {e.defaultCategory && <button type="button" className="primary sm" onClick={() => props.go(`/track/${e.id}`)} data-testid="inst-track">Track shots</button>}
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
      {editing && (
        <NodeSheet title="Edit drill (this day only)" node={{ name: editing.name, category: editing.defaultCategory, setSize: editing.targetAttempts, statFields: editing.statFields, notes: editing.notes }}
          onClose={() => setEditId(null)}
          onSave={(p) => updateDrillEntry(db, editing.id, { name: p.name, defaultCategory: p.category ?? null, targetAttempts: p.setSize, statFields: p.statFields, notes: p.notes }).then(() => undefined)} />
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
