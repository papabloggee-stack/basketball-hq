import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { todayLocal } from '../domain/dates';
import { CATEGORY_LABEL, SHOT_CATEGORIES, type ShotCategory } from '../domain/types';
import { STAT_FIELDS, STAT_LABEL, hhmmToMinutes, type Drill, type StatField, type WorkoutTemplate } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import { addDrill, createTemplate, duplicateTemplate, scheduleTemplate, setDrillDeleted, setTemplateDeleted, updateDrill, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, SetSizePicker, Sheet, Toast } from './kit';

export function TrainScreen(props: { go: (route: string) => void }) {
  const [tab, setTab] = useState<'workouts' | 'drills'>('workouts');
  return (
    <section className="screen" aria-labelledby="train-h">
      <h1 id="train-h">Train</h1>
      <div className="seg" role="tablist" aria-label="Train sections">
        <button type="button" role="tab" aria-selected={tab === 'workouts'} className={tab === 'workouts' ? 'on' : ''} onClick={() => setTab('workouts')} data-testid="train-workouts">Workouts</button>
        <button type="button" role="tab" aria-selected={tab === 'drills'} className={tab === 'drills' ? 'on' : ''} onClick={() => setTab('drills')} data-testid="train-drills">Drills</button>
      </div>
      <div className="card row-actions">
        <button type="button" className="secondary" onClick={() => props.go('/track')} data-testid="open-quick">Quick shooting session</button>
        <button type="button" className="secondary" onClick={() => props.go('/log')} data-testid="open-log">Manual entry &amp; corrections</button>
      </div>
      {tab === 'workouts' ? <WorkoutList go={props.go} /> : <DrillLibrary />}
    </section>
  );
}

function WorkoutList(props: { go: (r: string) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const templates = useLiveQuery(() => tb.templates.orderBy('name').filter((t) => !t.deletedAt).toArray(), [], [] as WorkoutTemplate[]);
  const [confirm, setConfirm] = useState<WorkoutTemplate | null>(null);
  const [schedule, setSchedule] = useState<WorkoutTemplate | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(friendlyMessage(e)); } };

  return (
    <>
      <button type="button" className="primary" data-testid="add-workout" onClick={() => run(async () => { const t = await createTemplate(db, 'New workout'); props.go(`/train/workout/${t.id}`); })}>+ Add workout</button>
      {err && <p className="error" role="alert">{err}</p>}
      {templates.length === 0 && <EmptyState title="No workouts yet" body="Build your own workouts from drills. Nothing is pre-filled." testId="workouts-empty" />}
      <ul className="plain" data-testid="workout-list">
        {templates.map((t) => {
          const top = t.nodes.filter((n) => !n.parentKey).length;
          return (
            <li key={t.id} className="card wcard" data-testid="workout-item">
              <div className="wcard-head">
                <div><h3>{t.name}</h3><p className="muted">{top} drill{top === 1 ? '' : 's'} · {t.nodes.length - top} sub-drills</p></div>
              </div>
              <div className="row-actions">
                <button type="button" className="primary sm" onClick={() => setSchedule(t)} data-testid="schedule-workout">Add to schedule</button>
                <button type="button" className="secondary" onClick={() => props.go(`/train/workout/${t.id}`)} data-testid="edit-workout">Edit</button>
                <button type="button" className="secondary" onClick={() => run(async () => { await duplicateTemplate(db, t.id); setToast({ text: `Duplicated “${t.name}”` }); })} data-testid="duplicate-workout">Duplicate</button>
                <button type="button" className="ghost danger-text" onClick={() => setConfirm(t)} data-testid="delete-workout">Delete</button>
              </div>
            </li>
          );
        })}
      </ul>
      {confirm && (
        <Confirm title={`Delete “${confirm.name}”?`} body="The workout is removed from your library. Workouts already on your schedule (past or future) are NOT changed. You can undo right after."
          action="Delete workout" onCancel={() => setConfirm(null)}
          onConfirm={() => run(async () => { const t = confirm; setConfirm(null); await setTemplateDeleted(db, t.id, true); setToast({ text: `Deleted “${t.name}”`, undo: () => void setTemplateDeleted(db, t.id, false) }); })} />
      )}
      {schedule && <ScheduleSheet template={schedule} onClose={() => setSchedule(null)} onDone={(date) => { setSchedule(null); setToast({ text: `Added to ${date}` }); }} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast(null); }} testId="train-toast" />}
    </>
  );
}

function ScheduleSheet(props: { template: WorkoutTemplate; onClose: () => void; onDone: (date: string) => void }) {
  const db = useDb();
  const [date, setDate] = useState(todayLocal());
  const [time, setTime] = useState('');
  const [dur, setDur] = useState('60');
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    const start = time ? hhmmToMinutes(time) : null;
    if (time && start === null) { setErr('Start time is not valid.'); return; }
    const d = dur.trim() ? Number(dur) : null;
    if (dur.trim() && (!/^\d+$/.test(dur.trim()) || d! < 1 || d! > 1440)) { setErr('Duration must be 1–1440 minutes.'); return; }
    try { await scheduleTemplate(db, { templateId: props.template.id, date, plannedStartMin: start, plannedDurationMin: d }); props.onDone(date); } catch (e) { setErr(friendlyMessage(e)); }
  }
  return (
    <Sheet title={`Add “${props.template.name}” to schedule`} onClose={props.onClose} testId="schedule-sheet">
      <label className="field"><span>Day (any week)</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="sched-date" /></label>
      <div className="row2">
        <label className="field"><span>Start time (optional)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="sched-time" /></label>
        <label className="field"><span>Duration (min)</span><input inputMode="numeric" value={dur} onChange={(e) => setDur(e.target.value)} data-testid="sched-duration" /></label>
      </div>
      <p className="muted">A copy of this workout goes on that day. Editing the workout later won’t change it.</p>
      {err && <p className="error" role="alert" data-testid="sched-error">{err}</p>}
      <button type="button" className="primary" onClick={save} data-testid="sched-save">Add to schedule</button>
    </Sheet>
  );
}

export function StatFieldPicker(props: { value: StatField[]; onChange: (v: StatField[]) => void; testId?: string }) {
  return (
    <div className="chips" aria-label="Extra stats" data-testid={props.testId}>
      {STAT_FIELDS.map((f) => {
        const on = props.value.includes(f);
        return (
          <button key={f} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => props.onChange(on ? props.value.filter((x) => x !== f) : [...props.value, f])} data-testid={props.testId ? `${props.testId}-${f}` : undefined}>
            {STAT_LABEL[f]}
          </button>
        );
      })}
    </div>
  );
}

export function CategorySelect(props: { value: ShotCategory | null; onChange: (c: ShotCategory | null) => void; testId?: string }) {
  return (
    <select value={props.value ?? ''} onChange={(e) => props.onChange((e.target.value || null) as ShotCategory | null)} aria-label="Shooting category" data-testid={props.testId}>
      <option value="">No shooting (check-off)</option>
      {SHOT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
    </select>
  );
}

function DrillLibrary() {
  const db = useDb();
  const tb = workoutTables(db);
  const drills = useLiveQuery(() => tb.drills.orderBy('name').toArray(), [], [] as Drill[]);
  const [name, setName] = useState('');
  const [cat, setCat] = useState<ShotCategory | null>('three');
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Drill | null>(null);
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(friendlyMessage(e)); } };
  return (
    <>
      <div className="card">
        <h2>New drill</h2>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. One-dribble pull-ups" data-testid="new-drill-name" /></label>
        <label className="field"><span>Shooting</span><CategorySelect value={cat} onChange={setCat} /></label>
        <button type="button" className="primary" onClick={() => run(async () => { await addDrill(db, { name, category: cat }); setName(''); })} data-testid="new-drill-save">Add drill</button>
        {err && <p className="error" role="alert">{err}</p>}
      </div>
      {drills.length === 0 && <EmptyState title="Drill library is empty" body="Drills you add here can be reused in any workout." />}
      <ul className="plain" data-testid="drill-list">
        {drills.map((d) => (
          <li key={d.id} className={`card drill-item ${d.deletedAt ? 'archived' : ''}`} data-testid="drill-item">
            <div><b>{d.name}</b><div className="muted">{d.category ? CATEGORY_LABEL[d.category] : 'Check-off'} · set of {d.setSize}{d.statFields?.length ? ` · ${d.statFields.map((f) => STAT_LABEL[f]).join(', ')}` : ''}</div></div>
            <div className="row-actions">
              <button type="button" className="secondary" onClick={() => setEdit(d)} data-testid="edit-drill">Edit</button>
              <button type="button" className="ghost" onClick={() => run(() => setDrillDeleted(db, d.id, !d.deletedAt))}>{d.deletedAt ? 'Restore' : 'Archive'}</button>
            </div>
          </li>
        ))}
      </ul>
      {edit && <DrillEditSheet drill={edit} onClose={() => setEdit(null)} save={(patch) => updateDrill(db, edit.id, patch)} />}
    </>
  );
}

function DrillEditSheet(props: { drill: Drill; onClose: () => void; save: (p: Partial<Drill>) => Promise<void> }) {
  const [name, setName] = useState(props.drill.name);
  const [cat, setCat] = useState(props.drill.category);
  const [size, setSize] = useState(props.drill.setSize);
  const [stats, setStats] = useState<StatField[]>(props.drill.statFields ?? []);
  const [desc, setDesc] = useState(props.drill.description);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Sheet title="Edit drill" onClose={props.onClose} testId="drill-sheet">
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} data-testid="drill-edit-name" /></label>
      <label className="field"><span>Shooting</span><CategorySelect value={cat} onChange={setCat} /></label>
      <label className="field"><span>Default shots per spot</span></label>
      <SetSizePicker value={size} onChange={setSize} testId="drill-setsize" />
      <label className="field"><span>Extra stats</span></label>
      <StatFieldPicker value={stats} onChange={setStats} testId="drill-stats" />
      <label className="field"><span>Notes</span><input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <p className="muted">Changes apply to future use. Workouts already built or scheduled keep their own copy.</p>
      <button type="button" className="primary" data-testid="drill-edit-save" onClick={async () => { try { await props.save({ name, category: cat, setSize: size, statFields: stats, description: desc }); props.onClose(); } catch (e) { setErr(friendlyMessage(e)); } }}>Save drill</button>
    </Sheet>
  );
}
