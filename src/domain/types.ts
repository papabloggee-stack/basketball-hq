import type { LocalDate } from './dates';

export type UUID = string;
export type IsoTimestamp = string;

export interface BaseRecord {
  id: UUID;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  deletedAt: IsoTimestamp | null;
  deleteBatchId?: UUID | null;
}

export const SHOT_CATEGORIES = ['three', 'mid', 'ft', 'finishing'] as const;
export type ShotCategory = (typeof SHOT_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<ShotCategory, string> = {
  three: '3PT',
  mid: 'Mid-range',
  ft: 'Free throws',
  finishing: 'Finishing',
};

export type ShotContext = 'practice' | 'game';

/** The atomic shooting fact: one set/batch of attempts. */
export interface ShotEntry extends BaseRecord {
  context: ShotContext;
  workoutId: UUID | null;
  drillEntryId: UUID | null;
  gameId: UUID | null;
  date: LocalDate;
  category: ShotCategory;
  shotTypeId: string | null;
  locationId: string | null;
  makes: number;
  attempts: number;
  note?: string;
  /** Finishing only, optional: "Contested / contact" (APEX). null/undefined = not recorded. */
  contested?: boolean | null;
  /** v3 optional finishing / shooting / FT context (inferred undefined for older rows). */
  hand?: 'R' | 'L' | null;
  takeoff?: '1-foot' | '2-foot' | null;
  tired?: boolean | null;
  shotStyle?: 'catch-shoot' | 'off-dribble' | 'off-movement' | null;
  courtX?: number;
  courtY?: number;
}

/** Editable vocabulary row (shot locations, shot types, activity types). */
export interface VocabItem extends BaseRecord {
  name: string;
  sortOrder: number;
  isSeed: boolean;
}

/**
 * A shot location. courtX/courtY place it on the half-court diagram
 * (0..100 = left..right sideline; 0..94 = baseline..half-court line, in the
 * same proportions as a 50 ft x 47 ft half court). null = not shown on court.
 * defaultCategory pre-selects the shot category when you pick the spot.
 */
export interface ShotLocation extends VocabItem {
  courtX?: number | null;
  courtY?: number | null;
  defaultCategory?: ShotCategory | null;
}

export type ShotType = VocabItem;

export interface AppSettings {
  smallSampleThreshold: number;
  /** No trend arrow unless BOTH compared periods have at least this many attempts (APEX: 50). */
  trendMinAttempts: number;
  backupReminderDays: number;
  lastBackupAt: IsoTimestamp | null;
  timeFormat: '24h' | '12h';
  seedVersion: number;
  /** Vibrate briefly on every MAKE/MISS tap (if the device supports it). Default ON. */
  vibration: boolean;
  /**
   * Default shots per set for quick sessions, per category (no drill yet).
   * Drill-level defaults live on the drill/drill entry (targetAttempts) from milestone M6.
   */
  setSizeByCategory: Record<ShotCategory, number>;
  /** Performance colour bands (percent), editable later in Settings. */
  perfThresholds: PerfThresholds;
  /** Home dashboard widgets: order + visibility (More → Settings → Dashboard widgets). */
  homeWidgets: HomeWidgetPref[];
}

export const HOME_WIDGETS = ['hero', 'today', 'week', 'objectives', 'recent', 'trend', 'upcoming', 'priorities', 'recovery'] as const;
export type HomeWidgetId = (typeof HOME_WIDGETS)[number];
export interface HomeWidgetPref { id: HomeWidgetId; visible: boolean }
export const HOME_WIDGET_LABEL: Record<HomeWidgetId, string> = {
  hero: 'Next up / Resume logging',
  today: "Today's schedule",
  week: "This week's shooting",
  objectives: "Today's objectives",
  recent: 'Recent sessions',
  trend: '3-pt trend (8 weeks)',
  upcoming: 'Coming up (games & camps)',
  priorities: 'Development priorities',
  recovery: 'Sleep & recovery',
};
/** Keep saved order, drop unknown ids, append widgets added in newer versions. */
export function normalizeWidgets(saved: HomeWidgetPref[] | undefined): HomeWidgetPref[] {
  const out = (saved ?? []).filter((w) => (HOME_WIDGETS as readonly string[]).includes(w.id));
  for (const id of HOME_WIDGETS) if (!out.some((w) => w.id === id)) out.push({ id, visible: true });
  return out;
}

export type PerfThresholds = Record<'workout' | 'game', Record<ShotCategory, { low_below: number; high_from: number }>>;

/** From design/tokens.json → perfThresholdsDefault (APEX benchmarks via PIXEL). */
export const DEFAULT_PERF_THRESHOLDS: PerfThresholds = {
  workout: {
    three: { low_below: 35, high_from: 50 },
    mid: { low_below: 40, high_from: 55 },
    finishing: { low_below: 65, high_from: 80 },
    ft: { low_below: 60, high_from: 75 },
  },
  game: {
    three: { low_below: 25, high_from: 33 },
    mid: { low_below: 30, high_from: 40 },
    finishing: { low_below: 45, high_from: 60 },
    ft: { low_below: 55, high_from: 70 },
  },
};

export const MIN_SET_SIZE = 1;
export const MAX_SET_SIZE = 200;
export const SET_SIZE_PRESETS = [5, 10, 15, 20] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  smallSampleThreshold: 20,
  trendMinAttempts: 50,
  backupReminderDays: 7,
  lastBackupAt: null,
  timeFormat: '24h',
  seedVersion: 0,
  vibration: true,
  setSizeByCategory: { three: 10, mid: 10, finishing: 10, ft: 10 },
  perfThresholds: DEFAULT_PERF_THRESHOLDS,
  homeWidgets: [],
};

export interface SettingsRow {
  key: string;
  value: unknown;
}

export interface EditLogRow {
  id: UUID;
  at: IsoTimestamp;
  entity: string;
  entityId: UUID;
  op: 'update' | 'delete' | 'restore';
  before: unknown;
}
