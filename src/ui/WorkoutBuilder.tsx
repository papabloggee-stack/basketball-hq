import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useEffect, useRef, useState } from 'react';
import { newId } from '../domain/ids';
import { CATEGORY_LABEL } from '../domain/types';
import {
  LIFT_LIMITS, STAT_LABEL, WORKOUT_CATEGORIES, WORKOUT_CATEGORY_LABEL, estimateMinutes, groupOf, inferWorkoutCategory, kindOf, liftTargetText, minutesToHhmm, orderTree,
  type Drill, type TemplateNode, type WorkoutCategory, type WorkoutTemplate,
} from '../domain/workouts';
import { DRILL_PRESETS, presetsFor, type DrillPreset } from '../domain/drillPresets';
import { friendlyMessage } from '../db/errors';
import { saveTemplate, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, SetSizePicker, Sheet, Toast } from './kit';
import { AddToScheduleSheet } from './AddToSchedule';
import { CategoryIcon } from './categoryIcons';
import { DrillEditor, type EditableDrill, type DrillPatch } from './DrillEditor';
import { ArrowDown, ArrowUp, CalendarPlus, Check, Copy, Ellipsis, Minus, Pencil, Plus, Trash2 } from './icons';

/** A template node from a quick-add preset (pure; unit-tested). */
export function nodeFromPreset(p: DrillPreset, parentKey: string | null = null): Omit<TemplateNode, 'key' | 'sortOrder'> {
  return {
    parentKey, name: p.name, drillId: null, category: p.kind === 'shooting' ? (p.category ?? 'three') : null, setSize: p.setSize ?? 10,
    statFields: [...(p.statFields ?? [])], notes: p.notes ?? '', kind: p.kind, group: p.group,
    ...(p.lift ? { lift: { ...p.lift } } : {}), ...(p.targetMinutes ? { targetMinutes: p.targetMinutes } : {}),
  };
}
/** A template node from a library drill (keeps its type and targets). */
export function nodeFromDrill(d: Drill, parentKey: string | null = null): Omit<TemplateNode, 'key' | 'sortOrder'> {
  return {
    parentKey, name: d.name, drillId: d.id, category: d.category, setSize: d.setSize, statFields: [...(d.statFields ?? [])], notes: d.description,
    ...(d.kind ? { kind: d.kind } : {}), ...(d.group ? { group: d.group } : {}), ...(d.lift ? { lift: { ...d.lift } } : {}), ...(d.targetMinutes ? { targetMinutes: d.targetMinutes } : {}),
  };
}
/** "+ Custom drill" in a quick-add tab: a sensible blank of that category's usual type. */
export function customNode(group: WorkoutCategory, parentKey: string | null = null): Omit<TemplateNode, 'key' | 'sortOrder'> {
  const base = { parentKey, name: 'Custom drill', drillId: null, setSize: 10, statFields: [], notes: '', group };
  if (group === 'gym') return { ...base, kind: 'lift', category: null, lift: { sets: 3, reps: '8', weightKg: null, bodyweight: false, restSec: 90 } };
  if (group === 'handling') return { ...base, kind: 'skill', category: null, targetMinutes: 5 };
  return { ...base, kind: 'shooting', category: group === 'finishing' ? 'finishing' : 'three' };
}
const asEditable = (n: TemplateNode): EditableDrill => ({ name: n.name, category: n.category, setSize: n.setSize, statFields: n.statFields, notes: n.notes, kind: n.kind, group: n.group, lift: n.lift, targetMinutes: n.targetMinutes });

/** Pure tree operations on template nodes (exported for unit tests). */
export const nodeOps = {
  siblings(nodes: TemplateNode[], parentKey: string | null) {
    return nodes.filter((n) => n.parentKey === parentKey).sort((a, b) => a.sortOrder - b.sortOrder);
  },
  add(nodes: TemplateNode[], n: Omit<TemplateNode, 'key' | 'sortOrder'>): TemplateNode[] {
    const sib = nodeOps.siblings(nodes, n.parentKey);
    return [...nodes, { ...n, key: newId(), sortOrder: (sib.at(-1)?.sortOrder ?? 0) + 10 }];
  },
  patch(nodes: TemplateNode[], key: string, p: Partial<TemplateNode>) {
    return nodes.map((n) => (n.key === key ? { ...n, ...p } : n));
  },
  remove(nodes: TemplateNode[], key: string) {
    return nodes.filter((n) => n.key !== key && n.parentKey !== key);
  },
  move(nodes: TemplateNode[], key: string, dir: -1 | 1) {
    const cur = nodes.find((n) => n.key === key);
    if (!cur) return nodes;
    const sib = nodeOps.siblings(nodes, cur.parentKey);
    const other = sib[sib.findIndex((n) => n.key === key) + dir];
    if (!other) return nodes;
    return nodes.map((n) => (n.key === cur.key ? { ...n, sortOrder: other.sortOrder } : n.key === other.key ? { ...n, sortOrder: cur.sortOrder } : n));
  },
  duplicate(nodes: TemplateNode[], key: string) {
    const cur = nodes.find((n) => n.key === key);
    if (!cur) return nodes;
    const sib = nodeOps.siblings(nodes, cur.parentKey);
    const i = sib.findIndex((n) => n.key === key);
    const after = sib[i + 1];
    const copyKey = newId();
    const order = after ? (cur.sortOrder + after.sortOrder) / 2 : cur.sortOrder + 10;
    const kids = nodes.filter((n) => n.parentKey === key).map((k) => ({ ...k, key: newId(), parentKey: copyKey }));
    return [...nodes, { ...cur, key: copyKey, sortOrder: order, name: `${cur.name} (copy)` }, ...kids];
  },
};

export function WorkoutBuilder(props: { templateId: string; back: () => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const tpl = useLiveQuery(() => tb.templates.get(props.templateId), [props.templateId]) as WorkoutTemplate | undefined;
  const library = useLiveQuery(() => tb.drills.orderBy('name').filter((d) => !d.deletedAt).toArray(), [], [] as Drill[]);
  const [name, setName] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [sizeKey, setSizeKey] = useState<string | null>(null);
  const [delKey, setDelKey] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ parentKey: string | null } | null>(null);
  const [qaTab, setQaTab] = useState<WorkoutCategory | null>(null);
  const [sched, setSched] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; view?: string } | null>(null);
  const nameTimer = useRef<number | undefined>(undefined);
  const focusTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!tpl) return;
    if (name === null) setName(tpl.name);
    if (focus === null) setFocus(tpl.description ?? '');
    if (minutes === null) setMinutes(tpl.targetMinutes ? String(tpl.targetMinutes) : '');
  }, [tpl, name, focus, minutes]);
  if (tpl === undefined) return <p className="meta screen">Loading…</p>;
  if (!tpl) return <EmptyState title="Workout not found" body="It may have been deleted."><button type="button" className="btn secondary" onClick={props.back}>Back</button></EmptyState>;

  const save = async (nodes: TemplateNode[]) => { setErr(null); try { await saveTemplate(db, tpl.id, { nodes }); return true; } catch (e) { setErr(friendlyMessage(e)); return false; } };
  const saveMeta = async (p: Partial<Pick<WorkoutTemplate, 'name' | 'category' | 'description' | 'targetMinutes'>>) => { try { setErr(null); await saveTemplate(db, tpl.id, p); return true; } catch (e) { setErr(friendlyMessage(e)); return false; } };
  const onName = (v: string) => {
    setName(v);
    window.clearTimeout(nameTimer.current);
    if (v.trim()) nameTimer.current = window.setTimeout(() => void saveMeta({ name: v }), 400);
  };
  const onFocus = (v: string) => {
    setFocus(v);
    window.clearTimeout(focusTimer.current);
    focusTimer.current = window.setTimeout(() => void saveMeta({ description: v }), 400);
  };
  const onMinutes = (v: string) => {
    setMinutes(v);
    const t = v.trim();
    if (t === '') void saveMeta({ targetMinutes: null });
    else if (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= 600) void saveMeta({ targetMinutes: Number(t) });
  };
  const minutesBad = !!minutes && (!/^\d+$/.test(minutes.trim()) || Number(minutes) < 1 || Number(minutes) > 600);
  const tree = orderTree(tpl.nodes, (n) => n.key, (n) => n.parentKey);
  const nTop = tpl.nodes.filter((n) => !n.parentKey).length;
  const est = estimateMinutes(tpl.nodes);
  const byKey = (k: string | null) => tpl.nodes.find((n) => n.key === k) ?? null;
  const deleting = byKey(delKey), menuNode = byKey(menuKey), sizeNode = byKey(sizeKey);
  const nameOk = (name ?? tpl.name).trim().length > 0;
  const wCat = inferWorkoutCategory(tpl.category, tpl.nodes);
  const tab = qaTab ?? wCat;
  const finish = async () => {
    window.clearTimeout(nameTimer.current); window.clearTimeout(focusTimer.current);
    if (!nameOk) return;
    if (await saveMeta({ name: name ?? tpl.name, description: focus ?? tpl.description })) props.back();
  };
  /** Add one node and offer Undo (1-tap quick add). */
  const quickAdd = async (n: Omit<TemplateNode, 'key' | 'sortOrder'>, openEditor = false) => {
    const before = tpl.nodes;
    const nodes = nodeOps.add(before, n);
    if (!(await save(nodes))) return;
    const key = nodes.at(-1)!.key;
    if (openEditor) setEditKey(key);
    setToast({ text: `Added “${n.name}”`, undo: () => { void save(before); setEditKey((k) => (k === key ? null : k)); } });
  };
  const patchNode = (key: string, p: DrillPatch) => save(nodeOps.patch(tpl.nodes, key, p)).then((ok) => { if (!ok) throw new Error('not saved'); });
  const libFor = (g: WorkoutCategory) => library.filter((d) => groupOf(d) === g);

  return (
    <section className="screen builder" aria-label="Workout builder">
      <label className="field inline-field"><span>Name</span><input value={name ?? ''} onChange={(e) => onName(e.target.value)} aria-invalid={!nameOk} data-testid="builder-name" /></label>
      {!nameOk && <p className="error" role="alert">Give the workout a name.</p>}

      <div className="cat-line">
      <span className="field-label">Type</span>
      <div className="cat-picker" role="radiogroup" aria-label="Workout type" data-testid="builder-cat">
        {WORKOUT_CATEGORIES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={wCat === c} className={`c-${c} ${wCat === c ? 'on' : ''}`} data-testid={`builder-cat-${c}`}
            onClick={() => { setQaTab(null); void saveMeta({ category: c }); }}>
            <CategoryIcon category={c} size={28} />
            <span>{WORKOUT_CATEGORY_LABEL[c]}</span>
          </button>
        ))}
      </div>
      </div>
      {!tpl.category && tpl.nodes.length > 0 && <p className="meta" data-testid="builder-cat-inferred">Type guessed from the drills. Tap one to set it.</p>}

      <div className="row2 builder-meta desk-only">
        <label className="field"><span>Focus / notes (optional)</span><input value={focus ?? ''} onChange={(e) => onFocus(e.target.value)} placeholder="e.g. Game-speed 3s, legs day" maxLength={500} data-testid="builder-focus" /></label>
        <label className="field"><span>Target minutes</span><input inputMode="numeric" value={minutes ?? ''} onChange={(e) => onMinutes(e.target.value)} placeholder={est ? `≈ ${est}` : 'e.g. 60'} aria-invalid={minutesBad} data-testid="builder-minutes" /></label>
      </div>
      <div className="builder-notes-row compact-only">
        <button type="button" className="btn ghost notes-toggle" aria-expanded={notesOpen || !!(focus ?? '').trim()} onClick={() => setNotesOpen((o) => !o)} data-testid="builder-notes-toggle">{(focus ?? '').trim() && !notesOpen ? `Notes: ${focus}` : notesOpen ? '− Notes' : '+ Notes'}</button>
        <label className="minutes-inline"><span>Target</span><input inputMode="numeric" value={minutes ?? ''} onChange={(e) => onMinutes(e.target.value)} placeholder={est ? `≈ ${est}` : "—"} aria-label="Target minutes" aria-invalid={minutesBad} data-testid="builder-minutes-compact" /><span>min</span></label>
      </div>
      {(notesOpen) && <label className="field compact-only"><span className="sr-only">Focus / notes (optional)</span><input value={focus ?? ''} onChange={(e) => onFocus(e.target.value)} placeholder="Focus / notes, e.g. Game-speed 3s" maxLength={500} data-testid="builder-focus-compact" /></label>}
      {minutesBad && <p className="error" role="alert">Target minutes must be a whole number from 1 to 600.</p>}
      {err && <p className="error" role="alert" data-testid="builder-error">{err}</p>}

      <div className="builder-count"><span className="overline">{nTop} drill{nTop === 1 ? '' : 's'} · {tpl.nodes.length - nTop} sub-drill{tpl.nodes.length - nTop === 1 ? '' : 's'}</span>{(tpl.targetMinutes || est > 0) && <span className="meta" data-testid="builder-duration">{tpl.targetMinutes ? `${tpl.targetMinutes} min planned${est ? ` · ≈ ${est} est.` : ''}` : `≈ ${est} min est.`}</span>}</div>
      {tree.length === 0 && <EmptyState title="No drills yet" body="Tap a quick-add drill below (one tap adds it), or make a custom one. Each drill can have sub-drills (e.g. spots)." />}
      <ol className="plain tree" data-testid="builder-tree">
        {tree.map(({ item: n, depth }) => {
          const kids = tpl.nodes.filter((k) => k.parentKey === n.key).length;
          const lastSub = depth === 1 && !tpl.nodes.some((k) => k.parentKey === n.parentKey && k.sortOrder > n.sortOrder);
          const kind = kindOf(n);
          const sib = nodeOps.siblings(tpl.nodes, n.parentKey);
          const i = sib.findIndex((x) => x.key === n.key);
          const editing = editKey === n.key;
          const meta = kind === 'lift' ? `Gym lift · ${liftTargetText(n.lift)}` : kind === 'shooting' && n.category ? CATEGORY_LABEL[n.category] : n.targetMinutes ? `Timed · ${n.targetMinutes} min` : 'Check-off only';
          return (
            <Fragment key={n.key}>
            <li className={`card node d${depth} ${editing ? 'editing' : ''}`} data-testid={depth ? 'builder-subdrill' : 'builder-drill'} data-kind={kind}>
              <button type="button" className="node-main" onClick={() => setEditKey(editing ? null : n.key)} aria-expanded={editing} data-testid="node-edit">
                <b className="node-title"><span className={`node-cat c-${groupOf(n)}`} data-testid="node-icon" data-category={groupOf(n)} title={WORKOUT_CATEGORY_LABEL[groupOf(n)]}><CategoryIcon category={groupOf(n)} size={18} /></span>{n.name}</b>
                <span className="meta">{meta}{kids ? ` · ${kids} sub-drills` : ''}{n.statFields?.length ? ` · ${n.statFields.map((f) => STAT_LABEL[f]).join(', ')}` : ''}</span>
              </button>
              {kind === 'shooting' && n.category ? (
                <div className="size-chip" data-testid="node-size">
                  <button type="button" aria-label={`Fewer shots for ${n.name}`} disabled={n.setSize <= 1} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { setSize: n.setSize - 1 }))}><Minus size={18} /></button>
                  <button type="button" className="size-val" onClick={() => setSizeKey(n.key)} aria-label={`Set size for ${n.name}: ${n.setSize} shots`} data-testid="node-size-open"><b className="num">{n.setSize}</b><small>shots</small></button>
                  <button type="button" aria-label={`More shots for ${n.name}`} disabled={n.setSize >= 200} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { setSize: n.setSize + 1 }))}><Plus size={18} /></button>
                </div>
              ) : kind === 'lift' && n.lift ? (
                <div className="size-chip lift" data-testid="node-lift-size">
                  <button type="button" aria-label={`Fewer sets for ${n.name}`} disabled={n.lift.sets <= 1} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { lift: { ...n.lift!, sets: n.lift!.sets - 1 } }))} data-testid="node-sets-minus"><Minus size={18} /></button>
                  <button type="button" className="size-val" onClick={() => setEditKey(n.key)} aria-label={`${n.name}: ${n.lift.sets} sets of ${n.lift.reps}`}><b className="num" data-testid="node-sets-val">{n.lift.sets}×{n.lift.reps}</b><small>sets</small></button>
                  <button type="button" aria-label={`More sets for ${n.name}`} disabled={n.lift.sets >= LIFT_LIMITS.maxSets} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { lift: { ...n.lift!, sets: n.lift!.sets + 1 } }))} data-testid="node-sets-plus"><Plus size={18} /></button>
                </div>
              ) : !kids && n.targetMinutes ? (
                <div className="size-chip" data-testid="node-min-size">
                  <button type="button" aria-label={`Fewer minutes for ${n.name}`} disabled={n.targetMinutes <= 1} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { targetMinutes: n.targetMinutes! - 1 }))}><Minus size={18} /></button>
                  <button type="button" className="size-val" onClick={() => setEditKey(n.key)} aria-label={`${n.name}: ${n.targetMinutes} minutes`}><b className="num">{n.targetMinutes}</b><small>min</small></button>
                  <button type="button" aria-label={`More minutes for ${n.name}`} disabled={n.targetMinutes >= LIFT_LIMITS.maxMinutes} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { targetMinutes: n.targetMinutes! + 1 }))}><Plus size={18} /></button>
                </div>
              ) : (
                <button type="button" className="btn dashed sm size-add" onClick={() => setEditKey(n.key)} data-testid="node-add-size"><Plus size={16} /> Add target</button>
              )}
              <button type="button" className="icon-btn" aria-label={`More actions for ${n.name}`} onClick={() => setMenuKey(n.key)} data-testid="node-menu"><Ellipsis size={24} aria-hidden="true" /></button>
              {editing && (
                <DrillEditor key={n.key} inline node={asEditable(n)} onClose={() => setEditKey(null)} onSave={(p) => patchNode(n.key, p)}
                  actions={{
                    canUp: i > 0, canDown: i < sib.length - 1,
                    up: () => void save(nodeOps.move(tpl.nodes, n.key, -1)), down: () => void save(nodeOps.move(tpl.nodes, n.key, 1)),
                    duplicate: () => { setEditKey(null); void save(nodeOps.duplicate(tpl.nodes, n.key)); },
                    remove: () => { setEditKey(null); setDelKey(n.key); },
                  }} />
              )}
            </li>
            {lastSub && <li className="card node d1 addrow"><button type="button" className="btn ghost accent-text" onClick={() => setPicker({ parentKey: n.parentKey })} data-testid="inline-add-sub"><Plus size={20} aria-hidden="true" /> Add sub-drill</button></li>}
            </Fragment>
          );
        })}
      </ol>

      <div className="card quick-add" data-testid="quick-add">
        <div className="overline-row"><span className="overline accent">Quick add · 1 tap</span><span className="meta">Edit numbers after adding</span></div>
        <div className="qa-tabs" role="tablist" aria-label="Drill categories">
          {WORKOUT_CATEGORIES.map((c) => (
            <button key={c} type="button" role="tab" aria-selected={tab === c} className={`c-${c} ${tab === c ? 'on' : ''}`} onClick={() => setQaTab(c)} data-testid={`qa-tab-${c}`}>
              <CategoryIcon category={c} size={20} /><span>{WORKOUT_CATEGORY_LABEL[c]}</span>
            </button>
          ))}
        </div>
        <div className="qa-chips" data-testid="qa-chips" data-group={tab}>
          {presetsFor(tab).map((p) => (
            <button key={p.id} type="button" className={`qa-chip c-${p.group}`} onClick={() => void quickAdd(nodeFromPreset(p))} data-testid="qa-chip" data-preset={p.id}>
              <Plus size={16} aria-hidden="true" /> <span>{p.name}</span>
              <small>{p.kind === 'lift' ? liftTargetText(p.lift).split(' · ')[0] : p.kind === 'shooting' ? `${p.setSize}/spot` : p.targetMinutes ? `${p.targetMinutes} min` : ''}</small>
            </button>
          ))}
          {libFor(tab).map((d) => (
            <button key={d.id} type="button" className={`qa-chip mine c-${tab}`} onClick={() => void quickAdd(nodeFromDrill(d))} data-testid="qa-lib">
              <Plus size={16} aria-hidden="true" /> <span>{d.name}</span><small>My drill</small>
            </button>
          ))}
          <button type="button" className="qa-chip custom" onClick={() => void quickAdd(customNode(tab), true)} data-testid="qa-custom"><Pencil size={16} aria-hidden="true" /> <span>Custom drill</span></button>
        </div>
      </div>

      <div className="btn-row">
        <button type="button" className="btn secondary" onClick={() => setPicker({ parentKey: null })} data-testid="builder-add-drill"><Plus size={20} aria-hidden="true" /> Add drill</button>
      </div>
      <p className="meta">Changes save automatically. Already-scheduled copies don’t change.</p>

      <div className="savebar" data-testid="savebar">
        <button type="button" className="btn secondary icon-sq" aria-label="Add to schedule" disabled={!nameOk} onClick={() => setSched(true)} data-testid="builder-schedule"><CalendarPlus size={24} aria-hidden="true" /></button>
        <button type="button" className="btn primary xl" disabled={!nameOk} onClick={finish} data-testid="builder-save"><Check size={22} aria-hidden="true" /> Save workout</button>
      </div>

      {menuNode && (() => {
        const sib = nodeOps.siblings(tpl.nodes, menuNode.parentKey);
        const i = sib.findIndex((x) => x.key === menuNode.key);
        const close = () => setMenuKey(null);
        return (
          <Sheet title={menuNode.name} onClose={close} testId="node-menu-sheet">
            <ul className="plain menu-list">
              <li><button type="button" className="list-row nav" onClick={() => { close(); setEditKey(menuNode.key); }} data-testid="node-edit-details"><Pencil size={20} /> <span className="grow"><b>Edit details</b></span></button></li>
              <li><button type="button" className="list-row nav" disabled={i === 0} onClick={() => { close(); void save(nodeOps.move(tpl.nodes, menuNode.key, -1)); }} data-testid="node-up"><ArrowUp size={20} /> <span className="grow"><b>Move up</b></span></button></li>
              <li><button type="button" className="list-row nav" disabled={i === sib.length - 1} onClick={() => { close(); void save(nodeOps.move(tpl.nodes, menuNode.key, 1)); }} data-testid="node-down"><ArrowDown size={20} /> <span className="grow"><b>Move down</b></span></button></li>
              {!menuNode.parentKey && <li><button type="button" className="list-row nav" onClick={() => { close(); setPicker({ parentKey: menuNode.key }); }} data-testid="node-add-sub"><Plus size={20} /> <span className="grow"><b>Add sub-drill</b></span></button></li>}
              <li><button type="button" className="list-row nav" onClick={() => { close(); void save(nodeOps.duplicate(tpl.nodes, menuNode.key)); }} data-testid="node-dup"><Copy size={20} /> <span className="grow"><b>Duplicate drill</b></span></button></li>
              <li><button type="button" className="list-row nav danger-text" onClick={() => { close(); setDelKey(menuNode.key); }} data-testid="node-del"><Trash2 size={20} /> <span className="grow"><b>Remove from workout</b></span></button></li>
            </ul>
          </Sheet>
        );
      })()}

      {sizeNode && <SetSizeSheet name={sizeNode.name} value={sizeNode.setSize} onClose={() => setSizeKey(null)} onUse={(n) => { setSizeKey(null); void save(nodeOps.patch(tpl.nodes, sizeNode.key, { setSize: n })); }} />}

      {picker && (
        <Sheet title={picker.parentKey ? 'Add sub-drill' : 'Add drill'} onClose={() => setPicker(null)} testId="drill-picker">
          <button type="button" className="btn secondary wide" data-testid="picker-blank" onClick={async () => {
            const nodes = nodeOps.add(tpl.nodes, { parentKey: picker.parentKey, name: picker.parentKey ? 'New sub-drill' : 'New drill', drillId: null, category: null, setSize: 10, statFields: [] });
            setPicker(null); if (await save(nodes)) setEditKey(nodes.at(-1)!.key);
          }}>New drill</button>
          {library.length > 0 && <h3>From your drill library</h3>}
          <ul className="plain">
            {library.map((d) => (
              <li key={d.id}><button type="button" className="btn ghost wide picker-row" data-testid="picker-drill" onClick={async () => {
                setPicker(null);
                await save(nodeOps.add(tpl.nodes, nodeFromDrill(d, picker.parentKey)));
              }}><CategoryIcon category={groupOf(d)} size={20} /> {d.name} <span className="meta">{kindOf(d) === 'lift' ? liftTargetText(d.lift) : d.category ? CATEGORY_LABEL[d.category] : 'Check-off'}</span></button></li>
            ))}
          </ul>
          {WORKOUT_CATEGORIES.map((c) => (
            <Fragment key={c}>
              <h3 className="picker-group"><CategoryIcon category={c} size={20} /> {WORKOUT_CATEGORY_LABEL[c]}</h3>
              <div className="qa-chips">
                {DRILL_PRESETS.filter((p) => p.group === c).map((p) => (
                  <button key={p.id} type="button" className={`qa-chip c-${c}`} data-testid="picker-preset" onClick={async () => { const pk = picker.parentKey; setPicker(null); await save(nodeOps.add(tpl.nodes, nodeFromPreset(p, pk))); }}>
                    <Plus size={16} aria-hidden="true" /> <span>{p.name}</span>
                  </button>
                ))}
              </div>
            </Fragment>
          ))}
        </Sheet>
      )}
      {sched && <AddToScheduleSheet template={{ ...tpl, name: name ?? tpl.name }} onClose={() => setSched(false)} onDone={(r) => { setSched(false); setToast({ text: `Added to ${r.date}${r.start !== null ? ` · ${minutesToHhmm(r.start)}` : ''}`, view: r.date }); }} />}
      {deleting && (
        <Confirm title={`Remove “${deleting.name}”?`} action="Remove"
          body={tpl.nodes.some((n) => n.parentKey === deleting.key) ? 'Its sub-drills are removed too. Scheduled copies and logged shots are not affected.' : 'Scheduled copies and logged shots are not affected.'}
          onCancel={() => setDelKey(null)} onConfirm={() => { const k = deleting.key; setDelKey(null); void save(nodeOps.remove(tpl.nodes, k)); }} />
      )}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : toast.view ? 'View' : undefined} onAction={() => { if (toast.undo) toast.undo(); else if (toast.view) location.hash = `/schedule/${toast.view}`; setToast(null); }} testId="builder-toast" />}
    </section>
  );
}

/** Set-size sheet (DESIGN-SPEC §9.16): stepper + presets 5/10/15/20/Custom + "Use N shots". */
function SetSizeSheet(props: { name: string; value: number; onClose: () => void; onUse: (n: number) => void }) {
  const [v, setV] = useState(props.value);
  return (
    <Sheet title={props.name} onClose={props.onClose} testId="setsize-sheet">
      <p className="overline sheet-sub">Shots per spot / set</p>
      <SetSizePicker value={v} onChange={setV} testId="node-setsize" />
      <p className="meta">Remembered as this drill’s default. Adjustable any time; never fixed.</p>
      <button type="button" className="btn primary xl" onClick={() => props.onUse(v)} data-testid="setsize-use">Use {v} shots</button>
    </Sheet>
  );
}

/** "Edit drill (this day only)" on the schedule: the same editor as the builder, in a sheet. */
export function NodeSheet(props: { node: EditableDrill; title?: string; onClose: () => void; onSave: (p: DrillPatch) => Promise<void> }) {
  return (
    <Sheet title={props.title ?? 'Edit drill'} onClose={props.onClose} testId="node-sheet">
      <DrillEditor node={props.node} onClose={props.onClose} onSave={props.onSave} />
    </Sheet>
  );
}
