import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { todayLocal } from '../domain/dates';
import { CATEGORY_LABEL, SHOT_CATEGORIES, type ShotCategory } from '../domain/types';
import {
  DRILL_TYPE_CHOICES, DRILL_TYPE_LABEL, STAT_FIELDS, STAT_LABEL, WORKOUT_CATEGORIES, WORKOUT_CATEGORY_LABEL,
  estimateMinutes, groupOf, inferWorkoutCategory, kindOf, liftTargetText, minutesToHhmm,
  type Activity, type Drill, type DrillTypeChoice, type StatField, type WorkoutCategory, type WorkoutTemplate,
} from '../domain/workouts';
import { CategoryIcon } from './categoryIcons';
import { clearDraft, hasDraft, loadDraft, saveDraft } from './drafts';
import { workoutDraftKey } from './WorkoutBuilder';
import { DrillEditor, type EditableDrill } from './DrillEditor';
import { friendlyMessage } from '../db/errors';
import {
  addDrill, createTemplate, duplicateTemplate, setActivityDeleted, setActivityStatus,
  setDrillDeleted, setTemplateDeleted, updateDrill, workoutTables,
} from '../db/repo/workouts';
import { useDb } from './context';
import { DisabledHint, EmptyState, Sheet, Toast } from './kit';
import { resumeRoute, useTodayActivities, type TodayItem } from './homeData';
import { ApexBadge, planNoteBody } from './PlanKit';
import { isPlanRecordId } from '../db/planSeed';
import { ActivityEditSheet, AddSheet, ScheduleScreen } from './ScheduleScreen';
import { Archive, CalendarPlus, Check, Copy, Ellipsis, Pencil, Play, Plus, Trash2 } from './icons';
import { AddToScheduleSheet } from './AddToSchedule';

export type TrainSection = 'today' | 'schedule' | 'workouts' | 'drills';

export function TrainScreen(props: {
  go: (route: string) => void;
  section: TrainSection;
  date: string;
  setDate: (d: string) => void;
}) {
  const tab: TrainSection = (['today', 'schedule', 'workouts', 'drills'] as const).includes(props.section) ? props.section : 'today';
  return (
    <section className="screen" aria-label="Train">
      <div className="seg" role="tablist" aria-label="Train sections">
        {([
          ['today', 'Today'],
          ['schedule', 'Schedule'],
          ['workouts', 'Workouts'],
          ['drills', 'Drills'],
        ] as [TrainSection, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => props.go(`/train/${id}`)}
            data-testid={`train-${id}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'today' && <TodayTimeline go={props.go} />}
      {tab === 'schedule' && <ScheduleScreen date={props.date} setDate={props.setDate} go={props.go} embedded />}
      {tab === 'workouts' && <WorkoutsTab go={props.go} />}
      {tab === 'drills' && <DrillsTab />}
    </section>
  );
}

/** Pure Read-Mode Today Timeline (SPEC §4.2): zero inline Add a step / Edit / Remove controls. Editing lives in an opaque Bottom Sheet. */
function TodayTimeline({ go }: { go: (r: string) => void }) {
  const db = useDb();
  const today = todayLocal();
  const items = useTodayActivities(today);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [menuItem, setMenuItem] = useState<TodayItem | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  if (items === undefined) return <div className="v3-card-quiet muted">Loading today…</div>;

  // Determine the single "live/next" session for primary ember emphasis
  const nextLiveId = items.find((it) => it.activity.status !== 'completed' && (!it.workout || it.workout.doneTop < it.workout.topLevel.length))?.activity.id ?? null;

  return (
    <>
      <div className="row between" style={{ marginTop: 2 }}>
        <span className="v3-eyebrow">Today&apos;s timeline</span>
        <button type="button" className="btn secondary sm" onClick={() => setAddOpen(true)} data-testid="today-add-btn">
          <Plus size={15} aria-hidden="true" /> Add to today
        </button>
      </div>

      {items.length === 0 ? (
        <div className="v3-empty-card" data-testid="today-empty">
          <div className="v3-title-md">Nothing scheduled today</div>
          <p className="muted" style={{ fontSize: 13.5, maxWidth: 280 }}>
            Add a workout template, team practice, or recovery session — or jump straight into a quick shot set.
          </p>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            <button type="button" className="btn primary" onClick={() => setAddOpen(true)}>Add to today</button>
            <button type="button" className="btn secondary" onClick={() => go('/track')}>Quick shot set</button>
          </div>
        </div>
      ) : (
        <div className="v3-timeline" data-testid="today-timeline">
          {items.map((item, idx) => {
            const { activity, workout } = item;
            const isDone = activity.status === 'completed' || (workout !== null && workout.topLevel.length > 0 && workout.doneTop >= workout.topLevel.length);
            const isLive = !isDone && activity.id === nextLiveId;
            const timeLabel = activity.plannedStartMin != null ? minutesToHhmm(activity.plannedStartMin) : '—:—';
            const cat = workout ? workout.category : 'shooting';

            return (
              <div key={activity.id} className="v3-tl-row" data-testid={`timeline-item-${activity.id}`}>
                <div className="v3-tl-time">{timeLabel}</div>
                <div className="v3-tl-rail" aria-hidden="true">
                  <span className={`v3-tl-dot ${isDone ? 'done' : isLive ? 'live' : ''}`} />
                  {idx < items.length - 1 && <span className="v3-tl-line" />}
                </div>
                <div className={`v3-tl-card ${isLive ? 'live' : isDone ? 'done' : ''}`}>
                  <div className="row between" style={{ gap: 6, minWidth: 0 }}>
                    <div className="row" style={{ gap: 8, minWidth: 0, flex: 1 }}>
                      <CategoryIcon category={cat} size={18} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {activity.title}
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--v3-text-tertiary)' }}>
                          {isPlanRecordId(activity.id) && activity.plannedStartMin === null ? 'Afternoon · ' : ''}
                          {activity.plannedDurationMin ? `${activity.plannedDurationMin} min` : 'Flexible'}
                          {workout ? ` · ${workout.doneTop}/${workout.topLevel.length} drills` : activity.steps?.length ? ` · ${activity.steps.filter((s) => s.done).length}/${activity.steps.length} steps` : ''}
                          {isPlanRecordId(activity.id) && <> · <ApexBadge /></>}
                        </div>
                        {isPlanRecordId(activity.id) && activity.notes && (
                          <div className="plan-tl-note" data-testid="plan-tl-note">{planNoteBody(activity.notes)}</div>
                        )}
                      </div>
                    </div>

                    <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                      {workout ? (
                        <button
                          type="button"
                          className={`btn sm ${isLive ? 'primary' : 'secondary'}`}
                          onClick={() => go(resumeRoute(workout))}
                          data-testid={`today-start-${activity.id}`}
                        >
                          {isDone ? <><Check size={14} aria-hidden="true" /> Review</> : workout.doneTop > 0 ? 'Resume' : <><Play size={13} aria-hidden="true" /> Start</>}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`btn sm ${isDone ? 'secondary' : isLive ? 'primary' : 'secondary'}`}
                          onClick={() => void setActivityStatus(db, activity.id, isDone ? 'planned' : 'completed')}
                          data-testid={`today-toggle-${activity.id}`}
                        >
                          {isDone ? <><Check size={14} aria-hidden="true" /> Done</> : 'Mark done'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Options for ${activity.title}`}
                        onClick={() => setMenuItem(item)}
                        data-testid={`today-menu-${activity.id}`}
                      >
                        <Ellipsis size={18} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {menuItem && (
        <Sheet title={menuItem.activity.title} onClose={() => setMenuItem(null)} testId="today-action-sheet">
          <div className="v3-action-list" style={{ marginTop: 10 }}>
            {menuItem.workout && (
              <button
                type="button"
                className="v3-action-item"
                onClick={() => {
                  const r = resumeRoute(menuItem.workout!);
                  setMenuItem(null);
                  go(r);
                }}
              >
                <Play size={18} aria-hidden="true" /> Open workout tracker
              </button>
            )}
            <button
              type="button"
              className="v3-action-item"
              onClick={() => {
                const a = menuItem.activity;
                setMenuItem(null);
                setEditing(a);
              }}
              data-testid="today-action-edit"
            >
              <Pencil size={18} aria-hidden="true" /> Edit session &amp; steps
            </button>
            <div className="divider" style={{ margin: '6px 0' }} />
            <button
              type="button"
              className="v3-action-item danger"
              onClick={async () => {
                const a = menuItem.activity;
                setMenuItem(null);
                await setActivityDeleted(db, a.id, true);
                setToast({
                  text: `Removed "${a.title}" from today`,
                  undo: () => void setActivityDeleted(db, a.id, false),
                });
              }}
              data-testid="today-action-remove"
            >
              <Trash2 size={18} aria-hidden="true" /> Remove from today
            </button>
          </div>
        </Sheet>
      )}

      {editing && (
        <ActivityEditSheet
          a={editing}
          onClose={() => setEditing(null)}
          onRemoved={() => {
            const a = editing;
            setEditing(null);
            setToast({
              text: `Removed "${a.title}"`,
              undo: () => void setActivityDeleted(db, a.id, false),
            });
          }}
        />
      )}

      {addOpen && <AddSheet date={today} onClose={() => setAddOpen(false)} go={(r) => { setAddOpen(false); go(r); }} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={toast.undo ? () => { toast.undo?.(); setToast(null); } : undefined} onDone={() => setToast(null)} />}
    </>
  );
}

/** Saved workout templates library */
function WorkoutsTab({ go }: { go: (r: string) => void }) {
  const db = useDb();
  const templates = useLiveQuery(async () => (await workoutTables(db).templates.toArray()).filter((t) => !t.deletedAt), [db]);
  const [catFilter, setCatFilter] = useState<'all' | WorkoutCategory>('all');
  const [newOpen, setNewOpen] = useState(false);
  const savedNew = useState(() => loadDraft<{ name: string; cat: WorkoutCategory }>('new-workout'))[0];
  const [newRestored] = useState(!!savedNew);
  const [name, setName] = useState(savedNew?.name ?? '');
  const [cat, setCat] = useState<WorkoutCategory>(savedNew?.cat ?? 'shooting');
  const newDirty = !!name.trim() || cat !== 'shooting';
  useEffect(() => {
    if (newOpen && newDirty) saveDraft('new-workout', { name, cat });
  }, [newOpen, newDirty, name, cat]);
  const [scheduleTpl, setScheduleTpl] = useState<WorkoutTemplate | null>(null);
  const [menuTpl, setMenuTpl] = useState<WorkoutTemplate | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  const visible = (templates ?? []).filter((t) => catFilter === 'all' || inferWorkoutCategory(t.category, t.nodes) === catFilter);

  async function onCreate() {
    if (!name.trim()) return;
    const t = await createTemplate(db, name.trim(), undefined, cat);
    setName('');
    setCat('shooting');
    clearDraft('new-workout');
    setNewOpen(false);
    go(`/train/workout/${t.id}`);
  }

  return (
    <>
      <div className="row between">
        <span className="v3-eyebrow">Workout templates</span>
        <button type="button" className="btn secondary sm" onClick={() => setNewOpen(true)} data-testid="new-workout-btn">
          <Plus size={15} aria-hidden="true" /> New
        </button>
      </div>

      <div className="row" style={{ overflowX: 'auto', gap: 6, paddingBottom: 2 }}>
        <button type="button" className={`v3-pill ${catFilter === 'all' ? 'active' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setCatFilter('all')} data-testid="filter-all">All</button>
        {WORKOUT_CATEGORIES.map((c) => (
          <button key={c} type="button" className={`v3-pill ${catFilter === c ? 'active' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setCatFilter(c)} data-testid={`filter-${c}`}>
            {WORKOUT_CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState title="No workout templates" body="Create a reusable workout template to schedule in one tap." testId="workouts-empty" />
      ) : (
        <div className="col" style={{ gap: 8 }}>
          {visible.map((t) => {
            const c = inferWorkoutCategory(t.category, t.nodes);
            return (
              <div key={t.id} className="v3-drill-row" data-testid="workout-item">
                <button
                  type="button"
                  className="row"
                  style={{ gap: 10, minWidth: 0, flex: 1, background: 'transparent', border: 'none', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => go(`/train/workout/${t.id}`)}
                >
                  <span data-testid="workout-cat" data-category={c}><CategoryIcon category={c} size={18} /></span>
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6, minWidth: 0 }}>
                      <span style={{ fontWeight: 600, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
                      {isPlanRecordId(t.id) && <ApexBadge />}
                      {hasDraft(workoutDraftKey(t.id)) && <span className="pill" data-testid="workout-draft-badge" style={{ fontSize: 11, padding: '2px 7px', color: 'var(--v3-accent-bright)', borderColor: 'var(--v3-accent-border)', flexShrink: 0 }}>Draft</span>}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--v3-text-tertiary)' }}>
                      {t.nodes.length} drill{t.nodes.length === 1 ? '' : 's'} · about {estimateMinutes(t.nodes)} min
                    </div>
                  </div>
                </button>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn secondary sm" onClick={() => setScheduleTpl(t)} data-testid={`schedule-tpl-${t.id}`}>
                    <CalendarPlus size={14} aria-hidden="true" /> Schedule
                  </button>
                  <button type="button" className="icon-btn" aria-label={`More for ${t.name}`} onClick={() => setMenuTpl(t)} data-testid="workout-menu">
                    <Ellipsis size={18} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {newOpen && (
        <Sheet
          title="New workout template"
          onClose={() => setNewOpen(false)}
          testId="new-workout-sheet"
          dirty={newDirty}
          onKeepDraft={() => { saveDraft('new-workout', { name, cat }); setNewOpen(false); }}
          onDiscard={() => { clearDraft('new-workout'); setName(''); setCat('shooting'); setNewOpen(false); }}
        >
          {(newRestored || newDirty) && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }}>{newRestored ? 'Draft restored' : 'Draft saved'}</span>}
          <div className="col" style={{ gap: 12, marginTop: 10 }}>
            <label className="field">
              <span>Workout name</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Guard Shooting & Finishing" data-testid="new-workout-name" />
            </label>
            <div className="field">
              <span>Category</span>
              <div className="grid-2" style={{ gap: 8 }}>
                {WORKOUT_CATEGORIES.map((c) => (
                  <button key={c} type="button" className={`btn sm ${cat === c ? 'primary' : 'secondary'}`} onClick={() => setCat(c)}>
                    {WORKOUT_CATEGORY_LABEL[c]}
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className="btn primary wide v3-lg" disabled={!name.trim()} onClick={() => void onCreate()} data-testid="create-workout-submit">
              Create &amp; add drills
            </button>
          </div>
        </Sheet>
      )}

      {menuTpl && (
        <Sheet title={menuTpl.name} onClose={() => setMenuTpl(null)}>
          <div className="v3-action-list" style={{ marginTop: 10 }}>
            <button type="button" className="v3-action-item" onClick={() => { const t = menuTpl; setMenuTpl(null); setScheduleTpl(t); }} data-testid="schedule-workout"><CalendarPlus size={18} aria-hidden="true" /> Schedule</button>
            <button type="button" className="v3-action-item" onClick={() => { const id = menuTpl.id; setMenuTpl(null); go(`/train/workout/${id}`); }} data-testid="edit-workout">
              <Pencil size={18} aria-hidden="true" /> Edit template
            </button>
            <button type="button" className="v3-action-item" onClick={async () => { const id = menuTpl.id; setMenuTpl(null); await duplicateTemplate(db, id); setToast({ text: 'Template duplicated' }); }}>
              <Copy size={18} aria-hidden="true" /> Duplicate
            </button>
            <div className="divider" style={{ margin: '6px 0' }} />
            <button
              type="button"
              className="v3-action-item danger"
              onClick={async () => {
                const t = menuTpl;
                setMenuTpl(null);
                await setTemplateDeleted(db, t.id, true);
                setToast({ text: `Deleted "${t.name}"`, undo: () => void setTemplateDeleted(db, t.id, false) });
              }}
            >
              <Trash2 size={18} aria-hidden="true" /> Delete template
            </button>
          </div>
        </Sheet>
      )}

      {scheduleTpl && <AddToScheduleSheet template={scheduleTpl} onClose={() => setScheduleTpl(null)} onDone={() => { setScheduleTpl(null); setToast({ text: 'Added to schedule' }); }} />}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : undefined} onAction={toast.undo ? () => { toast.undo?.(); setToast(null); } : undefined} onDone={() => setToast(null)} />}
    </>
  );
}

/** Browse-first Drill Library (SPEC §4.6): + New sheet, search + filter chips, ⋯ overflow sheet with separated red Delete + 5s Undo toast. */
function DrillsTab() {
  const db = useDb();
  const drills = useLiveQuery(async () => (await workoutTables(db).drills.orderBy('name').toArray()).filter((d) => !d.deletedAt), [db]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'shooting' | 'finishing' | 'ball_handling' | 'gym'>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [menuDrill, setMenuDrill] = useState<Drill | null>(null);
  const [editing, setEditing] = useState<Drill | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  const visible = (drills ?? []).filter((d) => {
    if (search.trim() && !d.name.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (filter === 'all') return true;
    const g = groupOf(d);
    if (filter === 'shooting') return g === 'shooting';
    if (filter === 'finishing') return g === 'finishing';
    if (filter === 'ball_handling') return g === 'handling';
    return g === 'gym';
  });

  async function onDeleteDrill(d: Drill) {
    setMenuDrill(null);
    await setDrillDeleted(db, d.id, true);
    setToast({
      text: `Deleted "${d.name}"`,
      undo: () => void setDrillDeleted(db, d.id, false),
    });
  }

  async function onDuplicateDrill(d: Drill) {
    setMenuDrill(null);
    await addDrill(db, {
      name: `${d.name} (copy)`,
      kind: kindOf(d),
      group: groupOf(d),
      category: d.category ?? null,
      setSize: d.setSize ?? null,
      lift: d.lift ?? null,
      statFields: d.statFields ?? [],
      description: d.description ?? '',
    });
    setToast({ text: `Duplicated "${d.name}"` });
  }

  return (
    <>
      <div className="row between">
        <span className="v3-eyebrow">Drills · {visible.length}</span>
        <button type="button" className="btn secondary sm" onClick={() => setCreateOpen(true)} data-testid="drill-new-btn">
          <Plus size={15} aria-hidden="true" /> New drill
        </button>
      </div>

      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search drills…"
        aria-label="Search drills"
        data-testid="drill-search"
      />

      <div className="row" style={{ overflowX: 'auto', gap: 6, paddingBottom: 2 }}>
        {([
          ['all', 'All'],
          ['shooting', 'Shooting'],
          ['finishing', 'Finishing'],
          ['ball_handling', 'Ball Handling'],
          ['gym', 'Gym'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`v3-pill ${filter === id ? 'active' : ''}`}
            style={{ cursor: 'pointer' }}
            onClick={() => setFilter(id)}
            data-testid={`drill-filter-${id}`}
          >
            {label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        (drills ?? []).length === 0 ? (
          <EmptyState title="No drills yet" body="Tap New drill to create a shooting, finishing, dribbling, or gym drill." testId="drills-empty">
            <button type="button" className="btn primary" onClick={() => setCreateOpen(true)}>New drill</button>
          </EmptyState>
        ) : (
          <EmptyState title="No drills match" body="No drills match your current search or filter." testId="drills-no-match">
            <button type="button" className="btn secondary" onClick={() => { setSearch(''); setFilter('all'); }}>Clear filters</button>
          </EmptyState>
        )
      ) : (
        <div className="col" style={{ gap: 8 }} data-testid="drill-list">
          {visible.map((d) => {
            const k = kindOf(d);
            const meta = k === 'lift'
              ? liftTargetText(d.lift)
              : d.category
                ? `${CATEGORY_LABEL[d.category]}${d.setSize ? ` · ${d.setSize}/spot` : ''}`
                : DRILL_TYPE_LABEL[k as DrillTypeChoice] ?? 'Drill';
            return (
              <div key={d.id} className="v3-drill-row" data-testid={`drill-row-${d.id}`}>
                <div className="row" style={{ gap: 10, minWidth: 0 }}>
                  <CategoryIcon category={groupOf(d)} size={18} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--v3-text-tertiary)' }}>{meta}{isPlanRecordId(d.id) && <> · <ApexBadge /></>}</div>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Options for ${d.name}`}
                  onClick={() => setMenuDrill(d)}
                  data-testid={`drill-menu-${d.id}`}
                >
                  <Ellipsis size={18} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {menuDrill && (
        <Sheet title={menuDrill.name} onClose={() => setMenuDrill(null)} testId="drill-action-sheet">
          <div className="v3-action-list" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="v3-action-item"
              onClick={() => {
                const d = menuDrill;
                setMenuDrill(null);
                setEditing(d);
              }}
              data-testid="drill-action-edit"
            >
              <Pencil size={18} aria-hidden="true" /> Edit drill
            </button>
            <button
              type="button"
              className="v3-action-item"
              onClick={() => void onDuplicateDrill(menuDrill)}
              data-testid="drill-action-duplicate"
            >
              <Copy size={18} aria-hidden="true" /> Duplicate
            </button>
            <button
              type="button"
              className="v3-action-item"
              onClick={() => void onDeleteDrill(menuDrill)}
              data-testid="drill-action-archive"
            >
              <Archive size={18} aria-hidden="true" /> Archive (move to Trash)
            </button>
            <div className="divider" style={{ margin: '6px 0' }} />
            <button
              type="button"
              className="v3-action-item danger"
              onClick={() => void onDeleteDrill(menuDrill)}
              data-testid="drill-action-delete"
            >
              <Trash2 size={18} aria-hidden="true" /> Delete drill
            </button>
          </div>
        </Sheet>
      )}

      {createOpen && (
        <CreateDrillSheet
          onClose={() => setCreateOpen(false)}
          onCreated={(n) => {
            setCreateOpen(false);
            setToast({ text: `Added "${n}"` });
          }}
        />
      )}

      {editing && <LibraryDrillEditSheet editing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setToast({ text: 'Drill updated' }); }} />}

      {toast && (
        <Toast
          text={toast.text}
          actionLabel={toast.undo ? 'Undo' : undefined} onAction={toast.undo ? () => { toast.undo?.(); setToast(null); } : undefined}
          onDone={() => setToast(null)}
        />
      )}
    </>
  );
}

interface NewDrillDraft {
  name: string;
  kind: DrillTypeChoice;
  cat: ShotCategory;
  target: string;
  sets: string;
  reps: string;
  weight: string;
  statFields: StatField[];
}

function CreateDrillSheet(props: { onClose: () => void; onCreated: (name: string) => void }) {
  const db = useDb();
  const initialDraft = loadDraft<NewDrillDraft>('new-drill');
  const [restored] = useState(!!initialDraft);
  const [name, setName] = useState(initialDraft?.name ?? '');
  const [kind, setKind] = useState<DrillTypeChoice>(initialDraft?.kind ?? 'shooting');
  const [cat, setCat] = useState<ShotCategory>(initialDraft?.cat ?? 'three');
  const [target, setTarget] = useState(initialDraft?.target ?? '10');
  const [sets, setSets] = useState(initialDraft?.sets ?? '3');
  const [reps, setReps] = useState(initialDraft?.reps ?? '8');
  const [weight, setWeight] = useState(initialDraft?.weight ?? '');
  const [statFields, setStatFields] = useState<StatField[]>(initialDraft?.statFields ?? []);
  const [err, setErr] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const dirty = name.trim().length > 0 || weight.trim().length > 0 || statFields.length > 0 || kind !== 'shooting';

  useEffect(() => {
    if (dirty) {
      saveDraft<NewDrillDraft>('new-drill', { name, kind, cat, target, sets, reps, weight, statFields });
    }
  }, [dirty, name, kind, cat, target, sets, reps, weight, statFields]);

  async function submit() {
    if (!name.trim()) {
      nameRef.current?.focus();
      return;
    }
    setErr(null);
    try {
      const drillKind = kind === 'dribbling' ? 'skill' : kind === 'finishing' ? 'shooting' : kind;
      const drillGroup: WorkoutCategory = kind === 'dribbling' ? 'handling' : kind === 'lift' ? 'gym' : kind === 'finishing' ? 'finishing' : 'shooting';
      await addDrill(db, {
        name: name.trim(),
        kind: drillKind,
        group: drillGroup,
        category: kind === 'shooting' ? cat : kind === 'finishing' ? 'finishing' : null,
        setSize: kind === 'shooting' || kind === 'finishing' ? Math.max(1, Number(target) || 10) : undefined,
        lift: kind === 'lift' ? { sets: Math.max(1, Number(sets) || 3), reps: reps.trim() || '8', weightKg: weight.trim() ? Number(weight) : null } : null,
        statFields: kind === 'dribbling' ? statFields : [],
      });
      clearDraft('new-drill');
      props.onCreated(name.trim());
    } catch (e) {
      setErr(friendlyMessage(e));
    }
  }

  return (
    <Sheet
      title="New drill"
      onClose={props.onClose}
      testId="drill-create-sheet"
      dirty={dirty}
      onKeepDraft={() => {
        saveDraft<NewDrillDraft>('new-drill', { name, kind, cat, target, sets, reps, weight, statFields });
        props.onClose();
      }}
      onDiscard={() => {
        clearDraft('new-drill');
        props.onClose();
      }}
    >
      <div className="col" style={{ gap: 12, marginTop: 10 }}>
        {(restored || dirty) && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }}>{restored ? 'Draft restored' : 'Draft saved'}</span>}
        {err && <div className="banner danger">{err}</div>}
        <label className="field">
          <span>Drill name</span>
          <input ref={nameRef} type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 5-Spot Catch & Shoot 3s" data-testid="drill-create-name" />
        </label>
        <div className="field">
          <span>Drill type</span>
          <div className="grid-2" style={{ gap: 8 }}>
            {DRILL_TYPE_CHOICES.map((c) => (
              <button key={c} type="button" className={`btn sm ${kind === c ? 'primary' : 'secondary'}`} onClick={() => setKind(c)} data-testid={`drill-type-${c}`}>
                {DRILL_TYPE_LABEL[c]}
              </button>
            ))}
          </div>
        </div>
        {kind === 'shooting' && (
          <div className="field">
            <span>Shot category</span>
            <div className="grid-2" style={{ gap: 8 }}>
              {SHOT_CATEGORIES.map((c) => (
                <button key={c} type="button" className={`btn sm ${cat === c ? 'primary' : 'secondary'}`} onClick={() => setCat(c)}>
                  {CATEGORY_LABEL[c]}
                </button>
              ))}
            </div>
          </div>
        )}
        {(kind === 'shooting' || kind === 'finishing') && (
          <label className="field">
            <span>Shots per set</span>
            <input type="number" inputMode="numeric" min={1} max={100} value={target} onChange={(e) => setTarget(e.target.value)} />
          </label>
        )}
        {kind === 'dribbling' && (
          <div className="field">
            <span>Track optional metrics</span>
            <StatFieldPicker value={statFields} onChange={setStatFields} />
          </div>
        )}
        {kind === 'lift' && (
          <div className="grid-3" style={{ gap: 8 }}>
            <label className="field"><span>Sets</span><input type="number" inputMode="numeric" value={sets} onChange={(e) => setSets(e.target.value)} /></label>
            <label className="field"><span>Reps</span><input type="number" inputMode="numeric" value={reps} onChange={(e) => setReps(e.target.value)} /></label>
            <label className="field"><span>kg (opt)</span><input type="number" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
          </div>
        )}
        <button type="button" className="btn primary wide v3-lg" disabled={!name.trim()} onClick={() => void submit()} data-testid="drill-create-submit">
          Save drill
        </button>
        <DisabledHint reason={!name.trim() ? 'Enter a drill name' : null} onFocusField={() => nameRef.current?.focus()} testId="drill-create-hint" />
      </div>
    </Sheet>
  );
}


export function StatFieldPicker(props: { value: StatField[]; onChange: (v: StatField[]) => void; testId?: string }) {
  const toggle = (f: StatField) => props.onChange(props.value.includes(f) ? props.value.filter((x) => x !== f) : [...props.value, f]);
  return (
    <div className="chips" role="group" aria-label="Optional stats to record" data-testid={props.testId}>
      {STAT_FIELDS.map((f) => (
        <button key={f} type="button" className={props.value.includes(f) ? 'on' : ''} onClick={() => toggle(f)}>{STAT_LABEL[f]}</button>
      ))}
    </div>
  );
}

/** Library "Edit drill" sheet with the shared draft guard (SPEC §15 rule 5). */
function LibraryDrillEditSheet(props: { editing: EditableDrill & { id: string }; onClose: () => void; onSaved: () => void }) {
  const db = useDb();
  const key = `library-drill:${props.editing.id}`;
  const [savedDraft] = useState(() => loadDraft<EditableDrill>(key));
  const [restored] = useState(!!savedDraft);
  const [dirty, setDirty] = useState(!!savedDraft);
  const latest = useRef<EditableDrill | null>(savedDraft);
  return (
    <Sheet
      title="Edit drill"
      onClose={props.onClose}
      testId="drill-edit-sheet"
      dirty={dirty}
      onKeepDraft={() => { if (latest.current) saveDraft<EditableDrill>(key, latest.current); props.onClose(); }}
      onDiscard={() => { clearDraft(key); props.onClose(); }}
    >
      {restored && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }}>Draft restored</span>}
      <DrillEditor
        node={savedDraft ? { ...props.editing, ...savedDraft } : props.editing}
        inline
        onSave={async (patch) => {
          await updateDrill(db, props.editing.id, patch);
          clearDraft(key);
          props.onSaved();
        }}
        onClose={props.onClose}
        onDraftChange={(d, dd) => { latest.current = d; setDirty(dd || restored); if (dd) saveDraft<EditableDrill>(key, d); }}
      />
    </Sheet>
  );
}
