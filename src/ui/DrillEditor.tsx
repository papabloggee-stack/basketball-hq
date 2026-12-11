import { useState } from 'react';
import { CATEGORY_LABEL, SHOT_CATEGORIES, type ShotCategory } from '../domain/types';
import {
  DRILL_KINDS, DRILL_KIND_LABEL, LIFT_LIMITS, WORKOUT_CATEGORIES, WORKOUT_CATEGORY_LABEL, fmtKg, groupOf, kindOf,
  type DrillKind, type LiftTarget, type StatField, type TemplateNode, type WorkoutCategory,
} from '../domain/workouts';
import { checkLiftTarget, parseWeight } from '../domain/lifts';
import { ValidationError, friendlyMessage } from '../db/errors';
import { CategoryIcon } from './categoryIcons';
import { SetSizePicker } from './kit';
import { StatFieldPicker } from './TrainScreen';
import { ArrowDown, ArrowUp, Copy, Trash2 } from './icons';

/** What the editor works on (a template node, or a scheduled drill entry mapped to the same shape). */
export interface EditableDrill {
  name: string;
  category: ShotCategory | null;
  setSize: number;
  statFields?: StatField[];
  notes?: string;
  kind?: DrillKind;
  group?: WorkoutCategory;
  lift?: LiftTarget | null;
  targetMinutes?: number | null;
}
export type DrillPatch = Partial<Pick<TemplateNode, 'name' | 'category' | 'setSize' | 'statFields' | 'notes' | 'kind' | 'group' | 'lift' | 'targetMinutes'>>;

/**
 * Build the save patch from the editor state (pure, unit-tested). Switching type clears the other type's targets so a
 * drill is never half shooting / half lift. Throws a readable message on invalid input.
 */
export function buildDrillPatch(st: {
  name: string; kind: DrillKind; category: ShotCategory | null; setSize: number; stats: StatField[]; notes: string; group: WorkoutCategory;
  sets: number; reps: string; weight: string; bodyweight: boolean; rest: string; minutes: string;
}): DrillPatch {
  const name = st.name.trim();
  if (!name) throw new ValidationError('Name is required.');
  const base = { name, statFields: st.stats, notes: st.notes, group: st.group };
  if (st.kind === 'shooting') {
    if (!st.category) throw new ValidationError('Pick a shot type (3PT, mid-range, finishing or free throws).');
    return { ...base, kind: 'shooting', category: st.category, setSize: st.setSize, lift: null, targetMinutes: null };
  }
  if (st.kind === 'lift') {
    const w = parseWeight(st.bodyweight ? '' : st.weight);
    if (!w.ok) throw new ValidationError(w.error);
    const rest = st.rest.trim() === '' ? null : /^\d+$/.test(st.rest.trim()) ? Number(st.rest.trim()) : NaN;
    if (Number.isNaN(rest)) throw new ValidationError('Rest must be a whole number of seconds.');
    const lift: LiftTarget = { sets: st.sets, reps: st.reps.trim(), weightKg: w.value, bodyweight: st.bodyweight, restSec: rest };
    const e = checkLiftTarget(lift);
    if (e) throw new ValidationError(e);
    return { ...base, kind: 'lift', category: null, lift, targetMinutes: null };
  }
  const m = st.minutes.trim();
  if (m && !/^\d+$/.test(m)) throw new ValidationError('Minutes must be a whole number.');
  const minutes = m ? Number(m) : null;
  if (minutes !== null && (minutes < 1 || minutes > LIFT_LIMITS.maxMinutes)) throw new ValidationError(`Minutes must be 1–${LIFT_LIMITS.maxMinutes}.`);
  return { ...base, kind: 'skill', category: null, lift: null, targetMinutes: minutes };
}

/**
 * Drill editor (FSE-5): name, type (shooting / gym lift / timed-skill), its targets, category icon, extra stats, notes.
 * Used inline in the workout builder and inside the "Edit drill (this day only)" sheet on the schedule.
 */
export function DrillEditor(props: {
  node: EditableDrill;
  onSave: (p: DrillPatch) => Promise<void>;
  onClose: () => void;
  inline?: boolean;
  actions?: { up?: () => void; down?: () => void; duplicate?: () => void; remove?: () => void; canUp?: boolean; canDown?: boolean };
}) {
  const n = props.node;
  const [name, setName] = useState(n.name);
  const [kind, setKind] = useState<DrillKind>(kindOf(n));
  const [cat, setCat] = useState<ShotCategory | null>(n.category ?? null);
  const [size, setSize] = useState(n.setSize);
  const [stats, setStats] = useState<StatField[]>(n.statFields ?? []);
  const [notes, setNotes] = useState(n.notes ?? '');
  const [group, setGroup] = useState<WorkoutCategory>(groupOf(n));
  const [groupTouched, setGroupTouched] = useState(!!n.group);
  const [sets, setSets] = useState(n.lift?.sets ?? 3);
  const [reps, setReps] = useState(n.lift?.reps ?? '8');
  const [weight, setWeight] = useState(typeof n.lift?.weightKg === 'number' ? fmtKg(n.lift.weightKg) : '');
  const [bw, setBw] = useState(!!n.lift?.bodyweight);
  const [rest, setRest] = useState(n.lift?.restSec != null ? String(n.lift.restSec) : '');
  const [minutes, setMinutes] = useState(n.targetMinutes ? String(n.targetMinutes) : '');
  const [err, setErr] = useState<string | null>(null);

  const autoGroup = (k: DrillKind, c: ShotCategory | null) => { if (!groupTouched) setGroup(groupOf({ name, kind: k, category: c })); };
  const pickKind = (k: DrillKind) => {
    setKind(k);
    let c = cat;
    if (k === 'shooting' && !c) { c = group === 'finishing' ? 'finishing' : 'three'; setCat(c); }
    if (k !== 'shooting') c = null;
    autoGroup(k, c);
  };
  const pickCat = (c: ShotCategory | null) => {
    setCat(c);
    const k: DrillKind = c ? 'shooting' : kind === 'lift' ? 'lift' : 'skill';
    setKind(k);
    autoGroup(k, c);
  };
  const save = async () => {
    setErr(null);
    try {
      const patch = buildDrillPatch({ name, kind, category: kind === 'shooting' ? cat : null, setSize: size, stats, notes, group, sets, reps, weight, bodyweight: bw, rest, minutes });
      await props.onSave(patch);
      props.onClose();
    } catch (e) { setErr(friendlyMessage(e)); }
  };
  const a = props.actions;

  return (
    <div className={`drill-editor ${props.inline ? 'inline' : ''}`} data-testid="drill-editor">
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} data-testid="node-name" /></label>
      <span className="field-label">Drill type</span>
      <div className="seg kind-seg" role="radiogroup" aria-label="Drill type">
        {DRILL_KINDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => pickKind(k)} data-testid={`node-kind-${k}`}>{DRILL_KIND_LABEL[k]}</button>
        ))}
      </div>

      {kind !== 'lift' && (
        <label className="field"><span>Shooting (makes / attempts)</span>
          <select value={cat ?? ''} onChange={(e) => pickCat((e.target.value || null) as ShotCategory | null)} aria-label="Shooting category" data-testid="node-category">
            <option value="">No shooting (timed / check-off)</option>
            {SHOT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
      )}
      {kind === 'shooting' && cat && <><span className="field-label">Shots per spot</span><SetSizePicker value={size} onChange={setSize} testId="node-setsize" /></>}

      {kind === 'lift' && (
        <div className="lift-target" data-testid="node-lift">
          <div className="lift-grid">
            <div className="field"><span>Sets</span>
              <div className="stepper sm">
                <button type="button" aria-label="Fewer sets" disabled={sets <= 1} onClick={() => setSets(sets - 1)} data-testid="node-lift-sets-minus">−</button>
                <b className="num" data-testid="node-lift-sets">{sets}</b>
                <button type="button" aria-label="More sets" disabled={sets >= LIFT_LIMITS.maxSets} onClick={() => setSets(sets + 1)} data-testid="node-lift-sets-plus">+</button>
              </div>
            </div>
            <label className="field"><span>Reps</span><input value={reps} onChange={(e) => setReps(e.target.value)} placeholder="8 or 8-10" maxLength={20} data-testid="node-lift-reps" /></label>
          </div>
          <div className="lift-grid">
            <label className="field"><span>Weight (kg, optional)</span>
              <input inputMode="decimal" value={bw ? '' : weight} disabled={bw} placeholder={bw ? 'Bodyweight' : 'e.g. 60'} onChange={(e) => setWeight(e.target.value)} data-testid="node-lift-weight" />
            </label>
            <div className="field"><span>Bodyweight</span>
              <button type="button" className={`chip bw-toggle ${bw ? 'on' : ''}`} aria-pressed={bw} onClick={() => setBw(!bw)} data-testid="node-lift-bw">BW</button>
            </div>
          </div>
          <label className="field"><span>Rest between sets (seconds, optional)</span><input inputMode="numeric" value={rest} onChange={(e) => setRest(e.target.value)} placeholder="e.g. 90" data-testid="node-lift-rest" /></label>
        </div>
      )}
      {kind === 'skill' && (
        <label className="field"><span>Minutes (optional)</span><input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="e.g. 5" data-testid="node-minutes" /></label>
      )}

      <span className="field-label">Category icon</span>
      <div className="cat-mini" role="radiogroup" aria-label="Drill category">
        {WORKOUT_CATEGORIES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={group === c} className={`c-${c} ${group === c ? 'on' : ''}`} onClick={() => { setGroup(c); setGroupTouched(true); }} data-testid={`node-group-${c}`} aria-label={WORKOUT_CATEGORY_LABEL[c]}>
            <CategoryIcon category={c} size={20} /><small>{WORKOUT_CATEGORY_LABEL[c]}</small>
          </button>
        ))}
      </div>

      <span className="field-label">Extra stats to log</span>
      <StatFieldPicker value={stats} onChange={setStats} testId="node-stats" />
      <label className="field"><span>Notes</span><input value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="node-notes" placeholder="Cues, tempo, each leg…" /></label>
      {err && <p className="error" role="alert" data-testid="node-error">{err}</p>}

      {a && (
        <div className="editor-actions" aria-label="Drill actions">
          <button type="button" className="icon-btn" aria-label="Move up" disabled={!a.canUp} onClick={a.up} data-testid="node-inline-up"><ArrowUp size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Move down" disabled={!a.canDown} onClick={a.down} data-testid="node-inline-down"><ArrowDown size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Duplicate" onClick={a.duplicate} data-testid="node-inline-dup"><Copy size={20} /></button>
          <button type="button" className="icon-btn danger-text" aria-label="Remove" onClick={a.remove} data-testid="node-inline-del"><Trash2 size={20} /></button>
        </div>
      )}
      <div className="btn-row editor-save">
        {props.inline && <button type="button" className="btn ghost" onClick={props.onClose} data-testid="node-cancel">Cancel</button>}
        <button type="button" className="btn primary" data-testid="node-save" onClick={() => void save()}>{props.inline ? 'Done' : 'Save'}</button>
      </div>
    </div>
  );
}
