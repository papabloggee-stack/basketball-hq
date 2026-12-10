import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { newId } from '../domain/ids';
import { CATEGORY_LABEL } from '../domain/types';
import { STAT_LABEL, orderTree, type Drill, type TemplateNode, type WorkoutTemplate } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import { saveTemplate, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, SetSizePicker, Sheet } from './kit';
import { CategorySelect, StatFieldPicker } from './TrainScreen';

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
  const [err, setErr] = useState<string | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [delKey, setDelKey] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ parentKey: string | null } | null>(null);
  const nameTimer = useRef<number | undefined>(undefined);

  useEffect(() => { if (tpl && name === null) setName(tpl.name); }, [tpl, name]);
  if (tpl === undefined) return <p className="muted">Loading…</p>;
  if (!tpl) return <EmptyState title="Workout not found" body="It may have been deleted."><button type="button" onClick={props.back}>Back</button></EmptyState>;

  const save = async (nodes: TemplateNode[]) => { setErr(null); try { await saveTemplate(db, tpl.id, { nodes }); } catch (e) { setErr(friendlyMessage(e)); } };
  const onName = (v: string) => {
    setName(v);
    window.clearTimeout(nameTimer.current);
    nameTimer.current = window.setTimeout(async () => { try { setErr(null); await saveTemplate(db, tpl.id, { name: v }); } catch (e) { setErr(friendlyMessage(e)); } }, 400);
  };
  const tree = orderTree(tpl.nodes, (n) => n.key, (n) => n.parentKey);
  const editing = tpl.nodes.find((n) => n.key === editKey) ?? null;
  const deleting = tpl.nodes.find((n) => n.key === delKey) ?? null;

  return (
    <section className="screen" aria-labelledby="wb-h">
      <button type="button" className="ghost" onClick={props.back} data-testid="builder-back">‹ Workouts</button>
      <h1 id="wb-h" className="sr-only">Edit workout</h1>
      <label className="field"><span>Workout name</span><input value={name ?? ''} onChange={(e) => onName(e.target.value)} data-testid="builder-name" /></label>
      {err && <p className="error" role="alert" data-testid="builder-error">{err}</p>}
      {tree.length === 0 && <EmptyState title="No drills yet" body="Add drills below. Each can have sub-drills (e.g. spots)." />}
      <ol className="plain tree" data-testid="builder-tree">
        {tree.map(({ item: n, depth }) => {
          const sib = nodeOps.siblings(tpl.nodes, n.parentKey);
          const i = sib.findIndex((s) => s.key === n.key);
          return (
            <li key={n.key} className={`card node d${depth}`} data-testid={depth ? 'builder-subdrill' : 'builder-drill'}>
              <button type="button" className="node-main" onClick={() => setEditKey(n.key)} data-testid="node-edit">
                <b>{n.name}</b>
                <span className="muted">{n.category ? `${CATEGORY_LABEL[n.category]} · ${n.setSize} per spot` : 'Check-off'}{n.statFields?.length ? ` · ${n.statFields.map((f) => STAT_LABEL[f]).join(', ')}` : ''}</span>
              </button>
              <div className="row-actions">
                <button type="button" className="icon" aria-label={`Move ${n.name} up`} disabled={i === 0} onClick={() => save(nodeOps.move(tpl.nodes, n.key, -1))} data-testid="node-up">↑</button>
                <button type="button" className="icon" aria-label={`Move ${n.name} down`} disabled={i === sib.length - 1} onClick={() => save(nodeOps.move(tpl.nodes, n.key, 1))} data-testid="node-down">↓</button>
                <button type="button" className="icon" aria-label={`Duplicate ${n.name}`} onClick={() => save(nodeOps.duplicate(tpl.nodes, n.key))} data-testid="node-dup">⧉</button>
                {!n.parentKey && <button type="button" className="ghost sm" onClick={() => setPicker({ parentKey: n.key })} data-testid="node-add-sub">+ Sub-drill</button>}
                <button type="button" className="icon danger-text" aria-label={`Delete ${n.name}`} onClick={() => setDelKey(n.key)} data-testid="node-del">✕</button>
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className="primary" onClick={() => setPicker({ parentKey: null })} data-testid="builder-add-drill">+ Add drill</button>
      <p className="muted">Changes save automatically. Already-scheduled copies don’t change.</p>

      {picker && (
        <Sheet title={picker.parentKey ? 'Add sub-drill' : 'Add drill'} onClose={() => setPicker(null)} testId="drill-picker">
          <button type="button" className="secondary" data-testid="picker-blank" onClick={async () => {
            const nodes = nodeOps.add(tpl.nodes, { parentKey: picker.parentKey, name: picker.parentKey ? 'New sub-drill' : 'New drill', drillId: null, category: null, setSize: 10, statFields: [] });
            setPicker(null); await save(nodes); setEditKey(nodes.at(-1)!.key);
          }}>Blank drill</button>
          {library.length > 0 && <h3>From your drill library</h3>}
          <ul className="plain">
            {library.map((d) => (
              <li key={d.id}><button type="button" className="ghost wide" data-testid="picker-drill" onClick={async () => {
                setPicker(null);
                await save(nodeOps.add(tpl.nodes, { parentKey: picker.parentKey, name: d.name, drillId: d.id, category: d.category, setSize: d.setSize, statFields: [...(d.statFields ?? [])], notes: d.description }));
              }}>{d.name} <span className="muted">{d.category ? CATEGORY_LABEL[d.category] : 'Check-off'}</span></button></li>
            ))}
          </ul>
        </Sheet>
      )}
      {editing && <NodeSheet node={editing} onClose={() => setEditKey(null)} onSave={(p) => save(nodeOps.patch(tpl.nodes, editing.key, p))} />}
      {deleting && (
        <Confirm title={`Delete “${deleting.name}”?`} action="Delete"
          body={tpl.nodes.some((n) => n.parentKey === deleting.key) ? 'Its sub-drills are deleted too. Scheduled copies and logged shots are not affected.' : 'Scheduled copies and logged shots are not affected.'}
          onCancel={() => setDelKey(null)} onConfirm={() => { const k = deleting.key; setDelKey(null); void save(nodeOps.remove(tpl.nodes, k)); }} />
      )}
    </section>
  );
}

export function NodeSheet(props: { node: { name: string; category: TemplateNode['category']; setSize: number; statFields?: TemplateNode['statFields']; notes?: string }; title?: string; onClose: () => void; onSave: (p: Partial<TemplateNode>) => Promise<void> }) {
  const [name, setName] = useState(props.node.name);
  const [cat, setCat] = useState(props.node.category);
  const [size, setSize] = useState(props.node.setSize);
  const [stats, setStats] = useState(props.node.statFields ?? []);
  const [notes, setNotes] = useState(props.node.notes ?? '');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Sheet title={props.title ?? 'Edit drill'} onClose={props.onClose} testId="node-sheet">
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} data-testid="node-name" /></label>
      <label className="field"><span>Shooting (makes / attempts)</span><CategorySelect value={cat} onChange={setCat} testId="node-category" /></label>
      {cat && <><span className="field">Shots per spot</span><SetSizePicker value={size} onChange={setSize} testId="node-setsize" /></>}
      <span className="field">Extra stats to log</span>
      <StatFieldPicker value={stats} onChange={setStats} testId="node-stats" />
      <label className="field"><span>Notes</span><input value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="node-notes" /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <button type="button" className="primary" data-testid="node-save" onClick={async () => {
        if (!name.trim()) { setErr('Name is required.'); return; }
        try { await props.onSave({ name: name.trim(), category: cat, setSize: size, statFields: stats, notes }); props.onClose(); } catch (e) { setErr(friendlyMessage(e)); }
      }}>Save</button>
    </Sheet>
  );
}
