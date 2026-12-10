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
}

export const DEFAULT_SETTINGS: AppSettings = {
  smallSampleThreshold: 20,
  trendMinAttempts: 50,
  backupReminderDays: 7,
  lastBackupAt: null,
  timeFormat: '24h',
  seedVersion: 0,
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
