/**
 * "Share with RESET" and "Share with FUEL" — plain-text weekly summaries built from data on the phone.
 * Pure functions. Only logged data is reported; missing data shows "—" or "not logged", never invented values.
 */
import { longDate, shortDate } from './summary';
import { clockText, fmtDuration, type RecoveryWeek } from '../domain/recovery';
import { type FuelWeek } from '../domain/fuel';
import { MEAL_TYPE_LABEL } from '../domain/wellbeing';
import { minutesToHhmm, type Activity } from '../domain/workouts';
import type { Meal, RecoveryCheckin, SleepLog, WaterLog } from '../domain/wellbeing';
import {
  PROPOSED_SLEEP_TARGETS, WEIGHT_GAIN_TARGET, averageMealClock, dinnerGapForNight, dowOf, lightsOutByTarget, missedBreakfastDays,
  painLine, phoneOffNights, sessionFuel, sessionsOn, targetsFor, wakeByTarget, watchFlags, waterMl, LATE_FINISH_MIN,
  type BodyWeightLog, type SleepTargets,
} from '../domain/phase2';

/** Extra logged data for the RESET + FUEL review lines. All optional so older callers keep working. */
export interface Phase2Context {
  meals?: readonly Meal[];
  water?: readonly WaterLog[];
  checkins?: readonly RecoveryCheckin[];
  sleepLogs?: readonly SleepLog[];
  activities?: readonly Activity[];
  targets?: SleepTargets | null;
  weights?: readonly BodyWeightLog[];
}

const addDaysSafe = (d: string, n: number) => { const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)); return t.toISOString().slice(0, 10); };
const fmtGap = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')} min` : ''}` : `${m} min`);
const litres = (ml: number) => `${(Math.round(ml / 100) / 10).toFixed(1)} L`;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const r1 = (n: number | null) => (n === null ? '—' : String(Math.round(n * 10) / 10));

function trendText(t: { first: number; second: number; direction: 'up' | 'down' | 'steady' } | null, upWord: string, downWord: string): string {
  if (!t) return 'not enough nights';
  const word = t.direction === 'steady' ? 'steady' : t.direction === 'up' ? upWord : downWord;
  return `${word} (${t.first} → ${t.second})`;
}

export function buildResetSummary(w: RecoveryWeek, ctx: Phase2Context = {}): string {
  const out: string[] = [];
  out.push('BASKETBALL HQ — weekly recovery summary for RESET');
  out.push(`Week: ${longDate(w.from)} – ${longDate(w.to)}`);
  const pain = painLine(w.nights);
  out.push('', pain ?? 'Pain flag: none logged this week');
  const watch = watchFlags(w.nights);
  if (watch.length) out.push(`WATCH: ${watch.join('; ')}`);
  out.push('', 'SLEEP');
  if (!w.nightsLogged) out.push('No sleep logged this week.');
  else {
    out.push(`Nights logged: ${w.nightsLogged} of 7`);
    out.push(`Average sleep: ${fmtDuration(w.avgSleepMin === null ? null : Math.round(w.avgSleepMin))}`);
    out.push(`Average lights out: ${clockText(w.avgBedMin)}${w.bedSpreadMin !== null ? ` (±${w.bedSpreadMin} min)` : ''}`);
    out.push(`Average wake time: ${clockText(w.avgWakeMin)}${w.wakeSpreadMin !== null ? ` (±${w.wakeSpreadMin} min)` : ''}`);
    out.push(`Nights under 8h: ${w.nightsUnder8h} of ${w.nightsLogged}`);
    const targets = ctx.targets ?? PROPOSED_SLEEP_TARGETS;
    const lo = w.nights.filter((n) => lightsOutByTarget(n.bedtime, targetsFor(n.date, targets).lightsOut) === true).length;
    const wk = w.nights.filter((n) => wakeByTarget(n.wakeTime, targetsFor(n.date, targets).wake) === true).length;
    const proposed = ctx.targets ? '' : ' (proposed default targets)';
    out.push(`Targets${proposed}: school nights lights out ${targets.schoolLightsOut}, wake ${targets.schoolWake} · weekends lights out ${targets.weekendLightsOut}, wake ${targets.weekendWake}`);
    out.push(`Lights out by target: ${lo}/${w.nightsLogged} nights logged · Woke by target: ${wk}/${w.nightsLogged} nights logged`);
    out.push(`Average quality: ${r1(w.avgQuality)}/5`);
    const naps = w.nights.filter((n) => n.nap);
    if (naps.length) out.push(`Naps: ${naps.length} (${naps.map((n) => `${shortDate(n.date)}${n.napMin ? ` ${n.napMin} min` : ''}`).join(', ')})`);
    for (const n of w.nights) {
      const areas = n.sorenessAreas?.length ? ` · sore: ${n.sorenessAreas.map(clean).join(', ')}` : '';
      out.push(`- ${shortDate(n.date)}: ${n.bedtime}–${n.wakeTime}, ${fmtDuration(n.durationMin)} · quality ${n.quality}/5 · soreness ${n.soreness}/5 · energy ${n.energy}/5${areas}`);
      if (n.notes?.trim()) out.push(`  note: ${clean(n.notes)}`);
    }
  }
  if (w.nightsLogged && ctx.meals) {
    const gaps = w.nights.map((n) => dinnerGapForNight(n, ctx.meals!)).filter((g): g is NonNullable<typeof g> => !!g);
    if (gaps.length) {
      const under = gaps.filter((g) => g.under2h).length;
      out.push(`Last meal before bed: avg ${averageMealClock(gaps.map((g) => g.lastMealTime))}, ${under} night${under === 1 ? '' : 's'} within 2h of lights out (${gaps.length} night${gaps.length === 1 ? '' : 's'} with a meal logged)`);
    } else out.push('Last meal before bed: no meals logged before lights out');
  }
  out.push('', 'SORENESS & ENERGY');
  if (!w.nightsLogged) out.push('Nothing logged.');
  else {
    out.push(`Average soreness: ${r1(w.avgSoreness)}/5 · trend: ${trendText(w.sorenessTrend, 'rising', 'falling')}`);
    out.push(`Average energy: ${r1(w.avgEnergy)}/5 · trend: ${trendText(w.energyTrend, 'rising', 'falling')}`);
    if (w.soreAreas.length) out.push(`Sore areas: ${w.soreAreas.map((a) => `${clean(a.area)} (${a.count})`).join(', ')}`);
  }
  out.push('', 'RECOVERY ROUTINE');
  {
    const counts = new Map<string, number>();
    for (const c of (ctx.checkins ?? []).filter((c) => !c.deletedAt && c.date >= w.from && c.date <= w.to)) {
      for (const i of c.items) if (i.done) counts.set(i.title.trim(), (counts.get(i.title.trim()) ?? 0) + 1);
    }
    const detail = counts.size ? ` (${[...counts.entries()].map(([t, n]) => `${clean(t)} ${n}`).join(', ')})` : '';
    out.push(`Recovery routine: ${w.routineDaysDone}/7 days${detail}`);
    if (ctx.checkins) {
      const ph = phoneOffNights(w.days, ctx.checkins);
      out.push(ph.logged ? `Phone off 30+ min before lights out: ${ph.hit} of ${ph.logged} routine days logged` : 'Phone off 30+ min before lights out: routine not logged');
    }
    out.push(`Scheduled stretch / mobility / recovery activities: ${w.scheduledRecoveryDone} of ${w.scheduledRecoveryTotal} done`);
  }
  out.push('', 'TRAINING LOAD (context)');
  out.push(`Training days: ${w.trainingDays} · workouts completed: ${w.workoutsDone}`);
  for (const l of w.load) {
    if (!l.workouts && !l.trainingActivities) continue;
    const bits = [
      l.workouts ? `${l.workoutsDone}/${l.workouts} workouts done` : null,
      l.trainingActivities ? `${l.trainingActivities} team practice/training` : null,
      l.plannedMin ? `${l.plannedMin} min planned` : null,
    ].filter(Boolean);
    out.push(`- ${shortDate(l.date)}: ${bits.join(' · ')}`);
  }
  if (ctx.activities) {
    const sessions = w.days.flatMap((d) => sessionsOn(d, ctx.activities!));
    if (sessions.length) {
      const mins = sessions.reduce((a, x) => a + (x.endMin - x.startMin), 0);
      const late = sessions.filter((x) => x.endMin >= LATE_FINISH_MIN);
      const efforts = sessions.map((x) => x.effort).filter((e): e is number => typeof e === 'number');
      out.push(`Scheduled sessions with times: ${sessions.length} · ${fmtDuration(mins)} planned${efforts.length ? ` · effort avg ${r1(efforts.reduce((a, b) => a + b, 0) / efforts.length)}/10 (${efforts.length} logged)` : ' · effort not logged'}`);
      out.push(`Late finishes (end 21:30 or later): ${late.length}${late.length ? ` (${late.map((x) => `${dowOf(x.date)} ${minutesToHhmm(x.endMin)}`).join(', ')})` : ''}`);
      for (const x of sessions) out.push(`  ${dowOf(x.date)}: ${clean(x.title)} ${minutesToHhmm(x.startMin)}–${minutesToHhmm(x.endMin)}${typeof x.effort === 'number' ? ` · effort ${x.effort}/10` : ''}`);
    } else out.push('Scheduled sessions with times: none');
    const restDays = w.load.filter((l) => !l.workouts && !l.trainingActivities).length;
    out.push(`Rest days: ${restDays} of 7`);
  }
  return out.join('\n');
}

export function buildFuelSummary(w: FuelWeek, ctx: Phase2Context = {}): string {
  const out: string[] = [];
  out.push('BASKETBALL HQ — weekly food summary for FUEL');
  out.push(`Week: ${longDate(w.from)} – ${longDate(w.to)}`);
  out.push('', 'MEALS');
  if (!w.daysWithMeals) out.push('No meals logged this week.');
  else {
    out.push(`Days with meals logged: ${w.daysWithMeals} of 7 · total meals: ${w.totalMeals}`);
    for (const d of w.days) out.push(`- ${shortDate(d.date)}: ${d.mealCount ? `${d.mealCount} meal${d.mealCount === 1 ? '' : 's'}` : 'none logged'}`);
  }
  if (ctx.sleepLogs && ctx.meals) {
    const missed = missedBreakfastDays(w.days.map((d) => d.date), ctx.sleepLogs, ctx.meals);
    const known = w.days.filter((d) => ctx.sleepLogs!.some((n) => !n.deletedAt && n.date === d.date) && ctx.meals!.some((m) => !m.deletedAt && m.date === d.date)).length;
    out.push(known ? `Missed breakfast (no meal within 1h of waking): ${missed.length} of ${known} days with sleep + meals logged${missed.length ? ` (${missed.map(shortDate).join(', ')})` : ''}` : 'Missed breakfast: needs sleep and meals logged on the same day');
  }
  out.push('', 'LATE DINNERS');
  out.push(`Dinners after 21:00: ${w.lateDinners.length}${w.lateDinners.length ? ' (' + w.lateDinners.map((m) => `${shortDate(m.date)} ${m.time}`).join(', ') + ')' : ''}`);
  out.push(`Dinners after 23:00: ${w.veryLateDinners.length}${w.veryLateDinners.length ? ' (' + w.veryLateDinners.map((m) => `${shortDate(m.date)} ${m.time}`).join(', ') + ') — dinners after 23:00 can hurt sleep' : ''}`);
  if (ctx.sleepLogs && ctx.meals) {
    const nights = ctx.sleepLogs.filter((n) => !n.deletedAt && n.date >= addDaysSafe(w.from, 1) && n.date <= addDaysSafe(w.to, 1));
    const gaps = nights.map((n) => dinnerGapForNight(n, ctx.meals!)).filter((g): g is NonNullable<typeof g> => !!g);
    if (gaps.length) {
      out.push('Dinner → lights out gap:');
      for (const g of gaps) out.push(`- night to ${shortDate(g.date)}: last meal ${g.lastMealTime}, lights out ${g.lightsOut}, gap ${fmtGap(g.gapMin)}${g.under2h ? ' — UNDER 2h' : ''}`);
    } else out.push('Dinner → lights out gap: not enough logged meals + sleep');
  }
  out.push('', 'WATER');
  if (!w.waterDaysLogged) out.push('No water logged this week.');
  else {
    out.push(`Days logged: ${w.waterDaysLogged} of 7 (1 glass = 250 ml)`);
    for (const d of w.days) {
      if (!d.water) continue;
      const ml = waterMl(d.water);
      const trainMin = ctx.activities ? sessionsOn(d.date, ctx.activities).reduce((a, x) => a + (x.endMin - x.startMin), 0) : 0;
      const h = trainMin / 60;
      const lo = 3000 + 500 * h; const hi = 3500 + 750 * h;
      const target = `target ${litres(lo)}–${litres(hi)}${trainMin ? ` (incl. ${r1(h)} h training)` : ''}`;
      out.push(`- ${shortDate(d.date)}: ${Math.round(ml)} ml${d.water.unit === 'glasses' ? ` (${d.water.amount} glasses)` : ''} · ${target}${ml < lo ? ' — below target' : ''}`);
    }
  }
  {
    const weights = (ctx.weights ?? []).filter((x) => !x.deletedAt).sort((a, b) => a.date.localeCompare(b.date));
    out.push('', 'BODY WEIGHT (morning, kg)');
    const inWeek = weights.filter((x) => x.date >= w.from && x.date <= w.to);
    if (!weights.length) out.push('No body weight logged. Log it twice a week, in the morning.');
    else {
      for (const x of inWeek) out.push(`- ${shortDate(x.date)}: ${x.kg} kg`);
      if (!inWeek.length) out.push('No body weight logged this week.');
      out.push(`Logs this week: ${inWeek.length} (aim: twice a week)`);
      const last = weights[weights.length - 1]!;
      const prev = [...weights].reverse().find((x) => x.date <= addDaysSafe(last.date, -5));
      if (prev) {
        const days = Math.round((Date.parse(last.date) - Date.parse(prev.date)) / 86400000);
        const perWeek = Math.round(((last.kg - prev.kg) / days) * 7 * 100) / 100;
        const verdict = perWeek < WEIGHT_GAIN_TARGET.minPerWeek ? 'below' : perWeek > WEIGHT_GAIN_TARGET.maxPerWeek ? 'above' : 'within';
        out.push(`Trend: ${prev.kg} kg (${shortDate(prev.date)}) → ${last.kg} kg (${shortDate(last.date)}), ${perWeek > 0 ? '+' : ''}${perWeek} kg/week · ${verdict} the ${WEIGHT_GAIN_TARGET.minPerWeek}–${WEIGHT_GAIN_TARGET.maxPerWeek} kg/week gain target`);
      } else out.push('Trend: needs two logs at least 5 days apart');
    }
  }
  out.push('', 'PRE / POST-WORKOUT FUELING');
  if (!w.trainingDays) out.push('No training days this week.');
  else {
    out.push(`Training days: ${w.trainingDays} · with a pre-workout meal: ${w.trainingDaysWithPre} · with a post-workout meal: ${w.trainingDaysWithPost}`);
    for (const d of w.days.filter((x) => x.trainingDay)) {
      out.push(`- ${shortDate(d.date)}: pre ${d.preWorkout ? 'yes' : 'not logged'} · post ${d.postWorkout ? 'yes' : 'not logged'}`);
      if (ctx.activities && ctx.meals) {
        for (const sf of sessionFuel(sessionsOn(d.date, ctx.activities), ctx.meals, ctx.water ?? [])) {
          const pre = sf.preMealGapMin === null ? 'no meal logged before' : `last meal ${fmtGap(sf.preMealGapMin)} before`;
          const post = sf.postMealGapMin === null ? 'no meal logged after' : `next meal ${fmtGap(sf.postMealGapMin)} after`;
          out.push(`    ${clean(sf.title)} ${minutesToHhmm(sf.startMin)}–${minutesToHhmm(sf.endMin)}: ${pre} · ${post}${sf.waterOnly ? ' — WATER ONLY around this session' : ''}`);
        }
      }
    }
  }
  out.push('', 'EATING WINDOW');
  for (const d of w.days) {
    if (!d.mealCount) { out.push(`- ${shortDate(d.date)}: no meals logged`); continue; }
    const win = d.eatingWindowMin !== null ? ` · window ${fmtDuration(d.eatingWindowMin)}` : '';
    out.push(`- ${shortDate(d.date)}: first ${d.firstMeal} · last ${d.lastMeal}${win}`);
    for (const m of d.meals) {
      const extra = [m.portion?.trim() ? clean(m.portion) : null, typeof m.proteinG === 'number' ? `${m.proteinG} g protein (logged)` : null].filter(Boolean);
      out.push(`    ${m.time} ${MEAL_TYPE_LABEL[m.mealType]}: ${clean(m.foods)}${extra.length ? ' · ' + extra.join(' · ') : ''}`);
    }
  }
  return out.join('\n');
}

export { minutesToHhmm };
