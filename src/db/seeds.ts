/**
 * Default vocabulary from APEX (10 Dec 2026). Everything here is EDITABLE in the app
 * (rename, move on court, archive, add new). Seeds are inserted only if missing and
 * never overwrite Raman's edits. No training plan is seeded.
 *
 * Court coordinates: shooter's view, hoop at TOP, shooter's RIGHT = screen RIGHT.
 * x: 0 (left sideline) .. 100 (right sideline); y: 0 (baseline) .. 94 (half-court line).
 * Scale: 2 units per foot (court is 50 ft wide x 47 ft deep). Hoop centre ≈ (50, 10.5).
 * Default 3PT positions follow PIXEL's tracker layout (DESIGN-SPEC §9.5.2), slightly inside the line so circles fit.
 */
import type { ShotCategory } from '../domain/types';

export const SEED_VERSION = 2;

export interface LocationSeed {
  id: string;
  name: string;
  category: ShotCategory;
  x: number;
  y: number;
}

export const LOCATION_SEEDS: LocationSeed[] = [
  // 3PT
  { id: 'sys-loc-3-left-corner', name: 'Left corner 3', category: 'three', x: 14, y: 18 },
  { id: 'sys-loc-3-left-wing', name: 'Left wing 3', category: 'three', x: 14, y: 41 },
  { id: 'sys-loc-3-top', name: 'Top of the key 3', category: 'three', x: 50, y: 57 },
  { id: 'sys-loc-3-right-wing', name: 'Right wing 3', category: 'three', x: 86, y: 41 },
  { id: 'sys-loc-3-right-corner', name: 'Right corner 3', category: 'three', x: 86, y: 18 },
  // Mid-range
  { id: 'sys-loc-mid-left-baseline', name: 'Left baseline mid', category: 'mid', x: 27, y: 12 },
  { id: 'sys-loc-mid-left-elbow', name: 'Left elbow', category: 'mid', x: 33, y: 39 },
  { id: 'sys-loc-mid-top', name: 'Free-throw line / top mid', category: 'mid', x: 50, y: 45 },
  { id: 'sys-loc-mid-right-elbow', name: 'Right elbow', category: 'mid', x: 67, y: 39 },
  { id: 'sys-loc-mid-right-baseline', name: 'Right baseline mid', category: 'mid', x: 73, y: 12 },
  // Finishing (paint)
  { id: 'sys-loc-fin-left', name: 'Paint left side', category: 'finishing', x: 40, y: 16 },
  { id: 'sys-loc-fin-middle', name: 'Paint middle', category: 'finishing', x: 50, y: 25 },
  { id: 'sys-loc-fin-right', name: 'Paint right side', category: 'finishing', x: 60, y: 16 },
  // Free throw
  { id: 'sys-loc-ft', name: 'Free throw', category: 'ft', x: 50, y: 38 },
];

export const SHOT_TYPE_SEEDS: { id: string; name: string }[] = [
  { id: 'sys-type-catch-shoot', name: 'Catch-and-shoot' },
  { id: 'sys-type-pull-up', name: 'Off the dribble (pull-up)' },
  { id: 'sys-type-off-movement', name: 'Off movement / screen' },
  { id: 'sys-type-stationary', name: 'Stationary' },
  { id: 'sys-type-layup-right', name: 'Right-hand layup' },
  { id: 'sys-type-layup-left', name: 'Left-hand layup' },
  { id: 'sys-type-reverse', name: 'Reverse layup' },
  { id: 'sys-type-floater', name: 'Floater / runner' },
  { id: 'sys-type-power', name: 'Power (two-foot) finish' },
  { id: 'sys-type-euro', name: 'Euro / off-foot' },
  { id: 'sys-type-dunk', name: 'Dunk' },
  { id: 'sys-type-free-throw', name: 'Free throw' },
];

/** Which shot types make sense for a category (UI filtering only; all remain selectable). */
export const JUMP_SHOT_TYPES = ['sys-type-catch-shoot', 'sys-type-pull-up', 'sys-type-off-movement', 'sys-type-stationary'];
export const FINISH_TYPES = ['sys-type-layup-right', 'sys-type-layup-left', 'sys-type-reverse', 'sys-type-floater', 'sys-type-power', 'sys-type-euro', 'sys-type-dunk'];
