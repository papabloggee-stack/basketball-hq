import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { todayLocal } from '../domain/dates';
import { CATEGORY_LABEL, SHOT_CATEGORIES, type ShotCategory } from '../domain/types';
import {
  DRILL_TYPE_CHOICES, DRILL_TYPE_LABEL, STAT_FIELDS, STAT_LABEL, WORKOUT_CATEGORIES, WORKOUT_CATEGORY_LABEL, estimateMinutes, groupOf, inferWorkoutCategory, kindOf, liftTargetText, minutesToHhmm,
  type Activity, type Drill, type DrillTypeChoice, type StatField, type WorkoutCategory, type WorkoutTemplate,
} from '../domain/workouts';
import { CategoryChip, CategoryIcon, CategoryTile } from './categoryIcons';
import { DrillEditor } from './DrillEditor';
import { friendlyMessage } from '../db/errors';
import { addDrill, createTemplate, deleteDrillPermanently, duplicateTemplate, setActivityDeleted, setActivityStatus, setDrillDeleted, setTemplateDeleted, updateDrill, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, Sheet, Toast } from './kit';
import { useTodayActivities } from './homeData';
import { ActivityChecklist, ActivityEditSheet, AddSheet, WorkoutInstance } from './ScheduleScreen';
import { CalendarPlus, Check, ChevronDown, Clock, Copy, Ellipsis, Minus, Pencil, Plus, Trash2 } from './icons';
import { AddToScheduleSheet } from './AddToSchedule';

type Section = 'today' | 'workouts' | 'drills';
export function TrainScreen(props: { go: (route: string) => void; section: Section }) {
  const tab = (['today', 'workouts', 'drills'] as const).includes(props.section) ? props.section : 'today';
  return (
    <section className="screen" aria-label="Train">
      <div className="seg" role="tablist" aria-label="Train sections">
        {(['today', 'workouts', 'drills'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => props.go(`/train/${t}`)} data-testid={`train-${t}`}>{t[0]!.toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      {tab === 'today' && <TodayTrain go={props.go} />}
      {tab === 'workouts' && <WorkoutList go={props.go} />}
      {tab === 'drills' && <DrillLibrary />}
    </section>
  );
}

/** Session memory for expand/collapse state on Train > Today (persists across tab switches during this session). */
const todayOpenMemory = new Map<string, boolean>();

function fmtDur(min: number | null): string {
  if (!min) return '';
  if (min >= 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} m` : ''}`;
  return `${min} min`;
}

function TodayTrain(props: { go: (r: string) => void }) {
  const db = useDb();
  const d = todayLocal();
  const items = useTodayActivities(d);
  const [, bump] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editAct, setEditAct] = useState<Activity | null>(null);
  const [delAct, setDelAct] = useState<Activity | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const label = new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
  const workoutCount = items?.filter((x) => x.workout).length ?? 0;

  const isWorkoutOpen = (id: string) => {
    const saved = todayOpenMemory.get(`w:${id}`);
    return saved !== undefined ? saved : workoutCount <= 1;
  };
  const toggleWorkout = (id: string) => {
    todayOpenMemory.set(`w:${id}`, !isWorkoutOpen(id));
    bump((n) => n + 1);
  };
  const isActOpen = (id: string) => todayOpenMemory.get(`a:${id}`) ?? false;
  const toggleAct = (id: string) => {
    todayOpenMemory.set(`a:${id}`, !isActOpen(id));
    bump((n) => n + 1);
  };

  return (
    <>
      <div className="section-head">
        <span className="overline accent">Today · {label}</span>
        <button type="button" className="btn secondary sm" onClick={() => setAdding(true)} data-testid="today-add"><Plus size={18} aria-hidden="true" /> Add</button>
      </div>
      {items && items.length === 0 && (
        <EmptyState title="Nothing scheduled today" body="Pick a saved workout, add a custom activity, or log a quick shot set." testId="today-empty">
          <div className="btn-row">
            <button type="button" className="btn primary" onClick={() => props.go('/train/workouts')}><CalendarPlus size={20} aria-hidden="true" /> Add a workout</button>
            <button type="button" className="btn secondary" onClick={() => setAdding(true)}><Plus size={20} aria-hidden="true" /> Add activity</button>
          </div>
        </EmptyState>
      )}
      {items?.map((item) => {
        if (item.workout) {
          const w = item.workout;
          const open = isWorkoutOpen(w.workout.id);
          const timeMeta = [
            item.activity.plannedStartMin !== null ? minutesToHhmm(item.activity.plannedStartMin) : null,
            fmtDur(item.activity.plannedDurationMin) || null,
            `${w.doneTop} of ${w.topLevel.length} drills`,
          ].filter(Boolean).join(' · ');
          return (
            <div key={w.workout.id} className="card wcard" data-testid="today-workout">
              <div className="card-head today-whead">
                <button type="button" className="today-head-main" onClick={() => toggleWorkout(w.workout.id)} aria-expanded={open} aria-label={open ? `Hide drills for ${w.workout.title}` : `Show drills for ${w.workout.title}`}>
                  <CategoryTile category={w.category} size="sm" testId="today-cat" />
                  <span className="today-head-text">
                    <h3>{w.workout.title}</h3>
                    <small className="meta">{timeMeta}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-btn today-chev"
                  aria-expanded={open}
                  aria-label={open ? 'Hide drills' : 'Show drills'}
                  onClick={() => toggleWorkout(w.workout.id)}
                  data-testid="today-workout-toggle"
                >
                  <ChevronDown size={22} className={`chev ${open ? 'up' : ''}`} aria-hidden="true" />
                </button>
              </div>
              <div className="progress"><i style={{ width: `${w.topLevel.length ? (w.doneTop / w.topLevel.length) * 100 : 0}%` }} /></div>
              {open && <WorkoutInstance workoutId={w.workout.id} go={props.go} />}
            </div>
          );
        }
        const a = item.activity;
        const open = isActOpen(a.id);
        const steps = a.steps ?? [];
        const doneSteps = steps.filter((s) => s.done).length;
        const partial = a.status === 'planned' && doneSteps > 0 && doneSteps < steps.length;
        const subParts = [
          a.plannedStartMin !== null ? minutesToHhmm(a.plannedStartMin) : null,
          fmtDur(a.plannedDurationMin) || null,
          steps.length ? `${doneSteps}/${steps.length} steps` : (a.status === 'completed' ? 'Completed' : a.status === 'skipped' ? 'Skipped' : 'Planned'),
        ].filter(Boolean).join(' · ');
        return (
          <div key={a.id} className={`card act cat-other ${a.status}`} data-testid="today-activity">
            <div className="act-head">
              <button
                type="button"
                className={`cbox ${a.status === 'completed' ? 'done' : partial ? 'partial' : ''}`}
                role="checkbox"
                aria-checked={a.status === 'completed' ? 'true' : partial ? 'mixed' : 'false'}
                aria-label={`Mark ${a.title} done`}
                onClick={() => void setActivityStatus(db, a.id, a.status === 'completed' ? 'planned' : 'completed')}
                data-testid="today-activity-check"
              >
                <i>{a.status === 'completed' ? <Check size={18} /> : partial ? <Minus size={18} /> : null}</i>
              </button>
              <button type="button" className="today-head-main" onClick={() => toggleAct(a.id)} aria-expanded={open} aria-label={open ? `Hide ${a.title}` : `Show ${a.title}`}>
                <span className="today-head-text">
                  <h3>{a.title}</h3>
                  <small className={partial ? 'accent' : 'meta'}>{subParts}</small>
                </span>
              </button>
              <button
                type="button"
                className="icon-btn today-chev"
                aria-expanded={open}
                aria-label={open ? 'Hide steps' : 'Show steps'}
                onClick={() => toggleAct(a.id)}
                data-testid="today-activity-toggle"
              >
                <ChevronDown size={22} className={`chev ${open ? 'up' : ''}`} aria-hidden="true" />
              </button>
            </div>
            {open && (
              <>
                {a.notes && <p className="muted act-notes">{a.notes}</p>}
                <ActivityChecklist activity={a} />
                <div className="row-actions">
                  <button type="button" className="secondary sm" onClick={() => setEditAct(a)} data-testid="today-activity-edit">Edit</button>
                  <button type="button" className="ghost sm danger-text" onClick={() => setDelAct(a)} data-testid="today-activity-del">Remove</button>
                </div>
              </>
            )}
          </div>
        );
      })}
      <button type="button" className="btn ghost wide" onClick={() => props.go('/track')} data-testid="open-quick">Quick shot set (not in a workout)</button>
      {adding && <AddSheet date={d} onClose={() => setAdding(false)} go={props.go} />}
      {editAct && <ActivityEditSheet a={editAct} onClose={() => setEditAct(null)} />}
      {delAct && (
        <Confirm title={`Remove “${delAct.title}”?`} body="It disappears from today. You can undo right after." action="Remove"
          onCancel={() => setDelAct(null)}
          onConfirm={async () => { const a = delAct; setDelAct(null); await setActivityDeleted(db, a.id, true); setToast({ text: `Removed “${a.title}”`, undo: () => void setActivityDeleted(db, a.id, false) }); }} />
      )}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast(null); }} />}
    </>
  );
}

function WorkoutList(props: { go: (r: string) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const templates = useLiveQuery(() => tb.templates.orderBy('name').filter((t) => !t.deletedAt).toArray(), [], [] as WorkoutTemplate[]);
  const lastUsed = useLiveQuery(async () => {
    const m = new Map<string, string>();
    for (const w of await tb.workouts.toArray()) if (w.templateId && !w.deletedAt && (m.get(w.templateId) ?? '') < w.date) m.set(w.templateId, w.date);
    return m;
  }, [], new Map<string, string>());
  const [confirm, setConfirm] = useState<WorkoutTemplate | null>(null);
  const [menu, setMenu] = useState<WorkoutTemplate | null>(null);
  const [schedule, setSchedule] = useState<WorkoutTemplate | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; view?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<WorkoutCategory | 'all'>('all');
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(friendlyMessage(e)); } };
  const catOf = (t: WorkoutTemplate) => inferWorkoutCategory(t.category, t.nodes);
  const counts = Object.fromEntries(WORKOUT_CATEGORIES.map((c) => [c, templates.filter((t) => catOf(t) === c).length])) as Record<WorkoutCategory, number>;
  const sorted = [...templates].filter((t) => filter === 'all' || catOf(t) === filter).sort((a, b) => (lastUsed.get(b.id) ?? '').localeCompare(lastUsed.get(a.id) ?? '') || a.name.localeCompare(b.name));
  const lastLabel = (id: string) => { const d = lastUsed.get(id); if (!d) return 'Not used yet'; return d === todayLocal() ? 'Last used: Today' : `Last used: ${new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`; };

  return (
    <>
      <div className="section-head">
        <div><span className="overline accent">Workout library</span><h2>{templates.length} saved workout{templates.length === 1 ? '' : 's'}</h2></div>
        <button type="button" className="btn primary" data-testid="add-workout" onClick={() => run(async () => { const t = await createTemplate(db, 'New workout', undefined, filter === 'all' ? undefined : filter); props.go(`/train/workout/${t.id}`); })}><Plus size={20} aria-hidden="true" /> Add workout</button>
      </div>
      {templates.length > 0 && (
        <div className="cat-filter" role="radiogroup" aria-label="Filter by type" data-testid="workout-filter">
          <button type="button" role="radio" aria-checked={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')} data-testid="filter-all">All <b className="num">{templates.length}</b></button>
          {WORKOUT_CATEGORIES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={filter === c} className={`c-${c} ${filter === c ? 'on' : ''}`} onClick={() => setFilter(c)} data-testid={`filter-${c}`} aria-label={`${WORKOUT_CATEGORY_LABEL[c]} (${counts[c]})`}>
              <CategoryIcon category={c} size={20} /> <b className="num">{counts[c]}</b>
            </button>
          ))}
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      {templates.length > 0 && sorted.length === 0 && <p className="empty" data-testid="filter-empty">No {filter !== 'all' ? WORKOUT_CATEGORY_LABEL[filter].toLowerCase() : ''} workouts yet. Tap Add workout to build one.</p>}
      {templates.length === 0 && <EmptyState title="No saved workouts yet" body="Build your own workouts from drills. Nothing is pre-filled — you decide every drill, set size and stat." testId="workouts-empty" />}
      <ul className="plain" data-testid="workout-list">
        {sorted.map((t) => {
          const top = t.nodes.filter((n) => !n.parentKey).length;
          const est = estimateMinutes(t.nodes);
          return (
            <li key={t.id} className="card wcard" data-testid="workout-item">
              <div className="wcard-head">
                <button type="button" className="wcard-open" onClick={() => props.go(`/train/workout/${t.id}`)} aria-label={`Open ${t.name}`} data-testid="workout-open">
                  <CategoryTile category={catOf(t)} testId="workout-cat" />
                  <span className="grow"><h3>{t.name}</h3>
                    <span className="wcard-meta compact-only">{WORKOUT_CATEGORY_LABEL[catOf(t)]} · {top} drill{top === 1 ? '' : 's'}{(t.targetMinutes || est > 0) ? ` · ${t.targetMinutes ? '' : '≈'} ${t.targetMinutes || est} min` : ''}</span>
                    <span className="desk-only">
                      {t.description?.trim() && <p className="meta wfocus">{t.description}</p>}
                      <span className="chips"><CategoryChip category={catOf(t)} /><span className="chip">{top} drill{top === 1 ? '' : 's'}</span>{(t.targetMinutes || est > 0) && <span className="chip"><Clock size={14} aria-hidden="true" /> {t.targetMinutes ? `${t.targetMinutes}` : `≈ ${est}`} min</span>}<span className="chip">{lastLabel(t.id)}</span></span>
                    </span>
                  </span>
                </button>
                <button type="button" className="icon-btn" aria-label={`More actions for ${t.name}`} onClick={() => setMenu(t)} data-testid="workout-menu"><Ellipsis size={24} aria-hidden="true" /></button>
              </div>
              <div className="btn-grid desk-only">
                <button type="button" className="btn secondary" onClick={() => setSchedule(t)} data-testid="schedule-workout-btn"><CalendarPlus size={20} aria-hidden="true" /> Add to schedule</button>
                <button type="button" className="btn secondary" onClick={() => props.go(`/train/workout/${t.id}`)} data-testid="edit-workout-btn"><Pencil size={20} aria-hidden="true" /> Edit</button>
              </div>
            </li>
          );
        })}
      </ul>
      {menu && (
        <Sheet title={menu.name} onClose={() => setMenu(null)} testId="workout-menu-sheet">
          <ul className="plain menu-list">
            <li><button type="button" className="list-row nav" data-testid="edit-workout" onClick={() => { const t = menu; setMenu(null); props.go(`/train/workout/${t.id}`); }}><Pencil size={20} /> <span className="grow"><b>Edit workout</b></span></button></li>
            <li><button type="button" className="list-row nav" data-testid="duplicate-workout" onClick={() => { const t = menu; setMenu(null); void run(async () => { const c = await duplicateTemplate(db, t.id); setToast({ text: `Duplicated “${t.name}”` }); props.go(`/train/workout/${c.id}`); }); }}><Copy size={20} /> <span className="grow"><b>Duplicate</b></span></button></li>
            <li><button type="button" className="list-row nav" data-testid="schedule-workout" onClick={() => { const t = menu; setMenu(null); setSchedule(t); }}><CalendarPlus size={20} /> <span className="grow"><b>Add to schedule</b></span></button></li>
            <li><button type="button" className="list-row nav danger-text" data-testid="delete-workout" onClick={() => { const t = menu; setMenu(null); setConfirm(t); }}><Trash2 size={20} /> <span className="grow"><b>Delete</b></span><small className="meta">Undo right after</small></button></li>
          </ul>
        </Sheet>
      )}
      {confirm && (
        <Confirm title={`Delete “${confirm.name}”?`} body="The workout is removed from your library. Workouts already on your schedule (past or future) are NOT changed. You can undo right after."
          action="Delete workout" onCancel={() => setConfirm(null)}
          onConfirm={() => run(async () => { const t = confirm; setConfirm(null); await setTemplateDeleted(db, t.id, true); setToast({ text: `“${t.name}” deleted`, undo: () => void setTemplateDeleted(db, t.id, false) }); })} />
      )}
      {schedule && <AddToScheduleSheet template={schedule} onClose={() => setSchedule(null)} onDone={(r) => { setSchedule(null); setToast({ text: `Added to ${new Date(`${r.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}${r.start !== null ? ` · ${minutesToHhmm(r.start)}` : ''}`, view: r.date }); }} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : toast.view ? 'View' : undefined} onAction={() => { toast.undo?.(); if (toast.view) props.go(`/schedule/${toast.view}`); setToast(null); }} testId="train-toast" />}
    </>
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

export function CategorySelect(props: { value: ShotCategory | null; onChange: (c: ShotCategory | null) => void; testId?: string; shootingOnly?: boolean }) {
  return (
    <select value={props.value ?? ''} onChange={(e) => props.onChange((e.target.value || null) as ShotCategory | null)} aria-label="Shooting category" data-testid={props.testId}>
      {!props.shootingOnly && <option value="">No shooting (check-off)</option>}
      {SHOT_CATEGORIES.filter((c) => !props.shootingOnly || c !== 'finishing').map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
    </select>
  );
}

function DrillLibrary() {
  const db = useDb();
  const tb = workoutTables(db);
  const drills = useLiveQuery(() => tb.drills.orderBy('name').toArray(), [], [] as Drill[]);
  const [name, setName] = useState('');
  const [cat, setCat] = useState<ShotCategory>('three');
  const [drillType, setDrillType] = useState<DrillTypeChoice>('shooting');
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Drill | null>(null);
  const [confirmDel, setConfirmDel] = useState<Drill | null>(null);
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(friendlyMessage(e)); } };
  const subtitle = (d: Drill) => {
    const k = kindOf(d);
    if (k === 'lift') return `Gym lift · ${liftTargetText(d.lift)}`;
    if (d.category) return `${CATEGORY_LABEL[d.category]} · set of ${d.setSize}`;
    const g = groupOf(d);
    const label = g === 'handling' ? 'Dribbling' : g === 'finishing' ? 'Finishing' : 'Check-off';
    return d.targetMinutes ? `${label} · ${d.targetMinutes} min` : label;
  };
  return (
    <>
      <div className="card">
        <h2>New drill</h2>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. One-dribble pull-ups" data-testid="new-drill-name" /></label>
        <div className="seg kind-seg kind-seg-4" role="radiogroup" aria-label="Drill type">
          {DRILL_TYPE_CHOICES.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={drillType === t} className={drillType === t ? 'on' : ''} onClick={() => setDrillType(t)} data-testid={`new-drill-kind-${t}`}>
              {DRILL_TYPE_LABEL[t]}
            </button>
          ))}
        </div>
        {drillType === 'shooting' && <label className="field"><span>Shooting</span><CategorySelect shootingOnly value={cat} onChange={(c) => c && setCat(c)} /></label>}
        {drillType === 'dribbling' && <p className="meta">Check-off / timed dribbling drill. Tap Edit after adding to set minutes or notes.</p>}
        {drillType === 'finishing' && <p className="meta">Tracks makes &amp; attempts (Finishing). Tap Edit after adding to change set size.</p>}
        {drillType === 'lift' && <p className="meta">Starts as 3 × 8. Tap Edit after adding to set reps, weight and rest.</p>}
        <button type="button" className="btn primary wide" onClick={() => run(async () => {
          if (drillType === 'lift') await addDrill(db, { name, category: null, kind: 'lift', group: 'gym', lift: { sets: 3, reps: '8', weightKg: null, restSec: 90 } });
          else if (drillType === 'dribbling') await addDrill(db, { name, category: null, kind: 'skill', group: 'handling' });
          else if (drillType === 'finishing') await addDrill(db, { name, category: 'finishing', kind: 'shooting', group: 'finishing' });
          else await addDrill(db, { name, category: cat, kind: 'shooting', group: 'shooting' });
          setName('');
        })} data-testid="new-drill-save">Add drill</button>
        {err && <p className="error" role="alert">{err}</p>}
      </div>
      {drills.length === 0 && <EmptyState title="Drill library is empty" body="Drills you add here can be reused in any workout." />}
      <ul className="plain" data-testid="drill-list">
        {drills.map((d) => (
          <li key={d.id} className={`card drill-item ${d.deletedAt ? 'archived' : ''}`} data-testid="drill-item">
            <CategoryTile category={groupOf(d)} size="sm" testId="drill-cat" />
            <div className="grow"><b>{d.name}</b><div className="muted">{subtitle(d)}{d.statFields?.length ? ` · ${d.statFields.map((f) => STAT_LABEL[f]).join(', ')}` : ''}</div></div>
            <div className="row-actions">
              <button type="button" className="btn secondary" onClick={() => setEdit(d)} data-testid="edit-drill">Edit</button>
              <button type="button" className="btn ghost" onClick={() => run(() => setDrillDeleted(db, d.id, !d.deletedAt))} data-testid="archive-drill">{d.deletedAt ? 'Restore' : 'Archive'}</button>
              <button type="button" className="btn ghost danger-text" onClick={() => setConfirmDel(d)} data-testid="delete-drill">Delete</button>
            </div>
          </li>
        ))}
      </ul>
      {edit && <DrillEditSheet drill={edit} onClose={() => setEdit(null)} save={(patch) => updateDrill(db, edit.id, patch)} />}
      {confirmDel && (
        <Confirm
          title="Delete this drill permanently?"
          body={`“${confirmDel.name}” will be removed from your drill library. Past workouts, scheduled days and logged results that used it stay intact.`}
          action="Delete permanently"
          onCancel={() => setConfirmDel(null)}
          onConfirm={() => run(async () => { const d = confirmDel; setConfirmDel(null); await deleteDrillPermanently(db, d.id); })}
        />
      )}
    </>
  );
}

function DrillEditSheet(props: { drill: Drill; onClose: () => void; save: (p: Partial<Drill>) => Promise<void> }) {
  const d = props.drill;
  return (
    <Sheet title="Edit drill" onClose={props.onClose} testId="drill-sheet">
      <p className="muted">Changes apply to future use. Workouts already built or scheduled keep their own copy.</p>
      <DrillEditor node={{ name: d.name, category: d.category, setSize: d.setSize, statFields: d.statFields, notes: d.description, kind: d.kind, group: d.group, lift: d.lift, targetMinutes: d.targetMinutes }}
        onClose={props.onClose}
        onSave={(p) => props.save({ name: p.name, category: p.category ?? null, ...(p.setSize !== undefined ? { setSize: p.setSize } : {}), statFields: p.statFields, description: p.notes ?? '', kind: p.kind, group: p.group, lift: p.lift, targetMinutes: p.targetMinutes })} />
    </Sheet>
  );
}
