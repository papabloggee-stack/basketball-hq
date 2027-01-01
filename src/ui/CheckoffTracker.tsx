import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { pickAfterIndex } from '../domain/resume';
import type { Drill, DrillEntry, Workout } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import { setDrillCompleted, workoutTables } from '../db/repo/workouts';
import { shortDate } from '../share/summary';
import { useDb } from './context';
import { isCheckoff, liveLeaves, routeForEntry } from './homeData';
import { Check, ChevronRight, ListChecks } from './icons';
import { StatInputs } from './ScheduleScreen';

/** Checklist step of the workout tracker for warm-up, cooldown and other check-off drills. Writes only when the user ticks or unticks. */
export function CheckoffTracker(props: { drillEntryId: string; go?: (route: string, replace?: boolean) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const data = useLiveQuery(async () => {
    const drill = (await tb.entries.get(props.drillEntryId)) as DrillEntry | undefined;
    if (!drill || drill.deletedAt) return null;
    const workout = (await tb.workouts.get(drill.workoutId)) as Workout | undefined;
    const leaves = liveLeaves(await tb.entries.where('workoutId').equals(drill.workoutId).toArray());
    const lib = drill.drillId ? ((await tb.drills.get(drill.drillId)) as Drill | undefined) : undefined;
    return { drill, workout, leaves, lib };
  }, [props.drillEntryId, db]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(Promise.resolve());

  if (data === undefined) return <p className="meta screen" data-testid="tracker-loading">Loading…</p>;
  if (!data) return <p className="meta screen">Drill not found.</p>;
  const { drill, workout, leaves, lib } = data;
  const nextIndex = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
  const next = nextIndex < 0 ? null : leaves[nextIndex]!;
  const position = leaves.findIndex((l) => l.id === drill.id) + 1;
  const notes = drill.notes || lib?.description || '';

  const run = (f: () => Promise<void>) => {
    setErr(null);
    pending.current = pending.current.then(f).catch((e) => setErr(friendlyMessage(e)));
    return pending.current;
  };
  const toggle = (e: DrillEntry) => void run(() => setDrillCompleted(db, e.id, !e.completed));

  async function finish(skip = false) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      await pending.current;
      if (!skip && !drill.completed) await setDrillCompleted(db, drill.id, true);
      if (!props.go) return;
      const fresh = liveLeaves(await tb.entries.where('workoutId').equals(drill.workoutId).toArray());
      const i = pickAfterIndex(fresh.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
      if (i < 0) props.go('/train/today', true);
      else props.go(routeForEntry(fresh[i]), true);
    } catch (e) {
      setErr(friendlyMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const box = (e: DrillEntry) => (
    <button type="button" className={`cbox ${e.completed ? 'done' : ''}`} role="checkbox" aria-checked={e.completed}
      aria-label={`Mark ${e.name} done`} onClick={() => toggle(e)} disabled={busy} data-testid={`checkoff-${e.id}`}>
      <i>{e.completed ? <Check size={18} /> : null}</i>
    </button>
  );

  return (
    <section className="screen tracker checkoff-tracker" aria-labelledby="checkoff-h" data-testid="checkoff-tracker">
      <div className="tracker-scroll" data-testid="tracker-scroll">
        <div className="card tracker-card">
          <div className="overline-row">
            <span className="overline"><ListChecks size={16} aria-hidden="true" /> Check-off</span>
            {drill.targetMinutes ? <span className="chip">{drill.targetMinutes} min</span> : null}
            {position > 0 && <span className="meta">Drill {position} of {leaves.length}</span>}
          </div>
          <h1 id="checkoff-h" className="tracker-title" data-testid="tracker-title">{drill.name}</h1>
          <p className="muted">{workout?.title ?? ''}{workout ? ` · ${shortDate(workout.date)}` : ''}</p>
          {notes && <p className="checkoff-notes">{notes}</p>}
          <div className="checkoff-current">
            {box(drill)}
            <span>{drill.completed ? 'Done' : 'Mark as done'}</span>
          </div>
          {drill.statFields?.length ? <StatInputs key={drill.id} entry={drill} /> : null}
        </div>
        <div className="card">
          <div className="overline">This session</div>
          <ol className="plain list flush" data-testid="checkoff-session">
            {leaves.map((e) => (
              <li key={e.id} className="checkoff-row" aria-current={e.id === drill.id ? 'step' : undefined}>
                {isCheckoff(e) && e.id !== drill.id ? box(e) : (
                  <span className="checkoff-state" aria-hidden="true">{e.completed ? <Check size={18} /> : null}</span>
                )}
                {e.id === drill.id ? (
                  <b className="checkoff-open">{e.name}</b>
                ) : (
                  <button type="button" className="checkoff-open" onClick={() => void run(async () => { props.go?.(routeForEntry(e), true); })}>
                    <span>{e.name}{e.completed ? <span className="sr-only"> (done)</span> : null}</span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ol>
        </div>
        {err && <div className="banner danger" role="alert" data-testid="tracker-error">{err}</div>}
      </div>
      <div className="quickbar v3-tracker-dock" data-testid="quickbar">
        <button type="button" className="btn primary wide v3-lg checkoff-next" onClick={() => void finish(false)} disabled={busy} data-testid="drill-done-next">
          <Check size={22} aria-hidden="true" />
          <span>{drill.completed ? (next ? <>Continue → <b>{next.name}</b></> : 'Done · Back to Today') : next ? <>Done with this drill → <b>{next.name}</b></> : 'Done with this drill · finish'}</span>
        </button>
        {!drill.completed && next && (
          <button type="button" className="btn ghost wide" onClick={() => void finish(true)} disabled={busy} data-testid="checkoff-skip">Skip for now</button>
        )}
      </div>
    </section>
  );
}
