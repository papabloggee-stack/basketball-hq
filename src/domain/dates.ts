/**
 * Calendar-date helpers. A LocalDate is plain text 'YYYY-MM-DD' with no time zone,
 * so "Tuesday 8 Dec" stays Tuesday wherever the phone is. Weeks start on Monday.
 * All maths is done in UTC on purpose so daylight-saving changes can't shift a day.
 */
export type LocalDate = string;

const RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(s: unknown): s is LocalDate {
  if (typeof s !== 'string') return false;
  const m = RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!;
}

function toUtc(d: LocalDate): Date {
  if (!isLocalDate(d)) throw new Error(`Invalid date: ${d}`);
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, day));
}

function fromUtc(dt: Date): LocalDate {
  return dt.toISOString().slice(0, 10);
}

/** Today's date on this device's clock. */
export function todayLocal(now: Date = new Date()): LocalDate {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(d: LocalDate, n: number): LocalDate {
  const dt = toUtc(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromUtc(dt);
}

/** Monday of the week containing d (ISO weeks). */
export function weekStartOf(d: LocalDate): LocalDate {
  const dow = toUtc(d).getUTCDay(); // 0=Sun..6=Sat
  const back = (dow + 6) % 7; // Mon->0, Sun->6
  return addDays(d, -back);
}

export function weekEndOf(d: LocalDate): LocalDate {
  return addDays(weekStartOf(d), 6);
}

/** 'YYYY-MM' */
export function monthOf(d: LocalDate): string {
  toUtc(d);
  return d.slice(0, 7);
}

export function monthRange(d: LocalDate): [LocalDate, LocalDate] {
  const dt = toUtc(d);
  const first = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0));
  return [fromUtc(first), fromUtc(last)];
}

/** ISO-8601 week number (1..53). */
export function isoWeekNumber(d: LocalDate): number {
  const dt = toUtc(d);
  const thursday = new Date(dt);
  thursday.setUTCDate(dt.getUTCDate() + 3 - ((dt.getUTCDay() + 6) % 7));
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((thursday.getTime() - yearStart.getTime()) / 86400000 - 3 + ((yearStart.getUTCDay() + 6) % 7)) / 7);
}
