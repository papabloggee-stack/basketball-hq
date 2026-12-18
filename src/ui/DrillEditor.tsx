import { useState } from 'react';
import { CATEGORY_LABEL, type ShotCategory } from '../domain/types';
import {
  DRILL_TYPE_CHOICES, DRILL_TYPE_LABEL, LIFT_LIMITS, WORKOUT_CATEGORIES, WORKOUT_CATEGORY_LABEL, drillTypeOf, groupOf, kindOf,
  type DrillKind, type DrillShape, type DrillTypeChoice, type LiftTarget, type StatField, type WorkoutCategory,
} from '../domain/workouts';
import { checkLiftTarget, parseWeight } from '../domain/lifts';
import { ValidationError, friendlyMessage } from '../db/errors';
import { CategoryIcon } from './categoryIcons';
import { StatFieldPicker } from './TrainScreen';
import { SetSizePicker } from './kit';
import { ArrowDown, ArrowUp, Copy, Trash2 } from './icons';

export interface EditableDrill extends DrillShape {
  name: string;
  category: ShotCategory | null;
  setSize: number;
  statFields?: StatField[];
  notes?: string;
}

export interface DrillPatch extends DrillShape {
  name: string;
  category: ShotCategory | null;
  setSize?: number;
  statFields: StatField[];
  notes: string;
}

export interface InlineActions {
  canUp: boolean;
  canDown: boolean;
  up: () => void;
  down: () => void;
  duplicate: () => void;
  remove: () => void;
}

const ALL_SHOT_CATS: ShotCategory[] = ['three', 'mid', 'finishing', 'ft'];

/** Shared drill editor used inline in the workout builder and in sheets for library / scheduled drills. */
export function DrillEditor(props: {
  node: EditableDrill;
  onSave: (patch: DrillPatch) => Promise<void> | void;
  onClose: () => void;
  inline?: boolean;
  actions?: InlineActions;
}) {
  const n = props.node;
  const initType = drillTypeOf(n);
  const initKind = kindOf(n);
  const [name, setName] = useState(n.name);
  const [drillType, setDrillType] = useState<DrillTypeChoice>(initType);
  const [cat, setCat] = useState<ShotCategory>(n.category ?? (initType === 'finishing' ? 'finishing' : 'three'));
  // Legacy finishing drills saved as kind:'skill' without shot tracking keep check-off unless toggled
  const [finTracksShots, setFinTracksShots] = useState<boolean>(initType === 'finishing' ? initKind === 'shooting' || !!n.category : true);
  const [setSize, setSetSize] = useState(n.setSize || 10);
  const [sets, setSets] = useState(n.lift?.sets ?? 3);
  const [reps, setReps] = useState(n.lift?.reps ?? '8');
  const [bw, setBw] = useState(!!n.lift?.bodyweight);
  const [weight, setWeight] = useState(n.lift?.weightKg != null ? String(n.lift.weightKg) : '');
  const [rest, setRest] = useState(n.lift?.restSec != null ? String(n.lift.restSec) : '');
  const [minutes, setMinutes] = useState(n.targetMinutes != null ? String(n.targetMinutes) : '');
  const [group, setGroup] = useState<WorkoutCategory>(groupOf(n));
  const [groupTouched, setGroupTouched] = useState(false);
  const [stats, setStats] = useState<StatField[]>(n.statFields ?? []);
  const [notes, setNotes] = useState(n.notes ?? '');
  const [err, setErr] = useState<string | null>(null);

  const pickType = (next: DrillTypeChoice) => {
    setDrillType(next);
    setErr(null);
    if (next === 'shooting') {
      if (cat === 'finishing') setCat('three');
      if (!groupTouched) setGroup('shooting');
    } else if (next === 'finishing') {
      setCat('finishing');
      setFinTracksShots(true);
      if (!groupTouched) setGroup('finishing');
    } else if (next === 'dribbling') {
      if (!groupTouched) setGroup('handling');
    } else if (next === 'lift') {
      if (!groupTouched) setGroup('gym');
    }
  };

  const tracksShots = drillType === 'shooting' || (drillType === 'finishing' && finTracksShots);
  const effectiveKind: DrillKind = drillType === 'lift' ? 'lift' : tracksShots ? 'shooting' : 'skill';

  const save = async () => {
    setErr(null);
    const trimmed = name.trim();
    if (!trimmed) { setErr('Drill needs a name.'); return; }

    let lift: LiftTarget | null = null;
    if (effectiveKind === 'lift') {
      let weightKg: number | null = null;
      if (!bw && weight.trim() !== '') {
        if (!/^\d+(\.\d{1,2})?$/.test(weight.trim())) { setErr('Weight must be a number in kg (e.g. 60 or 22.5).'); return; }
        weightKg = Number(weight.trim());
      }
      let restSec: number | null = null;
      if (rest.trim() !== '') {
        if (!/^\d+$/.test(rest.trim())) { setErr('Rest must be whole seconds (e.g. 90).'); return; }
        restSec = Number(rest.trim());
      }
      lift = { sets, reps: reps.trim(), weightKg, bodyweight: bw, restSec };
      const e = checkLiftTarget(lift);
      if (e) { setErr(e); return; }
    }

    let targetMinutes: number | null = null;
    if (effectiveKind === 'skill' && minutes.trim() !== '') {
      if (!/^\d+$/.test(minutes.trim())) { setErr(`Minutes must be a whole number (1–${LIFT_LIMITS.maxMinutes}).`); return; }
      targetMinutes = Number(minutes.trim());
      if (targetMinutes < 1 || targetMinutes > LIFT_LIMITS.maxMinutes) { setErr(`Minutes must be 1–${LIFT_LIMITS.maxMinutes}.`); return; }
    }

    const finalCat: ShotCategory | null = effectiveKind === 'shooting' ? (drillType === 'finishing' ? 'finishing' : cat) : null;
    try {
      await props.onSave({ name: trimmed, category: finalCat, setSize, statFields: stats, notes, kind: effectiveKind, group, lift, targetMinutes });
      props.onClose();
    } catch (e) { setErr(friendlyMessage(e)); }
  };

  const a = props.actions;
  return (
    <div className={props.inline ? 'inline-editor' : 'sheet-editor'} data-testid="drill-editor">
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} data-testid="node-name" /></label>

      <span className="field-label">Drill type</span>
      <div className="seg kind-seg kind-seg-4" role="radiogroup" aria-label="Drill type" data-testid="node-kind">
        {DRILL_TYPE_CHOICES.map((t) => (
          <button key={t} type="button" role="radio" aria-checked={drillType === t} className={drillType === t ? 'on' : ''} onClick={() => pickType(t)} data-testid={`node-kind-${t}`}>
            {DRILL_TYPE_LABEL[t]}
          </button>
        ))}
      </div>

      {drillType !== 'lift' && (
        <label className="field"><span>Shot category</span>
          <select
            value={tracksShots ? (drillType === 'finishing' ? 'finishing' : cat) : ''}
            onChange={(e) => {
              const v = (e.target.value || null) as ShotCategory | null;
              if (!v) {
                setDrillType('dribbling');
                if (!groupTouched) setGroup('handling');
              } else if (v === 'finishing') {
                setDrillType('finishing');
                setCat('finishing');
                setFinTracksShots(true);
                if (!groupTouched) setGroup('finishing');
              } else {
                setDrillType('shooting');
                setCat(v);
                if (!groupTouched) setGroup('shooting');
              }
            }}
            aria-label="Shooting category"
            data-testid="node-category"
          >
            <option value="">None (check-off / timed)</option>
            {ALL_SHOT_CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
      )}

      {tracksShots && (
        <>
          <span className="field-label">Set size (shots per spot)</span>
          <SetSizePicker value={setSize} onChange={setSetSize} testId="node-setsize" />
        </>
      )}

      {drillType === 'lift' && (
        <div className="lift-fields" data-testid="lift-fields">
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

      {drillType === 'dribbling' && (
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
