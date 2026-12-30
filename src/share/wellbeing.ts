/**
 * "Share with RESET" and "Share with FUEL" — plain-text weekly summaries built from data on the phone.
 * Pure functions. Only logged data is reported; missing data shows "—" or "not logged", never invented values.
 */
import { longDate, shortDate } from './summary';
import { clockText, fmtDuration, type RecoveryWeek } from '../domain/recovery';
import { type FuelWeek } from '../domain/fuel';
import { MEAL_TYPE_LABEL } from '../domain/wellbeing';
import { minutesToHhmm } from '../domain/workouts';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const r1 = (n: number | null) => (n === null ? '—' : String(Math.round(n * 10) / 10));

function trendText(t: { first: number; second: number; direction: 'up' | 'down' | 'steady' } | null, upWord: string, downWord: string): string {
  if (!t) return 'not enough nights';
  const word = t.direction === 'steady' ? 'steady' : t.direction === 'up' ? upWord : downWord;
  return `${word} (${t.first} → ${t.second})`;
}

export function buildResetSummary(w: RecoveryWeek): string {
  const out: string[] = [];
  out.push('BASKETBALL HQ — weekly recovery summary for RESET');
  out.push(`Week: ${longDate(w.from)} – ${longDate(w.to)}`);
  out.push('', 'SLEEP');
  if (!w.nightsLogged) out.push('No sleep logged this week.');
  else {
    out.push(`Nights logged: ${w.nightsLogged} of 7`);
    out.push(`Average sleep: ${fmtDuration(w.avgSleepMin === null ? null : Math.round(w.avgSleepMin))}`);
    out.push(`Average bedtime: ${clockText(w.avgBedMin)}${w.bedSpreadMin !== null ? ` (±${w.bedSpreadMin} min)` : ''}`);
    out.push(`Average wake time: ${clockText(w.avgWakeMin)}${w.wakeSpreadMin !== null ? ` (±${w.wakeSpreadMin} min)` : ''}`);
    out.push(`Nights under 8h: ${w.nightsUnder8h} of ${w.nightsLogged}`);
    out.push(`Average quality: ${r1(w.avgQuality)}/5`);
    for (const n of w.nights) {
      const areas = n.sorenessAreas?.length ? ` · sore: ${n.sorenessAreas.map(clean).join(', ')}` : '';
      out.push(`- ${shortDate(n.date)}: ${n.bedtime}–${n.wakeTime}, ${fmtDuration(n.durationMin)} · quality ${n.quality}/5 · soreness ${n.soreness}/5 · energy ${n.energy}/5${areas}`);
      if (n.notes?.trim()) out.push(`  note: ${clean(n.notes)}`);
    }
  }
  out.push('', 'SORENESS & ENERGY');
  if (!w.nightsLogged) out.push('Nothing logged.');
  else {
    out.push(`Average soreness: ${r1(w.avgSoreness)}/5 · trend: ${trendText(w.sorenessTrend, 'rising', 'falling')}`);
    out.push(`Average energy: ${r1(w.avgEnergy)}/5 · trend: ${trendText(w.energyTrend, 'rising', 'falling')}`);
    if (w.soreAreas.length) out.push(`Sore areas: ${w.soreAreas.map((a) => `${clean(a.area)} (${a.count})`).join(', ')}`);
  }
  out.push('', 'RECOVERY ROUTINE');
  out.push(`Routine days with something done: ${w.routineDaysDone} of 7 (${w.routineItemsDone} items ticked)`);
  out.push(`Scheduled stretch / mobility / recovery activities: ${w.scheduledRecoveryDone} of ${w.scheduledRecoveryTotal} done`);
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
  return out.join('\n');
}

export function buildFuelSummary(w: FuelWeek): string {
  const out: string[] = [];
  out.push('BASKETBALL HQ — weekly food summary for FUEL');
  out.push(`Week: ${longDate(w.from)} – ${longDate(w.to)}`);
  out.push('', 'MEALS');
  if (!w.daysWithMeals) out.push('No meals logged this week.');
  else {
    out.push(`Days with meals logged: ${w.daysWithMeals} of 7 · total meals: ${w.totalMeals}`);
    out.push(`Average meals per logged day: ${r1(w.avgMealsPerLoggedDay)}`);
    for (const d of w.days) out.push(`- ${shortDate(d.date)}: ${d.mealCount ? `${d.mealCount} meal${d.mealCount === 1 ? '' : 's'}` : 'none logged'}`);
  }
  out.push('', 'LATE DINNERS');
  out.push(`Dinners after 21:00: ${w.lateDinners.length}${w.lateDinners.length ? ' (' + w.lateDinners.map((m) => `${shortDate(m.date)} ${m.time}`).join(', ') + ')' : ''}`);
  out.push(`Dinners after 23:00: ${w.veryLateDinners.length}${w.veryLateDinners.length ? ' (' + w.veryLateDinners.map((m) => `${shortDate(m.date)} ${m.time}`).join(', ') + ') — dinners after 23:00 can hurt sleep' : ''}`);
  out.push('', 'WATER');
  if (!w.waterDaysLogged) out.push('No water logged this week.');
  else {
    out.push(`Days logged: ${w.waterDaysLogged} of 7`);
    if (w.waterAvgGlasses !== null) out.push(`Average: ${w.waterAvgGlasses} glasses/day`);
    if (w.waterAvgMl !== null) out.push(`Average: ${w.waterAvgMl} ml/day`);
  }
  out.push('', 'PRE / POST-WORKOUT FUELING');
  if (!w.trainingDays) out.push('No training days this week.');
  else {
    out.push(`Training days: ${w.trainingDays} · with a pre-workout meal: ${w.trainingDaysWithPre} · with a post-workout meal: ${w.trainingDaysWithPost}`);
    for (const d of w.days.filter((x) => x.trainingDay)) {
      out.push(`- ${shortDate(d.date)}: pre ${d.preWorkout ? 'yes' : 'not logged'} · post ${d.postWorkout ? 'yes' : 'not logged'}`);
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
