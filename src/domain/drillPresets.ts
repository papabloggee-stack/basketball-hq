/**
 * Quick-add drill presets for the workout builder (FSE-5). These are NOT seeded into the database:
 * nothing is added to Raman's workouts unless he taps a chip (SPEC: never auto-fill a plan).
 * Targets are starting points only; every number is editable inline after adding.
 */
import type { ShotCategory } from './types';
import type { DrillKind, LiftTarget, StatField, WorkoutCategory } from './workouts';

export interface DrillPreset {
  id: string;
  name: string;
  group: WorkoutCategory;
  kind: DrillKind;
  /** shooting only */
  category?: ShotCategory;
  setSize?: number;
  /** lift only */
  lift?: LiftTarget;
  /** skill only */
  targetMinutes?: number;
  statFields?: StatField[];
  notes?: string;
}

const shoot = (id: string, name: string, category: ShotCategory, setSize: number, notes?: string): DrillPreset => ({ id, name, group: category === 'finishing' ? 'finishing' : 'shooting', kind: 'shooting', category, setSize, notes });
const skill = (id: string, name: string, group: WorkoutCategory, targetMinutes: number, statFields: StatField[] = [], notes?: string): DrillPreset => ({ id, name, group, kind: 'skill', targetMinutes, statFields, notes });
/** Barbell lifts start with NO target weight (Raman types his own); bodyweight moves start as BW. */
const lift = (id: string, name: string, sets: number, reps: string, bodyweight: boolean, restSec: number, notes?: string): DrillPreset => ({ id, name, group: 'gym', kind: 'lift', lift: { sets, reps, weightKg: null, bodyweight, restSec }, notes });

export const DRILL_PRESETS: readonly DrillPreset[] = [
  // Shooting
  shoot('p-cs3', 'Catch & Shoot 3s', 'three', 10),
  shoot('p-corner3', 'Corner 3s', 'three', 10),
  shoot('p-otd3', 'Off-the-dribble 3s', 'three', 10),
  shoot('p-pullup', 'Pull-up Midrange', 'mid', 10),
  shoot('p-elbow', 'Elbow Jumpers', 'mid', 10),
  shoot('p-form', 'Form Shooting', 'mid', 10, 'Close range, one hand, perfect arc.'),
  shoot('p-ft', 'Free Throws', 'ft', 10),
  // Ball handling
  skill('p-pound', 'Pound Dribbles', 'handling', 3, ['reps']),
  skill('p-cross', 'Crossovers', 'handling', 3, ['reps']),
  skill('p-btl', 'Between-the-Legs', 'handling', 3, ['reps']),
  skill('p-btb', 'Behind-the-Back', 'handling', 3, ['reps']),
  skill('p-twoball', 'Two-Ball Dribble', 'handling', 5),
  skill('p-cone', 'Cone Attack', 'handling', 8, ['time']),
  skill('p-fullcourt', 'Full-court Speed Dribble', 'handling', 5, ['time']),
  // Gym lifts
  lift('p-bench', 'Bench Press', 3, '8', false, 90),
  lift('p-squat', 'Back Squat', 4, '6', false, 120),
  lift('p-trap', 'Trap Bar Deadlift', 3, '5', false, 120),
  lift('p-rdl', 'RDL', 3, '8', false, 90),
  lift('p-bss', 'Bulgarian Split Squat', 3, '8', true, 60, 'Each leg. Add dumbbells when ready.'),
  lift('p-pullups', 'Pull-ups', 3, '6-8', true, 90),
  lift('p-ohp', 'Overhead Press', 3, '8', false, 90),
  lift('p-calf', 'Calf Raises', 3, '15', true, 45),
  lift('p-boxjump', 'Box Jumps', 3, '5', true, 60),
  skill('p-core', 'Core Circuit', 'gym', 10, ['rpe']),
  // Finishing
  shoot('p-mikan', 'Mikan Drill', 'finishing', 20),
  shoot('p-reverse', 'Reverse Layups', 'finishing', 10),
  shoot('p-euro', 'Eurostep / Floater', 'finishing', 10),
  shoot('p-contact', 'Contact Finishes', 'finishing', 10, 'Log as Contested in the tracker.'),
  shoot('p-weak', 'Weak-hand Layups', 'finishing', 10),
];

export function presetsFor(group: WorkoutCategory): DrillPreset[] {
  return DRILL_PRESETS.filter((p) => p.group === group);
}
