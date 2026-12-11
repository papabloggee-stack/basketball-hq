import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { addDays, todayLocal, weekStartOf, isoWeekNumber } from '../domain/dates';
import { clockRange, estimateMinutes, findOverlaps, hhmmToMinutes, minutesToHhmm, type Activity, type WorkoutTemplate } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import { scheduleTemplate, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { CalendarPlus, ChevronLeft, ChevronRight, Minus, Plus, TriangleAlert } from './icons';
import { Sheet } from './kit';

const DOW = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', o);

/** "Add to schedule" sheet (DESIGN-SPEC §9.17): week strip, start time, duration, soft overlap warning with "Add anyway". */
export function AddToScheduleSheet(props: { template: WorkoutTemplate; initialDate?: string; onClose: () => void; onDone: (r: { date: string; start: number | null }) => void }) {
  const db = useDb();
  const [date, setDate] = useState(props.initialDate ?? todayLocal());
  const est = props.template.targetMinutes || estimateMinutes(props.template.nodes) || 60;
  const [dur, setDur] = useState(est);
  const [start, setStart] = useState<number | null>(null); // null = not chosen yet -> next free slot
  const [err, setErr] = useState<string | null>(null);
  const ws = weekStartOf(date);
  const dayActs = useLiveQuery(() => workoutTables(db).activities.where('date').equals(date).filter((a) => !a.deletedAt).toArray(), [date], [] as Activity[]);
  const lastEnd = dayActs.reduce((m, a) => (a.plannedStartMin !== null ? Math.max(m, a.plannedStartMin + (a.plannedDurationMin ?? 0)) : m), -1);
  const startMin = start ?? (lastEnd >= 0 ? Math.min(lastEnd, 23 * 60 + 45) : 16 * 60);
  const overlaps = findOverlaps(dayActs, startMin, dur);
  const dateLabel = fmt(date, { weekday: 'short', day: 'numeric', month: 'short' });
  const step = (v: number, d: number, min: number, max: number) => Math.min(max, Math.max(min, v + d));
  const add = async () => {
    setErr(null);
    try { await scheduleTemplate(db, { templateId: props.template.id, date, plannedStartMin: startMin, plannedDurationMin: dur }); props.onDone({ date, start: startMin }); } catch (e) { setErr(friendlyMessage(e)); }
  };
  return (
    <Sheet title="Add to schedule" onClose={props.onClose} testId="schedule-sheet">
      <p className="overline sheet-sub">{props.template.name}</p>
      <div className="weekbar">
        <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => { setDate(addDays(date, -7)); }}><ChevronLeft size={24} /></button>
        <div className="week-title"><b>{fmt(ws, { day: 'numeric' })} – {fmt(addDays(ws, 6), { day: 'numeric', month: 'short' }).toUpperCase()}</b><small className="meta">{ws === weekStartOf(todayLocal()) ? 'This week' : ws < weekStartOf(todayLocal()) ? 'Past week' : 'Upcoming'} · Week {isoWeekNumber(ws)}</small></div>
        <button type="button" className="icon-btn" aria-label="Next week" onClick={() => { setDate(addDays(date, 7)); }}><ChevronRight size={24} /></button>
      </div>
      <div className="daytabs" role="tablist" aria-label="Day">
        {DOW.map((d, i) => {
          const dd = addDays(ws, i);
          return <button key={d} type="button" role="tab" aria-selected={dd === date} className={`${dd === date ? 'on' : ''} ${dd === todayLocal() ? 'today' : ''}`} onClick={() => { setDate(dd); }} data-testid={`sched-day-${dd}`}><small>{d}</small><b className="num">{Number(dd.slice(8))}</b></button>;
        })}
      </div>
      <input type="date" className="sr-only" tabIndex={-1} aria-hidden="true" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} data-testid="sched-date" />
      <div className="row2">
        <div className="field"><span>Start time</span>
          <div className="stepper wide2">
            <button type="button" aria-label="Earlier by 15 minutes" onClick={() => { setStart(step(startMin, -15, 0, 1425)); }}><Minus size={20} /></button>
            <span className="stepval num timebox">{minutesToHhmm(startMin)}<input type="time" aria-label="Start time" value={minutesToHhmm(startMin)} onChange={(e) => { const m = hhmmToMinutes(e.target.value); if (m !== null) { setStart(m); } }} data-testid="sched-time" /></span>
            <button type="button" aria-label="Later by 15 minutes" onClick={() => { setStart(step(startMin, 15, 0, 1425)); }}><Plus size={20} /></button>
          </div></div>
        <div className="field"><span>Duration · from estimate</span>
          <div className="stepper wide2">
            <button type="button" aria-label="Shorter by 5 minutes" onClick={() => setDur(step(dur, -5, 5, 600))}><Minus size={20} /></button>
            <span className="stepval num" data-testid="sched-duration">{dur}<small> min</small></span>
            <button type="button" aria-label="Longer by 5 minutes" onClick={() => setDur(step(dur, 5, 5, 600))}><Plus size={20} /></button>
          </div></div>
      </div>
      <p className="meta">{fmt(date, { weekday: 'long', day: 'numeric', month: 'short' })} · {clockRange(startMin, dur)} · drills are copied from the template, so editing the template later won’t change this day.</p>
      {overlaps.length > 0 && (
        <div className="overlap-note" role="status" data-testid="overlap-warning">
          <TriangleAlert size={20} aria-hidden="true" />
          <span>Overlaps {overlaps.map((o) => `${o.title} (${clockRange(o.plannedStartMin!, o.plannedDurationMin!)})`).join(', ')}</span>
        </div>
      )}
      {err && <p className="error" role="alert" data-testid="sched-error">{err}</p>}
      {overlaps.length > 0 ? (
        <button type="button" className="btn primary xl" onClick={add} data-testid="sched-anyway"><CalendarPlus size={22} aria-hidden="true" /> Add anyway</button>
      ) : (
        <button type="button" className="btn primary xl" onClick={add} data-testid="sched-save"><CalendarPlus size={22} aria-hidden="true" /> Add to {dateLabel}</button>
      )}
    </Sheet>
  );
}
