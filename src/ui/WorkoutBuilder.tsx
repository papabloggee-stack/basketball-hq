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
import { addDrill, saveTemplate, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { clearDraft, emitGlobalToast, loadDraft, saveDraft } from './drafts';
import { Confirm, DisabledHint, EmptyState, SetSizePicker, Sheet, Toast } from './kit';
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
/** "+ Custom drill" blank template for the inline editor (L8: never written until Add drill is tapped). */
export function customNode(group: WorkoutCategory, parentKey: string | null = null): Omit<TemplateNode, 'key' | 'sortOrder'> {
  const base = { parentKey, name: 'Custom drill', drillId: null, setSize: 10, statFields: [], notes: '', group };
  if (group === 'gym') return { ...base, kind: 'lift', category: null, lift: { sets: 3, reps: '8', weightKg: null, bodyweight: false, restSec: 90 } };
  if (group === 'handling') return { ...base, kind: 'skill', category: null, targetMinutes: 5 };
  return { ...base, kind: 'shooting', category: group === 'finishing' ? 'finishing' : 'three' };
}
function blankEditable(group: WorkoutCategory): EditableDrill {
  const c = customNode(group);
  return { name: '', category: c.category, setSize: c.setSize, statFields: [], notes: '', kind: c.kind, group: c.group, lift: c.lift, targetMinutes: c.targetMinutes };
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

export interface WorkoutBuilderDraft {
  name: string;
  description: string;
  category?: WorkoutCategory;
  targetMinutes: string;
  nodes: TemplateNode[];
  pendingNew?: { parentKey: string | null; draft: EditableDrill } | null;
  editingKey?: string | null;
  editingDraft?: EditableDrill | null;
}

export function workoutDraftKey(templateId: string): string {
  return `workout:${templateId}`;
}

export function WorkoutBuilder(props: { templateId: string; back: () => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const tpl = useLiveQuery(() => tb.templates.get(props.templateId), [props.templateId]) as WorkoutTemplate | undefined;
  const library = useLiveQuery(() => tb.drills.orderBy('name').filter((d) => !d.deletedAt).toArray(), [], [] as Drill[]);

  const draftKey = workoutDraftKey(props.templateId);
  const [initialized, setInitialized] = useState(false);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);

  const [name, setName] = useState('');
  const [focus, setFocus] = useState('');
  const [category, setCategory] = useState<WorkoutCategory | undefined>(undefined);
  const [minutes, setMinutes] = useState('');
  const [nodes, setNodes] = useState<TemplateNode[]>([]);

  const [err, setErr] = useState<string | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [pendingNew, setPendingNew] = useState<{ parentKey: string | null; draft: EditableDrill } | null>(null);
  const pendingDraftRef = useRef<{ draft: EditableDrill; dirty: boolean; patch: DrillPatch | null } | null>(null);
  const editingDraftRef = useRef<{ key: string; draft: EditableDrill; dirty: boolean; patch: DrillPatch | null } | null>(null);
  const [unsavedPrompt, setUnsavedPrompt] = useState<{
    mode: 'new' | 'edit';
    draft: EditableDrill;
    patch: DrillPatch | null;
    editKey?: string;
  } | null>(null);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);

  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [sizeKey, setSizeKey] = useState<string | null>(null);
  const [delKey, setDelKey] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ parentKey: string | null } | null>(null);
  const [qaTab, setQaTab] = useState<WorkoutCategory | null>(null);
  const [sched, setSched] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; view?: string } | null>(null);
  const newCardRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Initialize from localStorage draft if present, otherwise from committed template
  useEffect(() => {
    if (!tpl || initialized) return;
    const saved = loadDraft<WorkoutBuilderDraft>(draftKey);
    if (saved) {
      setName(saved.name);
      setFocus(saved.description);
      setCategory(saved.category);
      setMinutes(saved.targetMinutes);
      setNodes(saved.nodes);
      if (saved.pendingNew) setPendingNew(saved.pendingNew);
      if (saved.editingKey) setEditKey(saved.editingKey);
      setHasUnsavedDraft(true);
      setDraftRestored(true);
    } else {
      setName(tpl.name);
      setFocus(tpl.description ?? '');
      setCategory(tpl.category);
      setMinutes(tpl.targetMinutes ? String(tpl.targetMinutes) : '');
      setNodes(tpl.nodes);
      setHasUnsavedDraft(false);
      setDraftRestored(false);
    }
    setInitialized(true);
  }, [tpl, initialized, draftKey]);

  const persistDraft = (next: Partial<WorkoutBuilderDraft>) => {
    const full: WorkoutBuilderDraft = {
      name: next.name ?? name,
      description: next.description ?? focus,
      category: 'category' in next ? next.category : category,
      targetMinutes: next.targetMinutes ?? minutes,
      nodes: next.nodes ?? nodes,
      pendingNew: 'pendingNew' in next ? next.pendingNew : pendingNew,
      editingKey: 'editingKey' in next ? next.editingKey : editKey,
      editingDraft: 'editingDraft' in next ? next.editingDraft : editingDraftRef.current?.draft ?? null,
    };
    saveDraft(draftKey, full);
    setHasUnsavedDraft(true);
  };

  useEffect(() => {
    if (pendingNew) {
      requestAnimationFrame(() => {
        const card = newCardRef.current;
        if (!card) return;
        // Keep the editor's Cancel / Add drill buttons above the sticky Save workout bar (L2 at 360px).
        const bar = document.querySelector<HTMLElement>('[data-testid="savebar"]');
        const limit = (bar ? bar.getBoundingClientRect().top : window.innerHeight) - 12;
        const cb = card.getBoundingClientRect();
        if (cb.bottom > limit) window.scrollBy({ top: cb.bottom - limit, behavior: 'smooth' });
        else if (cb.top < 64) window.scrollBy({ top: cb.top - 64, behavior: 'smooth' });
      });
    }
  }, [pendingNew !== null]);

  if (tpl === undefined || !initialized) return <p className="meta screen">Loading…</p>;
  if (!tpl) return <EmptyState title="Workout not found" body="It may have been deleted."><button type="button" className="btn secondary" onClick={props.back}>Back</button></EmptyState>;

  const nameOk = name.trim().length > 0;
  const trimmedMin = minutes.trim();
  const minutesBad = trimmedMin !== '' && (!/^\d+$/.test(trimmedMin) || Number(trimmedMin) < 1 || Number(trimmedMin) > LIFT_LIMITS.maxMinutes);
  const parsedMinutes = trimmedMin === '' ? null : minutesBad ? null : Number(trimmedMin);
  const wCat = inferWorkoutCategory(category, nodes);
  const tab = qaTab ?? wCat;
  const tree = orderTree(nodes, (n) => n.key, (n) => n.parentKey);
  const nTop = nodes.filter((n) => !n.parentKey).length;
  const est = estimateMinutes(nodes);
  const editorOpen = !!pendingNew || !!editKey;

  const updateNodes = (nextNodes: TemplateNode[]) => {
    setNodes(nextNodes);
    persistDraft({ nodes: nextNodes });
  };

  const quickAdd = (n: Omit<TemplateNode, 'key' | 'sortOrder'>) => {
    const prev = nodes;
    const next = nodeOps.add(nodes, n);
    const added = next.at(-1)!;
    updateNodes(next);
    setHighlightKey(added.key);
    window.setTimeout(() => setHighlightKey((k) => (k === added.key ? null : k)), 1200);
    setToast({
      text: `Added ${n.name}`,
      undo: () => updateNodes(prev),
    });
  };

  const openInlineNew = (group: WorkoutCategory, parentKey: string | null = null) => {
    setEditKey(null);
    editingDraftRef.current = null;
    const blank = blankEditable(group);
    const nextPending = { parentKey, draft: blank };
    pendingDraftRef.current = { draft: blank, dirty: false, patch: null };
    setPendingNew(nextPending);
    persistDraft({ pendingNew: nextPending, editingKey: null, editingDraft: null });
  };

  const commitNewDrill = (patch: DrillPatch) => {
    const parentKey = pendingNew?.parentKey ?? null;
    const prev = nodes;
    const next = nodeOps.add(nodes, {
      parentKey,
      name: patch.name,
      drillId: null,
      category: patch.category,
      setSize: patch.setSize ?? 10,
      statFields: patch.statFields,
      notes: patch.notes,
      kind: patch.kind,
      group: patch.group,
      lift: patch.lift,
      targetMinutes: patch.targetMinutes,
    });
    const added = next.at(-1)!;
    setNodes(next);
    setPendingNew(null);
    pendingDraftRef.current = null;
    persistDraft({ nodes: next, pendingNew: null });
    setHighlightKey(added.key);
    window.setTimeout(() => setHighlightKey((k) => (k === added.key ? null : k)), 1200);
    setToast({
      text: `Added ${patch.name}`,
      undo: () => updateNodes(prev),
    });
  };

  const commitEditDrill = (key: string, patch: DrillPatch) => {
    const next = nodeOps.patch(nodes, key, patch);
    setNodes(next);
    setEditKey(null);
    editingDraftRef.current = null;
    persistDraft({ nodes: next, editingKey: null, editingDraft: null });
    setToast({ text: `Saved ${patch.name}` });
  };

  const commitWorkoutToLibrary = async (finalNodes: TemplateNode[]) => {
    if (!nameOk) {
      nameInputRef.current?.focus();
      return;
    }
    if (minutesBad) return;
    setErr(null);
    try {
      await saveTemplate(db, tpl.id, {
        name: name.trim(),
        description: focus,
        category,
        targetMinutes: parsedMinutes ?? undefined,
        nodes: finalNodes,
      });
      // Sync newly added workout drills into the Drill Library if not already present (case-insensitive)
      const existingNames = new Set(library.map((d) => d.name.trim().toLowerCase()));
      for (const n of finalNodes) {
        const clean = n.name.trim();
        if (!clean || n.drillId || existingNames.has(clean.toLowerCase())) continue;
        existingNames.add(clean.toLowerCase());
        await addDrill(db, {
          name: clean,
          category: n.category,
          setSize: n.setSize,
          description: n.notes ?? '',
          statFields: n.statFields ?? [],
          kind: n.kind,
          group: n.group,
          lift: n.lift,
          targetMinutes: n.targetMinutes,
        });
      }
      clearDraft(draftKey);
      setHasUnsavedDraft(false);
      setPendingNew(null);
      setEditKey(null);
      pendingDraftRef.current = null;
      editingDraftRef.current = null;
      emitGlobalToast('Workout saved to library');
      props.back();
    } catch (e) {
      // §15.0: If final save fails, draft remains, editor stays open, no success toast.
      setErr(friendlyMessage(e));
    }
  };

  // L1 & §15.1: Save workout checks for pending inline drill before committing.
  const onTapSaveWorkout = () => {
    if (!nameOk) {
      nameInputRef.current?.focus();
      return;
    }
    if (pendingNew && pendingDraftRef.current && (pendingDraftRef.current.dirty || pendingDraftRef.current.draft.name.trim().length > 0)) {
      setUnsavedPrompt({
        mode: 'new',
        draft: pendingDraftRef.current.draft,
        patch: pendingDraftRef.current.patch,
      });
      return;
    }
    if (editKey && editingDraftRef.current && editingDraftRef.current.dirty) {
      setUnsavedPrompt({
        mode: 'edit',
        draft: editingDraftRef.current.draft,
        patch: editingDraftRef.current.patch,
        editKey,
      });
      return;
    }
    void commitWorkoutToLibrary(nodes);
  };

  const discardDraft = () => {
    const prevDraft: WorkoutBuilderDraft = {
      name, description: focus, category, targetMinutes: minutes, nodes, pendingNew, editingKey: editKey,
    };
    clearDraft(draftKey);
    setName(tpl.name);
    setFocus(tpl.description ?? '');
    setCategory(tpl.category);
    setMinutes(tpl.targetMinutes ? String(tpl.targetMinutes) : '');
    setNodes(tpl.nodes);
    setPendingNew(null);
    setEditKey(null);
    setHasUnsavedDraft(false);
    setDraftRestored(false);
    setToast({
      text: 'Draft discarded',
      undo: () => {
        saveDraft(draftKey, prevDraft);
        setName(prevDraft.name);
        setFocus(prevDraft.description);
        setCategory(prevDraft.category);
        setMinutes(prevDraft.targetMinutes);
        setNodes(prevDraft.nodes);
        setPendingNew(prevDraft.pendingNew ?? null);
        setEditKey(prevDraft.editingKey ?? null);
        setHasUnsavedDraft(true);
      },
    });
  };

  const menuNode = nodes.find((n) => n.key === menuKey);
  const sizeNode = nodes.find((n) => n.key === sizeKey);
  const deleting = nodes.find((n) => n.key === delKey);
  const libFor = (g: WorkoutCategory) => library.filter((d) => groupOf(d) === g);

  const tplPreview: WorkoutTemplate = {
    ...tpl,
    name: name.trim() || tpl.name,
    description: focus,
    category,
    targetMinutes: parsedMinutes ?? undefined,
    nodes,
  };

  return (
    <section className={`screen builder${editorOpen ? ' builder-editor-open' : ''}`} aria-label="Workout builder">
      <div className="row between" style={{ alignItems: 'center', marginBottom: 4 }}>
        {hasUnsavedDraft ? (
          <span className="pill" data-testid="builder-draft-chip" style={{ fontSize: 'var(--v3-label-size)' }}>
            {draftRestored ? 'Draft restored' : 'Draft saved'}
          </span>
        ) : <span />}
        {hasUnsavedDraft && (
          <button type="button" className="btn ghost sm danger-text" onClick={discardDraft} data-testid="builder-discard-draft">
            Discard draft
          </button>
        )}
      </div>

      <label className="field inline-field">
        <span>Name</span>
        <input ref={nameInputRef} value={name} onChange={(e) => { setName(e.target.value); persistDraft({ name: e.target.value }); }} aria-invalid={!nameOk} data-testid="builder-name" />
      </label>
      {!nameOk && <p className="error" role="alert">Give the workout a name.</p>}

      <div className="cat-line">
        <span className="field-label">Type</span>
        <div className="cat-picker" role="radiogroup" aria-label="Workout type" data-testid="builder-cat">
          {WORKOUT_CATEGORIES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={wCat === c} className={`c-${c} ${wCat === c ? 'on' : ''}`} data-testid={`builder-cat-${c}`}
              onClick={() => { setQaTab(null); setCategory(c); persistDraft({ category: c }); }}>
              <CategoryIcon category={c} size={28} />
              <span>{WORKOUT_CATEGORY_LABEL[c]}</span>
            </button>
          ))}
        </div>
      </div>
      {!category && nodes.length > 0 && <p className="meta" data-testid="builder-cat-inferred">Type guessed from the drills. Tap one to set it.</p>}

      <div className="row2 builder-meta desk-only">
        <label className="field"><span>Focus / notes (optional)</span><input value={focus} onChange={(e) => { setFocus(e.target.value); persistDraft({ description: e.target.value }); }} placeholder="e.g. Game-speed 3s, legs day" maxLength={500} data-testid="builder-focus" /></label>
        <label className="field"><span>Target minutes</span><input inputMode="numeric" value={minutes} onChange={(e) => { setMinutes(e.target.value); persistDraft({ targetMinutes: e.target.value }); }} placeholder={est ? `about ${est}` : 'e.g. 60'} aria-invalid={minutesBad} data-testid="builder-minutes" /></label>
      </div>
      <div className="builder-notes-row compact-only">
        <button type="button" className="btn ghost notes-toggle" aria-expanded={notesOpen || !!focus.trim()} onClick={() => setNotesOpen((o) => !o)} data-testid="builder-notes-toggle">{focus.trim() && !notesOpen ? `Notes: ${focus}` : notesOpen ? '− Notes' : '+ Notes'}</button>
        <label className="minutes-inline"><span>Target</span><input inputMode="numeric" value={minutes} onChange={(e) => { setMinutes(e.target.value); persistDraft({ targetMinutes: e.target.value }); }} placeholder={est ? `about ${est}` : '—'} aria-label="Target minutes" aria-invalid={minutesBad} data-testid="builder-minutes-compact" /><span>min</span></label>
      </div>
      {notesOpen && <label className="field compact-only"><span className="sr-only">Focus / notes (optional)</span><input value={focus} onChange={(e) => { setFocus(e.target.value); persistDraft({ description: e.target.value }); }} placeholder="Focus / notes, e.g. Game-speed 3s" maxLength={500} data-testid="builder-focus-compact" /></label>}
      {minutesBad && <p className="error" role="alert">Target minutes must be a whole number from 1 to 600.</p>}
      {err && <p className="error" role="alert" data-testid="builder-error">{err}</p>}

      <div className="builder-count">
        <span className="overline">{nTop} drill{nTop === 1 ? '' : 's'} · {nodes.length - nTop} sub-drill{nodes.length - nTop === 1 ? '' : 's'}</span>
        {(parsedMinutes || est > 0) && <span className="meta" data-testid="builder-duration">{parsedMinutes ? `${parsedMinutes} min planned${est ? ` · about ${est} est.` : ''}` : `about ${est} min est.`}</span>}
      </div>
      {tree.length === 0 && !pendingNew && <EmptyState title="No drills yet" body="Tap a quick-add drill below (one tap adds it), or add a custom drill. Each drill can have sub-drills (e.g. spots)." />}

      <ol className="plain tree" data-testid="builder-tree">
        {tree.map(({ item: n, depth }) => {
          const kids = nodes.filter((k) => k.parentKey === n.key).length;
          const kind = kindOf(n);
          const group = groupOf(n);
          const sib = nodeOps.siblings(nodes, n.parentKey);
          const i = sib.findIndex((x) => x.key === n.key);
          const lastSub = depth === 1 && i === sib.length - 1;
          const editing = editKey === n.key;
          const meta = kind === 'lift' ? liftTargetText(n.lift) : kind === 'shooting' && n.category ? CATEGORY_LABEL[n.category] : n.targetMinutes ? `${n.targetMinutes} min` : 'Check-off';
          const isNew = highlightKey === n.key;
          return (
            <Fragment key={n.key}>
              <li className={`card node d${depth}${editing ? ' open' : ''}${isNew ? ' v3-row-highlight' : ''}`} data-testid="builder-node" data-depth={depth} data-kind={kind}>
                <button type="button" className="node-main" onClick={() => {
                  if (editing) { setEditKey(null); editingDraftRef.current = null; persistDraft({ editingKey: null, editingDraft: null }); }
                  else { setPendingNew(null); pendingDraftRef.current = null; setEditKey(n.key); persistDraft({ editingKey: n.key, pendingNew: null }); }
                }} aria-expanded={editing} data-testid="node-toggle">
                  <span className="node-title"><span data-testid="node-icon" data-category={group}><CategoryIcon category={group} size={18} /></span> <b>{n.name}</b></span>
                  <span className="meta">{meta}{kids ? ` · ${kids} sub-drills` : ''}{n.statFields?.length ? ` · ${n.statFields.map((f) => STAT_LABEL[f]).join(', ')}` : ''}</span>
                </button>
                {kind === 'shooting' && n.category ? (
                  <div className="size-chip" data-testid="node-size">
                    <button type="button" aria-label={`Fewer shots for ${n.name}`} disabled={n.setSize <= 1} onClick={() => updateNodes(nodeOps.patch(nodes, n.key, { setSize: n.setSize - 1 }))}><Minus size={18} /></button>
                    <button type="button" className="size-val" onClick={() => setSizeKey(n.key)} aria-label={`Set size for ${n.name}: ${n.setSize} shots`} data-testid="node-size-open"><b className="num">{n.setSize}</b><small>shots</small></button>
                    <button type="button" aria-label={`More shots for ${n.name}`} disabled={n.setSize >= 200} onClick={() => updateNodes(nodeOps.patch(nodes, n.key, { setSize: n.setSize + 1 }))}><Plus size={18} /></button>
                  </div>
                ) : kind === 'lift' && n.lift ? (
                  <div className="size-chip lift" data-testid="node-lift-size">
                    <button type="button" aria-label={`Fewer sets for ${n.name}`} disabled={n.lift.sets <= 1} onClick={() => updateNodes(nodeOps.patch(nodes, n.key, { lift: { ...n.lift!, sets: n.lift!.sets - 1 } }))} data-testid="node-sets-minus"><Minus size={18} /></button>
                    <button type="button" className="size-val" onClick={() => setEditKey(n.key)} aria-label={`${n.name}: ${n.lift.sets} sets of ${n.lift.reps}`}><b className="num" data-testid="node-sets-val">{n.lift.sets}×{n.lift.reps}</b><small>sets</small></button>
                    <button type="button" aria-label={`More sets for ${n.name}`} disabled={n.lift.sets >= LIFT_LIMITS.maxSets} onClick={() => updateNodes(nodeOps.patch(nodes, n.key, { lift: { ...n.lift!, sets: n.lift!.sets + 1 } }))} data-testid="node-sets-plus"><Plus size={18} /></button>
                  </div>
                ) : !kids && n.targetMinutes ? (
                  <div className="size-chip" data-testid="node-min-size">
                    <button type="button" aria-label={`Fewer minutes for ${n.name}`} disabled={n.targetMinutes <= 1} onClick={() => updateNodes(nodeOps.patch(nodes, n.key, { targetMinutes: n.targetMinutes! - 1 }))}><Minus size={18} /></button>
                    <button type="button" className="size-val" onClick={() => setEditKey(n.key)} aria-label={`${n.name}: ${n.targetMinutes} minutes`}><b className="num">{n.targetMinutes}</b><small>min</small></button>
                    <button type="button" aria-label={`More minutes for ${n.name}`} disabled={n.targetMinutes >= LIFT_LIMITS.maxMinutes} onClick={() => updateNodes(nodeOps.patch(nodes, n.key, { targetMinutes: n.targetMinutes! + 1 }))}><Plus size={18} /></button>
                  </div>
                ) : (
                  <button type="button" className="btn dashed sm size-add" onClick={() => setEditKey(n.key)} data-testid="node-add-size"><Plus size={16} /> Add target</button>
                )}
                <button type="button" className="icon-btn" aria-label={`More actions for ${n.name}`} onClick={() => setMenuKey(n.key)} data-testid="node-menu"><Ellipsis size={24} aria-hidden="true" /></button>
                {editing && (
                  <div style={{ gridColumn: '1 / -1', marginTop: 8 }}>
                    <div className="v3-eyebrow" style={{ color: 'var(--v3-accent-bright)', marginBottom: 6 }}>EDIT DRILL · UNSAVED CHANGES</div>
                    <DrillEditor
                      key={n.key}
                      inline
                      mode="edit"
                      node={asEditable(n)}
                      onClose={() => { setEditKey(null); editingDraftRef.current = null; persistDraft({ editingKey: null, editingDraft: null }); }}
                      onSave={(p) => commitEditDrill(n.key, p)}
                      onDraftChange={(d, dirty, patch) => {
                        editingDraftRef.current = { key: n.key, draft: d, dirty, patch };
                        if (dirty) persistDraft({ editingKey: n.key, editingDraft: d });
                      }}
                      actions={{
                        canUp: i > 0, canDown: i < sib.length - 1,
                        up: () => updateNodes(nodeOps.move(nodes, n.key, -1)),
                        down: () => updateNodes(nodeOps.move(nodes, n.key, 1)),
                        duplicate: () => { setEditKey(null); editingDraftRef.current = null; updateNodes(nodeOps.duplicate(nodes, n.key)); },
                        remove: () => { setEditKey(null); editingDraftRef.current = null; setDelKey(n.key); },
                      }}
                    />
                  </div>
                )}
              </li>
              {lastSub && <li className="card node d1 addrow"><button type="button" className="btn ghost accent-text" onClick={() => setPicker({ parentKey: n.parentKey })} data-testid="inline-add-sub"><Plus size={20} aria-hidden="true" /> Add sub-drill</button></li>}
            </Fragment>
          );
        })}
      </ol>

      {pendingNew && (
        <div
          ref={newCardRef}
          className="card"
          data-testid="inline-new-drill-card"
          style={{
            border: '1.5px solid var(--v3-accent-border)',
            background: 'var(--v3-bg-raised)',
            padding: 16,
            marginTop: 10,
            marginBottom: 14,
          }}
        >
          <div className="row between" style={{ marginBottom: 8 }}>
            <span className="v3-eyebrow" style={{ color: 'var(--v3-accent-bright)' }}>NEW DRILL · NOT ADDED YET</span>
            <span className="meta">Will be drill {nTop + 1}</span>
          </div>
          <DrillEditor
            inline
            mode="create"
            node={pendingNew.draft}
            onClose={() => { setPendingNew(null); pendingDraftRef.current = null; persistDraft({ pendingNew: null }); }}
            onSave={(p) => commitNewDrill(p)}
            onDraftChange={(d, dirty, patch) => {
              pendingDraftRef.current = { draft: d, dirty, patch };
              if (dirty) persistDraft({ pendingNew: { parentKey: pendingNew.parentKey, draft: d } });
            }}
          />
        </div>
      )}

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
            <button key={p.id} type="button" className={`qa-chip c-${p.group}`} onClick={() => quickAdd(nodeFromPreset(p))} data-testid="qa-chip" data-preset={p.id}>
              <Plus size={16} aria-hidden="true" /> <span>{p.name}</span>
              <small>{p.kind === 'lift' ? liftTargetText(p.lift).split(' · ')[0] : p.kind === 'shooting' ? `${p.setSize}/spot` : p.targetMinutes ? `${p.targetMinutes} min` : ''}</small>
            </button>
          ))}
          {libFor(tab).map((d) => (
            <button key={d.id} type="button" className={`qa-chip mine c-${tab}`} onClick={() => quickAdd(nodeFromDrill(d))} data-testid="qa-lib">
              <Plus size={16} aria-hidden="true" /> <span>{d.name}</span><small>My drill</small>
            </button>
          ))}
          <button type="button" className="qa-chip custom" onClick={() => openInlineNew(tab, null)} data-testid="qa-custom"><Pencil size={16} aria-hidden="true" /> <span>Custom drill</span></button>
        </div>
      </div>

      <div className="btn-row">
        <button type="button" className="btn secondary" onClick={() => openInlineNew(tab, null)} data-testid="builder-add-drill"><Plus size={20} aria-hidden="true" /> Add drill</button>
        <button type="button" className="btn ghost" onClick={() => setPicker({ parentKey: null })} data-testid="builder-pick-drill">From library</button>
      </div>
      <p className="meta" data-testid="builder-draft-hint">Draft kept on this phone. Tap Save workout to update your library.</p>

      <DisabledHint reason={!nameOk ? 'Give the workout a name' : minutesBad ? 'Fix target minutes (1–600)' : null} onFocusField={() => nameInputRef.current?.focus()} testId="builder-save-hint" />
      <div className="savebar" data-testid="savebar">
        <button type="button" className="btn secondary icon-sq" aria-label="Add to schedule" disabled={!nameOk} onClick={() => setSched(true)} data-testid="builder-schedule"><CalendarPlus size={24} aria-hidden="true" /></button>
        <button
          type="button"
          className={`btn ${editorOpen ? 'secondary' : 'primary'} xl`}
          disabled={!nameOk || minutesBad}
          onClick={onTapSaveWorkout}
          data-testid="builder-save"
        >
          <Check size={22} aria-hidden="true" /> Save workout
        </button>
      </div>

      {unsavedPrompt && (
        <div className="scrim center" style={{ zIndex: 75 }} data-testid="unsaved-drill-prompt">
          <div className="dialog" role="alertdialog" aria-modal="true" aria-label="You have an unsaved drill">
            <h2>You have an unsaved drill</h2>
            <p style={{ marginBottom: 10 }}>
              <b>{unsavedPrompt.draft.name.trim() || '(Untitled drill)'}</b>
              {' · '}
              {unsavedPrompt.draft.kind === 'lift' ? 'Gym lift' : unsavedPrompt.draft.category ? CATEGORY_LABEL[unsavedPrompt.draft.category] : 'Skill'}
              {unsavedPrompt.draft.kind === 'shooting' ? ` · ${unsavedPrompt.draft.setSize} shots/spot` : ''}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {unsavedPrompt.patch && (
                <button
                  type="button"
                  className="btn primary"
                  data-testid="unsaved-drill-add-and-save"
                  onClick={() => {
                    const p = unsavedPrompt.patch!;
                    let nextNodes = nodes;
                    if (unsavedPrompt.mode === 'new') {
                      nextNodes = nodeOps.add(nodes, {
                        parentKey: pendingNew?.parentKey ?? null,
                        name: p.name,
                        drillId: null,
                        category: p.category,
                        setSize: p.setSize ?? 10,
                        statFields: p.statFields,
                        notes: p.notes,
                        kind: p.kind,
                        group: p.group,
                        lift: p.lift,
                        targetMinutes: p.targetMinutes,
                      });
                    } else if (unsavedPrompt.editKey) {
                      nextNodes = nodeOps.patch(nodes, unsavedPrompt.editKey, p);
                    }
                    setUnsavedPrompt(null);
                    void commitWorkoutToLibrary(nextNodes);
                  }}
                >
                  {unsavedPrompt.mode === 'new' ? 'Add drill and save workout' : 'Save drill and save workout'}
                </button>
              )}
              <button
                type="button"
                className="btn secondary"
                data-testid="unsaved-drill-keep-editing"
                onClick={() => setUnsavedPrompt(null)}
              >
                Keep editing drill
              </button>
              <button
                type="button"
                className="btn ghost danger-text"
                data-testid="unsaved-drill-discard-and-save"
                onClick={() => {
                  setUnsavedPrompt(null);
                  setPendingNew(null);
                  setEditKey(null);
                  pendingDraftRef.current = null;
                  editingDraftRef.current = null;
                  void commitWorkoutToLibrary(nodes);
                }}
              >
                Discard drill and save workout
              </button>
            </div>
          </div>
        </div>
      )}

      {menuNode && (() => {
        const sib = nodeOps.siblings(nodes, menuNode.parentKey);
        const i = sib.findIndex((x) => x.key === menuNode.key);
        const close = () => setMenuKey(null);
        return (
          <Sheet title={menuNode.name} onClose={close} testId="node-menu-sheet">
            <ul className="plain menu-list">
              <li><button type="button" className="list-row nav" onClick={() => { close(); setEditKey(menuNode.key); }} data-testid="node-edit-details"><Pencil size={20} /> <span className="grow"><b>Edit details</b></span></button></li>
              <li><button type="button" className="list-row nav" disabled={i === 0} onClick={() => { close(); updateNodes(nodeOps.move(nodes, menuNode.key, -1)); }} data-testid="node-up"><ArrowUp size={20} /> <span className="grow"><b>Move up</b></span></button></li>
              <li><button type="button" className="list-row nav" disabled={i === sib.length - 1} onClick={() => { close(); updateNodes(nodeOps.move(nodes, menuNode.key, 1)); }} data-testid="node-down"><ArrowDown size={20} /> <span className="grow"><b>Move down</b></span></button></li>
              {!menuNode.parentKey && <li><button type="button" className="list-row nav" onClick={() => { close(); setPicker({ parentKey: menuNode.key }); }} data-testid="node-add-sub"><Plus size={20} /> <span className="grow"><b>Add sub-drill</b></span></button></li>}
              <li><button type="button" className="list-row nav" onClick={() => { close(); updateNodes(nodeOps.duplicate(nodes, menuNode.key)); }} data-testid="node-dup"><Copy size={20} /> <span className="grow"><b>Duplicate drill</b></span></button></li>
              <li><button type="button" className="list-row nav danger-text" onClick={() => { close(); setDelKey(menuNode.key); }} data-testid="node-del"><Trash2 size={20} /> <span className="grow"><b>Remove from workout</b></span></button></li>
            </ul>
          </Sheet>
        );
      })()}

      {sizeNode && <SetSizeSheet name={sizeNode.name} value={sizeNode.setSize} onClose={() => setSizeKey(null)} onUse={(n) => { setSizeKey(null); updateNodes(nodeOps.patch(nodes, sizeNode.key, { setSize: n })); }} />}

      {picker && (
        <Sheet title={picker.parentKey ? 'Add sub-drill' : 'Add drill'} onClose={() => setPicker(null)} testId="drill-picker">
          <button type="button" className="btn secondary wide" data-testid="picker-blank" onClick={() => {
            const parentKey = picker.parentKey;
            setPicker(null);
            openInlineNew(tab, parentKey);
          }}>New drill</button>
          {library.length > 0 && <h3>From your drill library</h3>}
          <ul className="plain">
            {library.map((d) => (
              <li key={d.id}><button type="button" className="btn ghost wide picker-row" data-testid="picker-drill" onClick={() => {
                setPicker(null);
                quickAdd(nodeFromDrill(d, picker.parentKey));
              }}><CategoryIcon category={groupOf(d)} size={20} /> {d.name} <span className="meta">{kindOf(d) === 'lift' ? liftTargetText(d.lift) : d.category ? CATEGORY_LABEL[d.category] : 'Check-off'}</span></button></li>
            ))}
          </ul>
          {WORKOUT_CATEGORIES.map((c) => (
            <Fragment key={c}>
              <h3 className="picker-group"><CategoryIcon category={c} size={20} /> {WORKOUT_CATEGORY_LABEL[c]}</h3>
              <div className="qa-chips">
                {DRILL_PRESETS.filter((p) => p.group === c).map((p) => (
                  <button key={p.id} type="button" className={`qa-chip c-${p.group}`} onClick={() => { setPicker(null); quickAdd(nodeFromPreset(p, picker.parentKey)); }}>
                    <Plus size={16} /> <span>{p.name}</span>
                  </button>
                ))}
              </div>
            </Fragment>
          ))}
        </Sheet>
      )}

      {sched && (
        <AddToScheduleSheet template={tplPreview} onClose={() => setSched(false)} onDone={({ date, start }) => {
          setSched(false);
          setToast({ text: `Added to ${date}${start !== null ? ` at ${minutesToHhmm(start)}` : ''}`, view: date });
        }} />
      )}

      {deleting && (
        <Confirm title={`Remove “${deleting.name}”?`} action="Remove"
          body={nodes.some((n) => n.parentKey === deleting.key) ? 'Its sub-drills are removed too. Scheduled copies and logged shots are not affected.' : 'Scheduled copies and logged shots are not affected.'}
          onCancel={() => setDelKey(null)} onConfirm={() => { const k = deleting.key; setDelKey(null); updateNodes(nodeOps.remove(nodes, k)); }} />
      )}
      {toast && <Toast text={toast.text} actionLabel={toast.undo ? 'Undo' : toast.view ? 'View' : undefined} onAction={() => { if (toast.undo) toast.undo(); else if (toast.view) location.hash = `/schedule/${toast.view}`; setToast(null); }} testId="builder-toast" />}
    </section>
  );
}

/** Set-size sheet (L9): closing after changing value asks Use N shots / Discard instead of silently discarding. */
function SetSizeSheet(props: { name: string; value: number; onClose: () => void; onUse: (n: number) => void }) {
  const [v, setV] = useState(props.value);
  return (
    <Sheet
      title={props.name}
      onClose={props.onClose}
      testId="setsize-sheet"
      dirty={v !== props.value}
      keepDraftLabel={`Use ${v} shots`}
      onKeepDraft={() => props.onUse(v)}
      onDiscard={props.onClose}
    >
      <p className="overline sheet-sub">Shots per spot / set</p>
      <SetSizePicker value={v} onChange={setV} testId="node-setsize" />
      <p className="meta">Remembered as this drill’s default. Adjustable any time; never fixed.</p>
      <button type="button" className="btn primary xl" onClick={() => props.onUse(v)} data-testid="setsize-use">Use {v} shots</button>
    </Sheet>
  );
}

/** "Edit drill (this day only)" on the schedule: the same editor as the builder, in a sheet. */
export function NodeSheet(props: { node: EditableDrill; title?: string; mode?: 'create' | 'edit'; draftKey?: string; onClose: () => void; onSave: (p: DrillPatch) => Promise<void> }) {
  const key = props.draftKey ?? `node-sheet:${props.title ?? 'edit'}:${props.node.name}`;
  const [savedDraft] = useState(() => loadDraft<EditableDrill>(key));
  const [restored] = useState(!!savedDraft);
  const [dirty, setDirty] = useState(!!savedDraft);
  const latest = useRef<EditableDrill | null>(savedDraft);
  return (
    <Sheet
      title={props.title ?? 'Edit drill'}
      onClose={props.onClose}
      testId="node-sheet"
      dirty={dirty}
      onKeepDraft={() => { if (latest.current) saveDraft<EditableDrill>(key, latest.current); props.onClose(); }}
      onDiscard={() => { clearDraft(key); props.onClose(); }}
    >
      {restored && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }} data-testid="node-sheet-draft-chip">Draft restored</span>}
      <DrillEditor
        node={savedDraft ? { ...props.node, ...savedDraft } : props.node}
        mode={props.mode ?? 'edit'}
        onClose={props.onClose}
        onSave={async (p) => { clearDraft(key); await props.onSave(p); }}
        onDraftChange={(d, dd) => { latest.current = d; setDirty(dd || restored); if (dd) saveDraft<EditableDrill>(key, d); }}
      />
    </Sheet>
  );
}
