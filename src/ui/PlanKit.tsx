/** Small UI pieces for the preloaded APEX plan (Jan 2–10, 2027). */
import { useLiveQuery } from 'dexie-react-hooks';
import { useDb } from './context';
import { workoutTables } from '../db/repo/workouts';
import { isPlanRecordId } from '../db/planSeed';
import { minutesToHhmm, type Activity } from '../domain/workouts';

export function ApexBadge() {
  return <span className="plan-badge" data-testid="apex-badge">From APEX</span>;
}

/** Strip the "From APEX · <time> · " prefix that seeded notes carry (the row already shows the time). */
export function planNoteBody(notes: string): string {
  const m = /^From APEX · [^·]+ · (.*)$/s.exec(notes);
  return m ? m[1]! : notes;
}

export function usePlanActivities(date: string, kinds?: string[]): Activity[] | undefined {
  const db = useDb();
  return useLiveQuery(async () => {
    const rows = (await workoutTables(db).activities.where('date').equals(date).toArray())
      .filter((a) => !a.deletedAt && isPlanRecordId(a.id) && (!kinds || kinds.includes(a.typeId)))
      .sort((a, b) => (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999) || a.sortOrder - b.sortOrder);
    return rows;
  }, [db, date, (kinds ?? []).join(',')]);
}

const timeOf = (a: Activity) => (a.plannedStartMin === null ? (a.notes.startsWith('From APEX · Afternoon') ? 'Afternoon' : '—') : `${a.notes.startsWith('From APEX · about') ? '~' : ''}${minutesToHhmm(a.plannedStartMin)}`);

function PlanList(props: { items: Activity[]; testId: string }) {
  return (
    <ul className="list flush" data-testid={props.testId}>
      {props.items.map((a) => (
        <li key={a.id} className="list-row plan-row" data-testid="plan-row">
          <span className="plan-time num">{timeOf(a)}</span>
          <span className="grow">
            <b>{a.title}</b>
            <small className="meta plan-text">{planNoteBody(a.notes)}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Fuel: the day's planned meals from the APEX plan. Read-only view; the items themselves are edited in Train → Schedule. */
export function PlanMealsCard(props: { date: string }) {
  const items = usePlanActivities(props.date, ['plan-meal']);
  if (!items || items.length === 0) return null;
  return (
    <div className="card plan-card" data-testid="plan-meals-card">
      <div className="card-head"><span className="overline">Planned meals</span><ApexBadge /></div>
      <p className="meta">From the Jan 2–10 plan. These are plans, not logged meals: log what you ate below.</p>
      <PlanList items={items} testId="plan-meals-list" />
    </div>
  );
}

const WATER: Record<string, string> = {
  '2027-01-02': 'about 5 L', '2027-01-04': 'about 5 L', '2027-01-07': 'about 5 L', '2027-01-09': 'about 5 L',
  '2027-01-03': 'about 4.5 L', '2027-01-05': 'about 4.5 L', '2027-01-08': 'about 4.5 L',
  '2027-01-06': '3 L, no electrolytes',
};

/** Fuel: water plan for the day, from FUEL's notes in the plan. */
export function PlanWaterNote(props: { date: string }) {
  const items = usePlanActivities(props.date);
  if (!items || items.length === 0) return null;
  const target = WATER[props.date] ?? null;
  return (
    <p className="meta plan-water" data-testid="plan-water-note">
      <ApexBadge /> Water plan: 500 ml on waking + 500 ml with breakfast; 500–750 ml per hour during every session.
      {target ? ` Target for today: ${target}.` : ''}
    </p>
  );
}

/** Recovery: the day's planned wake, wind-down and lights-out from the APEX plan. Does not change the saved targets. */
export function PlanSleepCard(props: { date: string }) {
  const items = usePlanActivities(props.date, ['plan-sleep']);
  if (!items || items.length === 0) return null;
  return (
    <div className="card plan-card" data-testid="plan-sleep-card">
      <div className="card-head"><span className="overline">Planned sleep &amp; wind-down</span><ApexBadge /></div>
      <PlanList items={items} testId="plan-sleep-list" />
    </div>
  );
}
