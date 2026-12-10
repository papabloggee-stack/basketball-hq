import { monthOf, weekStartOf } from '../domain/dates';
import { pct } from '../domain/stats';
import type { ShotEntry, VocabItem } from '../domain/types';

export const CSV_COLUMNS = [
  'entry_id', 'date', 'week_start', 'month', 'context', 'category', 'location', 'shot_type', 'contested',
  'makes', 'attempts', 'pct', 'workout_id', 'drill_entry_id', 'note', 'created_at', 'updated_at', 'deleted',
] as const;

/** RFC 4180 quoting + spreadsheet formula-injection guard. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function shotsToCsv(
  rows: readonly ShotEntry[],
  locations: readonly VocabItem[],
  types: readonly VocabItem[],
  opts: { includeDeleted?: boolean } = {},
): string {
  const loc = new Map(locations.map((l) => [l.id, l.name]));
  const typ = new Map(types.map((t) => [t.id, t.name]));
  const lines = [CSV_COLUMNS.join(',')];
  const sorted = [...rows].filter((r) => opts.includeDeleted || !r.deletedAt).sort((a, b) => (a.date + a.createdAt < b.date + b.createdAt ? -1 : 1));
  for (const r of sorted) {
    const p = pct(r.makes, r.attempts);
    lines.push(
      [
        r.id, r.date, weekStartOf(r.date), monthOf(r.date), r.context, r.category,
        r.locationId ? (loc.get(r.locationId) ?? r.locationId) : '',
        r.shotTypeId ? (typ.get(r.shotTypeId) ?? r.shotTypeId) : '',
        r.contested === true ? 'yes' : r.contested === false ? 'no' : '',
        r.makes, r.attempts, p === null ? '' : (p * 100).toFixed(1),
        r.workoutId ?? '', r.drillEntryId ?? '', r.note ?? '', r.createdAt, r.updatedAt, r.deletedAt ? 'yes' : '',
      ].map(csvCell).join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
