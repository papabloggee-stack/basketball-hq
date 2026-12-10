import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useEffect, useRef, useState } from 'react';
import { newId } from '../domain/ids';
import { CATEGORY_LABEL } from '../domain/types';
import { STAT_LABEL, estimateMinutes, minutesToHhmm, orderTree, type Drill, type TemplateNode, type WorkoutTemplate } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import { saveTemplate, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { Confirm, EmptyState, SetSizePicker, Sheet, Toast } from './kit';
import { CategorySelect, StatFieldPicker } from './TrainScreen';
import { AddToScheduleSheet } from './AddToSchedule';
import { ArrowDown, ArrowUp, CalendarPlus, Check, Copy, Ellipsis, Minus, Pencil, Plus, Trash2 } from './icons';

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
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [sizeKey, setSizeKey] = useState<string | null>(null);
  const [delKey, setDelKey] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ parentKey: string | null } | null>(null);
  const [sched, setSched] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; view?: string } | null>(null);
  const nameTimer = useRef<number | undefined>(undefined);

  useEffect(() => { if (tpl && name === null) setName(tpl.name); }, [tpl, name]);
  if (tpl === undefined) return <p className="meta screen">Loading…</p>;
  if (!tpl) return <EmptyState title="Workout not found" body="It may have been deleted."><button type="button" className="btn secondary" onClick={props.back}>Back</button></EmptyState>;

  const save = async (nodes: TemplateNode[]) => { setErr(null); try { await saveTemplate(db, tpl.id, { nodes }); } catch (e) { setErr(friendlyMessage(e)); } };
  const saveName = async (v: string) => { try { setErr(null); await saveTemplate(db, tpl.id, { name: v }); return true; } catch (e) { setErr(friendlyMessage(e)); return false; } };
  const onName = (v: string) => {
    setName(v);
    window.clearTimeout(nameTimer.current);
    if (v.trim()) nameTimer.current = window.setTimeout(() => void saveName(v), 400);
  };
  const tree = orderTree(tpl.nodes, (n) => n.key, (n) => n.parentKey);
  const nTop = tpl.nodes.filter((n) => !n.parentKey).length;
  const est = estimateMinutes(tpl.nodes);
  const byKey = (k: string | null) => tpl.nodes.find((n) => n.key === k) ?? null;
  const editing = byKey(editKey), deleting = byKey(delKey), menuNode = byKey(menuKey), sizeNode = byKey(sizeKey);
  const nameOk = (name ?? tpl.name).trim().length > 0;
  const finish = async () => { window.clearTimeout(nameTimer.current); if (!nameOk) return; if (await saveName(name ?? tpl.name)) props.back(); };

  return (
    <section className="screen builder" aria-label="Workout builder">
      <label className="field"><span>Workout name</span><input value={name ?? ''} onChange={(e) => onName(e.target.value)} aria-invalid={!nameOk} data-testid="builder-name" /></label>
      {!nameOk && <p className="error" role="alert">Give the workout a name.</p>}
      {err && <p className="error" role="alert" data-testid="builder-error">{err}</p>}
      <div className="builder-count"><span className="overline">{nTop} drill{nTop === 1 ? '' : 's'} · {tpl.nodes.length - nTop} sub-drill{tpl.nodes.length - nTop === 1 ? '' : 's'}</span>{est > 0 && <span className="meta">≈ {est} min est.</span>}</div>
      {tree.length === 0 && <EmptyState title="No drills yet" body="Add drills below. Each can have sub-drills (e.g. spots)." />}
      <ol className="plain tree" data-testid="builder-tree">
        {tree.map(({ item: n, depth }) => {
          const kids = tpl.nodes.filter((k) => k.parentKey === n.key).length;
          const lastSub = depth === 1 && !tpl.nodes.some((k) => k.parentKey === n.parentKey && k.sortOrder > n.sortOrder);
          return (
            <Fragment key={n.key}>
            <li className={`card node d${depth}`} data-testid={depth ? 'builder-subdrill' : 'builder-drill'}>
              <button type="button" className="node-main" onClick={() => setEditKey(n.key)} data-testid="node-edit">
                <b>{n.name}</b>
                <span className="meta">{n.category ? CATEGORY_LABEL[n.category] : 'Check-off only'}{kids ? ` · ${kids} sub-drills` : ''}{n.statFields?.length ? ` · ${n.statFields.map((f) => STAT_LABEL[f]).join(', ')}` : ''}</span>
              </button>
              {n.category ? (
                <div className="size-chip" data-testid="node-size">
                  <button type="button" aria-label={`Fewer shots for ${n.name}`} disabled={n.setSize <= 1} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { setSize: n.setSize - 1 }))}><Minus size={18} /></button>
                  <button type="button" className="size-val" onClick={() => setSizeKey(n.key)} aria-label={`Set size for ${n.name}: ${n.setSize} shots`} data-testid="node-size-open"><b className="num">{n.setSize}</b><small>shots</small></button>
                  <button type="button" aria-label={`More shots for ${n.name}`} disabled={n.setSize >= 200} onClick={() => save(nodeOps.patch(tpl.nodes, n.key, { setSize: n.setSize + 1 }))}><Plus size={18} /></button>
                </div>
              ) : (
                <button type="button" className="btn dashed sm size-add" onClick={() => setEditKey(n.key)} data-testid="node-add-size"><Plus size={16} /> Add set size</button>
              )}
              <button type="button" className="icon-btn" aria-label={`More actions for ${n.name}`} onClick={() => setMenuKey(n.key)} data-testid="node-menu"><Ellipsis size={24} aria-hidden="true" /></button>
            </li>
            {lastSub && <li className="card node d1 addrow"><button type="button" className="btn ghost accent-text" onClick={() => setPicker({ parentKey: n.parentKey })} data-testid="inline-add-sub"><Plus size={20} aria-hidden="true" /> Add sub-drill</button></li>}
            </Fragment>
          );
        })}
      </ol>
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
            setPicker(null); await save(nodes); setEditKey(nodes.at(-1)!.key);
          }}>New drill</button>
          {library.length > 0 && <h3>From your drill library</h3>}
          <ul className="plain">
            {library.map((d) => (
              <li key={d.id}><button type="button" className="btn ghost wide" data-testid="picker-drill" onClick={async () => {
                setPicker(null);
                await save(nodeOps.add(tpl.nodes, { parentKey: picker.parentKey, name: d.name, drillId: d.id, category: d.category, setSize: d.setSize, statFields: [...(d.statFields ?? [])], notes: d.description }));
              }}>{d.name} <span className="meta">{d.category ? CATEGORY_LABEL[d.category] : 'Check-off'}</span></button></li>
            ))}
          </ul>
        </Sheet>
      )}
      {editing && <NodeSheet node={editing} onClose={() => setEditKey(null)} onSave={(p) => save(nodeOps.patch(tpl.nodes, editing.key, p))} />}
      {sched && <AddToScheduleSheet template={{ ...tpl, name: name ?? tpl.name }} onClose={() => setSched(false)} onDone={(r) => { setSched(false); setToast({ text: `Added to ${r.date}${r.start !== null ? ` · ${minutesToHhmm(r.start)}` : ''}`, view: r.date }); }} />}
      {deleting && (
        <Confirm title={`Remove “${deleting.name}”?`} action="Remove"
          body={tpl.nodes.some((n) => n.parentKey === deleting.key) ? 'Its sub-drills are removed too. Scheduled copies and logged shots are not affected.' : 'Scheduled copies and logged shots are not affected.'}
          onCancel={() => setDelKey(null)} onConfirm={() => { const k = deleting.key; setDelKey(null); void save(nodeOps.remove(tpl.nodes, k)); }} />
      )}
      {toast && <Toast text={toast.text} actionLabel="View" onAction={() => { location.hash = `/schedule/${toast.view}`; setToast(null); }} testId="builder-toast" />}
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
