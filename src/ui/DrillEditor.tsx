import { useEffect, useRef, useState } from 'react';
import { CATEGORY_LABEL, type ShotCategory } from '../domain/types';
import {
  DRILL_TYPE_CHOICES, DRILL_TYPE_LABEL, LIFT_LIMITS, WORKOUT_CATEGORIES, WORKOUT_CATEGORY_LABEL, drillTypeOf, groupOf, kindOf,
  type DrillKind, type DrillShape, type DrillTypeChoice, type LiftTarget, type StatField, type WorkoutCategory,
} from '../domain/workouts';
import { checkLiftTarget, parseWeight } from '../domain/lifts';
import { ValidationError, friendlyMessage } from '../db/errors';
import { CategoryIcon } from './categoryIcons';
import { StatFieldPicker } from './TrainScreen';
import { DisabledHint, SetSizePicker } from './kit';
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
  mode?: 'create' | 'edit';
  actions?: InlineActions;
  onDraftChange?: (draft: EditableDrill, dirty: boolean, patch: DrillPatch | null) => void;
}) {
  const n = props.node;
  const mode = props.mode ?? 'edit';
  const initType = drillTypeOf(n);
  const initKind = kindOf(n);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(n.name);
  const [drillType, setDrillType] = useState<DrillTypeChoice>(initType);
  const [cat, setCat] = useState<ShotCategory>(n.category ?? (initType === 'finishing' ? 'finishing' : 'three'));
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
  const [confirmCancel, setConfirmCancel] = useState(false);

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

  const tryBuildPatch = (): { patch: DrillPatch | null; error: string | null } => {
    const trimmed = name.trim();
    if (!trimmed) return { patch: null, error: 'Enter a drill name' };
    let lift: LiftTarget | null = null;
    if (effectiveKind === 'lift') {
      let weightKg: number | null = null;
      if (!bw && weight.trim() !== '') {
        if (!/^\d+(\.\d{1,2})?$/.test(weight.trim())) return { patch: null, error: 'Weight must be a number in kg (e.g. 60 or 22.5).' };
        weightKg = Number(weight.trim());
      }
      let restSec: number | null = null;
      if (rest.trim() !== '') {
        if (!/^\d+$/.test(rest.trim())) return { patch: null, error: 'Rest must be whole seconds (e.g. 90).' };
        restSec = Number(rest.trim());
      }
      lift = { sets, reps: reps.trim(), weightKg, bodyweight: bw, restSec };
      const e = checkLiftTarget(lift);
      if (e) return { patch: null, error: e };
    }
    let targetMinutes: number | null = null;
    if (effectiveKind === 'skill' && minutes.trim() !== '') {
      if (!/^\d+$/.test(minutes.trim())) return { patch: null, error: `Minutes must be a whole number (1–${LIFT_LIMITS.maxMinutes}).` };
      targetMinutes = Number(minutes.trim());
      if (targetMinutes < 1 || targetMinutes > LIFT_LIMITS.maxMinutes) return { patch: null, error: `Minutes must be 1–${LIFT_LIMITS.maxMinutes}.` };
    }
    const finalCat: ShotCategory | null = effectiveKind === 'shooting' ? (drillType === 'finishing' ? 'finishing' : cat) : null;
    return {
      patch: { name: trimmed, category: finalCat, setSize, statFields: stats, notes, kind: effectiveKind, group, lift, targetMinutes },
      error: null,
    };
  };

  const dirty =
    name !== n.name ||
    drillType !== initType ||
    (tracksShots && (drillType === 'finishing' ? 'finishing' : cat) !== (n.category ?? (initType === 'finishing' ? 'finishing' : 'three'))) ||
    setSize !== (n.setSize || 10) ||
    notes !== (n.notes ?? '') ||
    group !== groupOf(n) ||
    sets !== (n.lift?.sets ?? 3) ||
    reps !== (n.lift?.reps ?? '8') ||
    bw !== !!n.lift?.bodyweight ||
    weight !== (n.lift?.weightKg != null ? String(n.lift.weightKg) : '') ||
    rest !== (n.lift?.restSec != null ? String(n.lift.restSec) : '') ||
    minutes !== (n.targetMinutes != null ? String(n.targetMinutes) : '') ||
    JSON.stringify(stats) !== JSON.stringify(n.statFields ?? []);

  useEffect(() => {
    if (!props.onDraftChange) return;
    const { patch } = tryBuildPatch();
    const draft: EditableDrill = {
      name,
      category: effectiveKind === 'shooting' ? (drillType === 'finishing' ? 'finishing' : cat) : null,
      setSize,
      statFields: stats,
      notes,
      kind: effectiveKind,
      group,
      lift: effectiveKind === 'lift' ? { sets, reps: reps.trim(), weightKg: bw || !weight.trim() ? null : Number(weight) || null, bodyweight: bw, restSec: rest.trim() ? Number(rest) || null : null } : null,
      targetMinutes: effectiveKind === 'skill' && minutes.trim() ? Number(minutes) || null : null,
    };
    props.onDraftChange(draft, dirty, patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, drillType, cat, finTracksShots, setSize, sets, reps, bw, weight, rest, minutes, group, stats, notes]);

  const save = async (closeAfter = true): Promise<boolean> => {
    setErr(null);
    const { patch, error } = tryBuildPatch();
    if (!patch) {
      setErr(error ?? 'Drill needs a name.');
      if (!name.trim()) nameRef.current?.focus();
      return false;
    }
    try {
      await props.onSave(patch);
      if (closeAfter) props.onClose();
      return true;
    } catch (e) {
      setErr(friendlyMessage(e));
      return false;
    }
  };

  // L6: Duplicate / move / remove first commit valid edits instead of discarding them.
  const runAction = async (fn: () => void) => {
    if (dirty) {
      const ok = await save(false);
      if (!ok) return;
    }
    fn();
  };

  const requestCancel = () => {
    // L4: Cancel with unsaved changes asks before discarding.
    if (dirty) {
      setConfirmCancel(true);
      return;
    }
    props.onClose();
  };

  const a = props.actions;
  const disabledReason = !name.trim() ? 'Enter a drill name' : null;
  const commitLabel = mode === 'create' ? 'Add drill' : 'Save drill';

  return (
    <div className={props.inline ? 'inline-editor' : 'sheet-editor'} data-testid="drill-editor">
      <label className="field">
        <span>Name</span>
        <input ref={nameRef} value={name} onChange={(e) => { setName(e.target.value); if (err) setErr(null); }} placeholder="e.g. Corner 3s off relocation" data-testid="node-name" />
      </label>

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
            data-testid="node-cat">
            <option value="">None (check-off only)</option>
            {ALL_SHOT_CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
      )}

      {tracksShots && (
        <div className="field"><span>Shots per spot / set</span><SetSizePicker value={setSize} onChange={setSetSize} testId="node-setsize" /></div>
      )}

      {effectiveKind === 'lift' && (
        <div className="lift-fields" data-testid="node-lift-fields">
          <div className="row2">
            <label className="field"><span>Sets</span>
              <div className="stepper compact">
                <button type="button" aria-label="Fewer sets" disabled={sets <= 1} onClick={() => setSets((s) => Math.max(1, s - 1))}>−</button>
                <span className="num step-val" data-testid="node-lift-sets">{sets}</span>
                <button type="button" aria-label="More sets" disabled={sets >= LIFT_LIMITS.maxSets} onClick={() => setSets((s) => Math.min(LIFT_LIMITS.maxSets, s + 1))}>+</button>
              </div>
            </label>
            <label className="field"><span>Reps</span><input value={reps} onChange={(e) => setReps(e.target.value)} placeholder="8 or 8-10 or 30s" maxLength={20} data-testid="node-lift-reps" /></label>
          </div>
          <div className="row2">
            <label className="field"><span>Weight (kg)</span>
              <input inputMode="decimal" className="num" disabled={bw} value={bw ? '' : weight} onChange={(e) => setWeight(e.target.value)} placeholder={bw ? 'Bodyweight' : 'e.g. 60'} data-testid="node-lift-weight" />
            </label>
            <label className="field"><span>Rest (sec)</span><input inputMode="numeric" className="num" value={rest} onChange={(e) => setRest(e.target.value)} placeholder="e.g. 90" data-testid="node-lift-rest" /></label>
          </div>
          <label className="check-row"><input type="checkbox" checked={bw} onChange={(e) => setBw(e.target.checked)} data-testid="node-lift-bw" /><span>Bodyweight (no added kg)</span></label>
        </div>
      )}

      {effectiveKind === 'skill' && (
        <label className="field"><span>Target minutes (optional)</span><input inputMode="numeric" className="num" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="e.g. 10" data-testid="node-minutes" /></label>
      )}

      <span className="field-label">Category</span>
      <div className="cat-row" role="radiogroup" aria-label="Drill category">
        {WORKOUT_CATEGORIES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={group === c} className={`cat-chip c-${c} ${group === c ? 'on' : ''}`} onClick={() => { setGroup(c); setGroupTouched(true); }} data-testid={`node-group-${c}`}>
            <CategoryIcon category={c} size={18} /> <span>{WORKOUT_CATEGORY_LABEL[c]}</span>
          </button>
        ))}
      </div>

      {effectiveKind !== 'lift' && <StatFieldPicker value={stats} onChange={setStats} />}
      <label className="field"><span>Notes (optional)</span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Game speed, land on two feet" maxLength={500} data-testid="node-notes" /></label>
      {err && <p className="error" role="alert" data-testid="node-error">{err}</p>}
      {a && (
        <div className="inline-actions" data-testid="node-inline-actions">
          <button type="button" className="icon-btn" aria-label="Move up" disabled={!a.canUp} onClick={() => void runAction(a.up)} data-testid="node-inline-up"><ArrowUp size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Move down" disabled={!a.canDown} onClick={() => void runAction(a.down)} data-testid="node-inline-down"><ArrowDown size={20} /></button>
          <button type="button" className="icon-btn" aria-label="Duplicate" onClick={() => void runAction(a.duplicate)} data-testid="node-inline-dup"><Copy size={20} /></button>
          <button type="button" className="icon-btn danger-text" aria-label="Remove" onClick={() => void runAction(a.remove)} data-testid="node-inline-del"><Trash2 size={20} /></button>
        </div>
      )}
      <div className="btn-row editor-save">
        {props.inline && <button type="button" className="btn ghost" onClick={requestCancel} data-testid="node-cancel">Cancel</button>}
        <button type="button" className="btn primary" disabled={!!disabledReason} data-testid="node-save" onClick={() => void save()}>{commitLabel}</button>
      </div>
      <DisabledHint reason={disabledReason} onFocusField={() => nameRef.current?.focus()} testId="node-save-hint" />

      {confirmCancel && (
        <div className="scrim center" style={{ zIndex: 70 }} onClick={(e) => e.stopPropagation()} data-testid="drill-cancel-prompt">
          <div className="dialog" role="alertdialog" aria-modal="true" aria-label="Discard changes to this drill">
            <h2>Discard changes to this drill?</h2>
            <p>You have unsaved edits in this drill editor.</p>
            <div className="dialog-actions">
              <button type="button" className="secondary" onClick={() => setConfirmCancel(false)} data-testid="drill-cancel-keep">Keep editing</button>
              <button type="button" className="danger" onClick={() => { setConfirmCancel(false); props.onClose(); }} data-testid="drill-cancel-discard">Discard</button>
            </div>
          </div>
        </div>
      )}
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
  const mins = st.minutes.trim() === '' ? null : /^\d+$/.test(st.minutes.trim()) ? Number(st.minutes.trim()) : NaN;
  if (mins !== null && (Number.isNaN(mins) || mins < 1 || mins > LIFT_LIMITS.maxMinutes)) {
    throw new ValidationError(`Minutes must be a whole number from 1 to ${LIFT_LIMITS.maxMinutes}.`);
  }
  return { ...base, kind: 'skill', category: null, lift: null, targetMinutes: mins };
}
