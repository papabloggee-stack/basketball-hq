/**
 * "Share with APEX" — builds a compact plain-text summary for a coach, from data
 * already on the phone. Pure functions only: nothing here reads the network or
 * writes to the database.
 *
 * All shooting numbers come from the app's stats engine (domain/stats.ts), so they
 * match the Stats screen: combined % = sum(makes) / sum(attempts), FG% excludes
 * free throws, practice and game are never mixed, no data shows "—" (never 0%),
 * small samples (< 20 attempts) are flagged, and a trend needs >= 50 attempts in
 * both periods.
 */
import { addDays, isLocalDate, type LocalDate } from '../domain/dates';
import {
  aggregate, collectFormShootingIds, compareTrend, filterForShotTypeStats, filterRows, formatPct, groupBy, isSmallSample, summarize, DEFAULT_SMALL_SAMPLE, DEFAULT_TREND_MIN, type Agg,
} from '../domain/stats';
import { CATEGORY_LABEL, type ShotCategory, type ShotContext, type ShotEntry, type ShotLocation, type ShotType, type VocabItem } from '../domain/types';
import { STAT_FIELDS, WORKOUT_CATEGORY_LABEL, inferWorkoutCategory, kindOf, liftTargetText, orderTree, type Activity, type DrillEntry, type StatField, type Workout } from '../domain/workouts';
import { countsAsDone, fmtVolume, setsText, summarizeLifts, type LiftSet } from '../domain/lifts';
import { TURNOVER_TAGS, TURNOVER_TAG_LABEL, type FilmClip, type GameLog } from '../domain/games';
import type { SleepLog } from '../domain/wellbeing';

export type SharePreset = 'today' | '7d' | '30d' | 'custom';

export interface DateRange { from: LocalDate; to: LocalDate }

/** Inclusive day count of a range (Today = 1). */
export function rangeDays(r: DateRange): number {
  const a = Date.UTC(+r.from.slice(0, 4), +r.from.slice(5, 7) - 1, +r.from.slice(8, 10));
  const b = Date.UTC(+r.to.slice(0, 4), +r.to.slice(5, 7) - 1, +r.to.slice(8, 10));
  return Math.round((b - a) / 86400000) + 1;
}

export function presetRange(preset: Exclude<SharePreset, 'custom'>, today: LocalDate): DateRange {
  if (preset === 'today') return { from: today, to: today };
  if (preset === '7d') return { from: addDays(today, -6), to: today };
  return { from: addDays(today, -29), to: today };
}

/** The equal-length period immediately before r. */
export function previousRange(r: DateRange): DateRange {
  const n = rangeDays(r);
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
}

export function validateRange(from: string, to: string): { ok: true; range: DateRange } | { ok: false; error: string } {
  if (!isLocalDate(from) || !isLocalDate(to)) return { ok: false, error: 'Pick both dates.' };
  if (from > to) return { ok: false, error: 'The start date must be on or before the end date.' };
  return { ok: true, range: { from, to } };
}

export interface SummaryData {
  shots: readonly ShotEntry[];
  locations: readonly ShotLocation[];
  shotTypes: readonly ShotType[];
  workouts: readonly Workout[];
  drillEntries: readonly DrillEntry[];
  activities: readonly Activity[];
  activityTypes: readonly VocabItem[];
  /** Gym lift sets (schema v2). Optional so older callers / data keep working. */
  liftSets?: readonly LiftSet[];
  /** Schema v3/v4+ (optional for older callers/tests): APEX weekly share extensions. */
  games?: readonly GameLog[];
  filmClips?: readonly FilmClip[];
  sleepLogs?: readonly SleepLog[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function shortDate(d: LocalDate): string {
  const dt = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)));
  return `${DOW[dt.getUTCDay()]} ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`;
}
export function longDate(d: LocalDate): string {
  return `${shortDate(d)} ${d.slice(0, 4)}`;
}

/** "62.5% (25/40)", "—" for no data, + " · small sample" under the threshold. */
export function fmtLine(a: Agg, small = DEFAULT_SMALL_SAMPLE): string {
  if (a.pct === null) return '—';
  return `${formatPct(a.pct)} (${a.makes}/${a.attempts})${isSmallSample(a, small) ? ' · small sample' : ''}`;
}

const alive = <T extends { deletedAt?: string | null }>(x: T) => !x.deletedAt;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Same naming as the Stats screen: missing id = "Not specified". */
function vocabName(list: readonly { id: string; name: string }[], id: string, unknown: string): string {
  if (id === '(none)') return 'Not specified';
  return list.find((x) => x.id === id)?.name ?? unknown;
}

const ZONE_ORDER: ShotCategory[] = ['three', 'mid', 'finishing', 'ft'];

export interface BuildOptions {
  smallSampleThreshold?: number;
  trendMinAttempts?: number;
  /** Single-workout summary (from a completed workout) instead of a period. */
  workoutId?: string;
}

export function buildApexSummary(data: SummaryData, range: DateRange, opts: BuildOptions = {}): string {
  const small = opts.smallSampleThreshold ?? DEFAULT_SMALL_SAMPLE;
  const trendMin = opts.trendMinAttempts ?? DEFAULT_TREND_MIN;
  const out: string[] = [];
  const notes: string[] = [];

  const shots = data.shots.filter(alive);
  const workouts = data.workouts.filter(alive);
  const activities = data.activities.filter(alive);
  const entries = data.drillEntries.filter(alive);
  const single = opts.workoutId ? workouts.find((w) => w.id === opts.workoutId) : undefined;
  const inRange = (d: LocalDate) => d >= range.from && d <= range.to;

  // Scope of shots
  const scoped = single ? shots.filter((s) => s.workoutId === single.id) : shots.filter((s) => inRange(s.date));

  if (single) {
    out.push(`BASKETBALL HQ — workout for APEX`);
    out.push(`Workout: ${clean(single.title)} · ${longDate(single.date)} · ${statusWord(single.status)}`);
  } else {
    out.push(`BASKETBALL HQ — summary for APEX`);
    const days = rangeDays(range);
    out.push(range.from === range.to ? `Period: ${longDate(range.from)}` : `Period: ${longDate(range.from)} – ${longDate(range.to)} (${days} days)`);
  }

  // ---- Sessions & workouts ----
  if (!single) {
    out.push('', 'SESSIONS & WORKOUTS');
    const acts = activities.filter((a) => inRange(a.date));
    const ws = workouts.filter((w) => inRange(w.date));
    const actDone = acts.filter((a) => a.status === 'completed').length;
    const skipped = acts.filter((a) => a.status === 'skipped').length;
    const wDone = ws.filter((w) => w.status === 'completed').length;
    const wStarted = ws.filter((w) => w.status === 'in_progress').length;
    if (!acts.length && !ws.length) out.push('Nothing scheduled or logged in this period.');
    else {
      out.push(`Scheduled sessions: ${actDone} of ${acts.length} completed${skipped ? ` (${skipped} skipped)` : ''}`);
      out.push(`Workouts: ${wDone} of ${ws.length} completed${wStarted ? ` (${wStarted} in progress)` : ''}`);
    }
    const typeName = new Map(data.activityTypes.map((t) => [t.id, t.name]));
    for (const a of [...acts].sort((x, y) => (x.date + String(x.sortOrder).padStart(5, '0') < y.date + String(y.sortOrder).padStart(5, '0') ? -1 : 1))) {
      const kind = a.workoutId ? '' : typeName.get(a.typeId) && typeName.get(a.typeId) !== a.title ? ` (${typeName.get(a.typeId)})` : '';
      out.push(`- ${shortDate(a.date)}: ${clean(a.title)}${kind} — ${a.status === 'completed' ? 'done' : a.status}`);
      if (a.notes?.trim()) notes.push(`${shortDate(a.date)} ${clean(a.title)}: ${clean(a.notes)}`);
    }
  }

  // ---- Shooting, practice and game separately ----
  const contexts: ShotContext[] = single ? ['practice', 'game'].filter((c) => scoped.some((s) => s.context === c)) as ShotContext[] : ['practice', 'game'];
  if (!contexts.length) contexts.push('practice');
  for (const ctx of contexts) {
    const rows = scoped.filter((s) => s.context === ctx);
    out.push('', `SHOOTING — ${ctx.toUpperCase()}`);
    if (!rows.length) {
      out.push(`No ${ctx} shots logged.`);
      continue;
    }
    const s = summarize(rows, ctx);
    out.push(`FG% (no FTs): ${fmtLine(s.fg, small)}`);
    out.push(`3PT: ${fmtLine(s.three, small)}`);
    out.push(`Mid-range: ${fmtLine(s.mid, small)}`);
    out.push(`Finishing: ${fmtLine(s.finishing, small)}`);
    out.push(`FT%: ${fmtLine(s.ft, small)}`);
    out.push(`All shots: ${s.allShotsVolume.attempts} attempts incl. FTs (${s.allShotsVolume.makes} made)`);

    // Trend vs previous equal period (period summaries only)
    if (!single) {
      const prev = previousRange(range);
      const prevRows = shots.filter((r) => r.date >= prev.from && r.date <= prev.to);
      const p = summarize(prevRows, ctx);
      const t = compareTrend(s.fg, p.fg, trendMin);
      const label = `Trend vs previous ${rangeDays(range) === 1 ? 'day' : `${rangeDays(range)} days`} (${shortDate(prev.from)}${prev.from === prev.to ? '' : ` – ${shortDate(prev.to)}`})`;
      if (t.kind === 'insufficient') out.push(`${label}: not shown (needs ${trendMin}+ FG attempts in both periods; this ${s.fg.attempts}, previous ${p.fg.attempts})`);
      else {
        const d = Math.abs(t.deltaPts).toFixed(1);
        const word = t.kind === 'up' ? `up ${d} pts` : t.kind === 'down' ? `down ${d} pts` : `about the same (${t.deltaPts >= 0 ? '+' : '−'}${d} pts)`;
        out.push(`${label}: FG% ${word} — ${formatPct(s.fg.pct)} vs ${formatPct(p.fg.pct)}`);
      }
    }

    out.push('By zone:');
    for (const z of ZONE_ORDER) {
      const a = z === 'three' ? s.three : z === 'mid' ? s.mid : z === 'finishing' ? s.finishing : s.ft;
      out.push(`- ${CATEGORY_LABEL[z]}: ${fmtLine(a, small)}`);
    }

    const byLoc = [...groupBy(rows, (r) => r.locationId)].sort((a, b) => b[1].attempts - a[1].attempts);
    out.push('By spot:');
    for (const [id, a] of byLoc) out.push(`- ${vocabName(data.locations, id, 'Unknown spot')}: ${fmtLine(a, small)}`);

    const rec = (v: boolean) => aggregateContested(rows, v);
    const notRec = rows.filter((r) => r.category !== 'ft' && r.contested !== true && r.contested !== false);
    const fgRows = rows.filter((r) => r.category !== 'ft');
    if (fgRows.length && notRec.length === fgRows.length) out.push('Open vs contested (field goals): not recorded');
    else {
      out.push('Open vs contested (field goals):');
      out.push(`- Open: ${fmtLine(rec(false), small)}`);
      out.push(`- Contested: ${fmtLine(rec(true), small)}`);
      if (notRec.length) out.push(`- Not recorded: ${notRec.reduce((x, r) => x + r.attempts, 0)} attempts`);
    }

    const formIds = collectFormShootingIds(entries, workouts);
    const typeRows = filterForShotTypeStats(rows, formIds.drillEntryIds, formIds.workoutIds);
    const byType = [...groupBy(typeRows, (r) => r.shotTypeId)].sort((a, b) => b[1].attempts - a[1].attempts);
    if (!byType.length || (byType.length === 1 && byType[0]![0] === '(none)')) out.push('By shot type: not recorded');
    else {
      out.push('By shot type:');
      for (const [id, a] of byType) out.push(`- ${vocabName(data.shotTypes, id, 'Unknown shot type')}: ${fmtLine(a, small)}`);
    }

    for (const r of rows) if (r.note?.trim()) notes.push(`${shortDate(r.date)} shots: ${clean(r.note)}`);
  }

  // ---- Gym lifts (only when some were logged in scope; never mixed into shooting %) ----
  const lifts = (data.liftSets ?? []).filter(alive);
  const liftScope = single ? lifts.filter((s) => s.workoutId === single.id) : lifts.filter((s) => inRange(s.date));
  const ls = summarizeLifts(liftScope);
  if (ls.sets > 0) {
    out.push('', 'GYM LIFTS');
    out.push(`${ls.sets} set${ls.sets === 1 ? '' : 's'} · ${ls.reps} reps · volume ${fmtVolume(ls.volumeKg)} · ${ls.exercises} exercise${ls.exercises === 1 ? '' : 's'}${single ? '' : ` · ${ls.sessions} session${ls.sessions === 1 ? '' : 's'}`}`);
    for (const e of ls.byExercise) out.push(`- ${clean(e.name)}: ${e.sets} set${e.sets === 1 ? '' : 's'} — ${e.setsText}${e.topKg !== null ? ` (top ${e.topKg} kg)` : ''}`);
    for (const s of liftScope) if (s.note?.trim()) notes.push(`${shortDate(s.date)} ${clean(s.exercise)}: ${clean(s.note)}`);
  }

  // ---- Drill results ----
  const scopeWorkouts = single ? [single] : workouts.filter((w) => inRange(w.date)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const drillLines: string[] = [];
  for (const w of scopeWorkouts) {
    if (w.notes?.trim()) notes.push(`${shortDate(w.date)} ${clean(w.title)}: ${clean(w.notes)}`);
    const es = entries.filter((e) => e.workoutId === w.id);
    const tree = orderTree(es, (e) => e.id, (e) => e.parentId);
    const leaves = tree.filter(({ item }) => !es.some((k) => k.parentId === item.id));
    const done = leaves.filter(({ item }) => item.completed).length;
    const wcat = WORKOUT_CATEGORY_LABEL[inferWorkoutCategory(w.category, es)];
    const head = single ? `Type: ${wcat} · Drills: ${done} of ${leaves.length} done` : `- ${shortDate(w.date)} ${clean(w.title)} [${wcat}] (${statusWord(w.status)}, drills ${done}/${leaves.length} done)`;
    const lines: string[] = [];
    for (const { item: e, depth } of tree) {
      if (e.notes?.trim()) notes.push(`${shortDate(w.date)} ${clean(e.name)}: ${clean(e.notes)}`);
      const parts: string[] = [];
      const sh = shots.filter((s) => s.drillEntryId === e.id);
      if (sh.length) {
        const pr = filterRows(sh, { context: 'practice' });
        const gm = filterRows(sh, { context: 'game' });
        if (pr.length) { const a = aggregate(pr); parts.push(`${a.makes}/${a.attempts} shots, ${formatPct(a.pct)}`); }
        if (gm.length) { const a = aggregate(gm); parts.push(`game ${a.makes}/${a.attempts} shots, ${formatPct(a.pct)}`); }
      }
      if (kindOf(e) === 'lift') {
        const mine = lifts.filter((s) => s.drillEntryId === e.id && countsAsDone(s)).sort((a, b) => a.setIndex - b.setIndex);
        parts.push(mine.length ? `${mine.length} set${mine.length === 1 ? '' : 's'}: ${setsText(mine)}` : `no sets logged (target ${liftTargetText(e.lift)})`);
      }
      for (const f of STAT_FIELDS) {
        const v = e.statValues?.[f];
        if (v !== undefined && v !== null) parts.push(statText(f, v));
      }
      const isParent = es.some((k) => k.parentId === e.id);
      if (!parts.length && !e.completed) continue; // nothing logged and not ticked: skip
      const mark = isParent ? '' : e.completed ? '✓ ' : '○ ';
      lines.push(`${single ? '' : '  '}${'  '.repeat(depth)}- ${mark}${clean(e.name)}${parts.length ? `: ${parts.join(' · ')}` : ''}`);
    }
    if (lines.length || !single) drillLines.push(head, ...lines);
    else drillLines.push(head);
  }
  out.push('', 'DRILL RESULTS');
  if (!drillLines.length) out.push(single ? 'No drills.' : 'No workouts in this period.');
  else out.push(...drillLines);

  // v3 APEX Finishing Splits (hand & takeoff) + FT Tired split
  const finRows = shots.filter((s) => s.category === 'finishing');
  const finR = aggregate(finRows.filter((s) => s.hand === 'R'));
  const finL = aggregate(finRows.filter((s) => s.hand === 'L'));
  const fin1 = aggregate(finRows.filter((s) => s.takeoff === '1-foot'));
  const fin2 = aggregate(finRows.filter((s) => s.takeoff === '2-foot'));
  if (finR.attempts || finL.attempts || fin1.attempts || fin2.attempts) {
    out.push('', 'FINISHING SPLITS');
    if (finR.attempts || finL.attempts) out.push(`- Hand: Right ${finR.makes}/${finR.attempts} (${formatPct(finR.pct, 0)}) · Left ${finL.makes}/${finL.attempts} (${formatPct(finL.pct, 0)})`);
    if (fin1.attempts || fin2.attempts) out.push(`- Takeoff: 1-foot ${fin1.makes}/${fin1.attempts} (${formatPct(fin1.pct, 0)}) · 2-foot ${fin2.makes}/${fin2.attempts} (${formatPct(fin2.pct, 0)})`);
  }
  const ftRows = shots.filter((s) => s.category === 'ft');
  const ftTired = aggregate(ftRows.filter((s) => s.tired === true));
  const ftNormal = aggregate(ftRows.filter((s) => s.tired === false));
  if (ftTired.attempts > 0) {
    out.push('', 'FREE THROWS (NORMAL VS TIRED)');
    out.push(`- Normal: ${ftNormal.makes}/${ftNormal.attempts} (${formatPct(ftNormal.pct, 0)}) · Tired: ${ftTired.makes}/${ftTired.attempts} (${formatPct(ftTired.pct, 0)})`);
  }

  // v4 APEX Games & Turnover Types
  const periodGames = (data.games ?? []).filter((g) => !g.deletedAt && g.date >= range.from && g.date <= range.to).sort((a, b) => a.date.localeCompare(b.date));
  if (!single && periodGames.length > 0) {
    out.push('', 'GAMES');
    for (const g of periodGames) {
      const tagParts = TURNOVER_TAGS.filter((t) => (g.turnoverTags?.[t] ?? 0) > 0).map((t) => `${TURNOVER_TAG_LABEL[t]} ${g.turnoverTags[t]}`);
      out.push(`- ${g.date} vs ${g.opponent} (${g.minutes}m): ${g.pts} PTS, ${g.fgm}/${g.fga} FG, ${g.tpm}/${g.tpa} 3PT, ${g.ftm}/${g.fta} FT, ${g.oreb + g.dreb} REB (${g.oreb}O/${g.dreb}D), ${g.ast} AST, ${g.tov} TOV, ${g.stl} STL, ${g.pf} PF`);
      if (tagParts.length) out.push(`  Turnovers: ${tagParts.join(', ')}`);
      if (g.coachFeedback) out.push(`  Coach feedback: ${g.coachFeedback}`);
      if (g.reflection) out.push(`  Reflection: ${g.reflection}`);
    }
  }

  // Film clips with timestamps
  const periodClips = (data.filmClips ?? []).filter((c) => !c.deletedAt && c.date >= range.from && c.date <= range.to);
  if (!single && periodClips.length > 0) {
    out.push('', 'FILM CLIPS');
    for (const c of periodClips) out.push(`- [${c.timestamp}] ${c.label}: ${c.url}`);
  }

  // Soreness / pain notes from Recovery
  const soreNights = (data.sleepLogs ?? []).filter((s) => !s.deletedAt && s.date >= range.from && s.date <= range.to && (s.soreness >= 3 || (s.sorenessAreas?.length ?? 0) > 0 || (s.notes?.trim().length ?? 0) > 0));
  if (!single && soreNights.length > 0) {
    out.push('', 'SORENESS & PAIN NOTES');
    for (const s of soreNights) {
      const areas = s.sorenessAreas?.length ? ` (${s.sorenessAreas.join(', ')})` : '';
      const extra = s.notes?.trim() ? ` — ${s.notes.trim()}` : '';
      out.push(`- ${s.date}: Soreness ${s.soreness}/5${areas}${extra}`);
    }
  }

  out.push('', 'NOTES');
  if (!notes.length) out.push('None.');
  else for (const n of notes) out.push(`- ${n}`);

  out.push('', 'Stats from Basketball HQ. % = total makes ÷ total attempts; FG% excludes free throws.');
  return out.join('\n');
}

function aggregateContested(rows: readonly ShotEntry[], v: boolean): Agg {
  const rs = rows.filter((r) => r.category !== 'ft' && r.contested === v && !r.deletedAt);
  const makes = rs.reduce((x, r) => x + r.makes, 0);
  const attempts = rs.reduce((x, r) => x + r.attempts, 0);
  return { makes, attempts, pct: attempts > 0 ? makes / attempts : null, rows: rs.length };
}

function statusWord(s: Workout['status']): string {
  return s === 'completed' ? 'completed' : s === 'in_progress' ? 'in progress' : 'planned';
}

function statText(f: StatField, v: number): string {
  if (f === 'time') return `time ${v} s`;
  if (f === 'streak') return `longest streak ${v}`;
  if (f === 'rpe') return `RPE ${v}/10`;
  return `${f} ${v}`;
}

/** CSV of the shot rows in scope (same columns as the Data & backup CSV export). */
export function summaryShots(data: SummaryData, range: DateRange, workoutId?: string): ShotEntry[] {
  const shots = data.shots.filter(alive);
  return workoutId ? shots.filter((s) => s.workoutId === workoutId) : shots.filter((s) => s.date >= range.from && s.date <= range.to);
}

export function summaryCsvFilename(range: DateRange): string {
  return `basketball-hq-apex_${range.from}${range.from === range.to ? '' : `_to_${range.to}`}.csv`;
}
