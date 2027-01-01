import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, todayLocal, weekStartOf } from '../domain/dates';
import { clockText, fmtDuration, isRecoveryActivity, recoveryWeek, sleepDurationMin, type RecoveryWeek } from '../domain/recovery';
import { SORENESS_AREA_CHOICES, type RecoveryCheckin, type RecoveryItem, type SleepLog } from '../domain/wellbeing';
import { minutesToHhmm, type Activity } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import {
  getRecoveryRoutine, routineForDay, saveRecoveryCheckin, saveSleepLog, setRecoveryRoutine, setSleepLogDeleted, wellbeingTables,
  getSleepTargets, setSleepTargets,
} from '../db/repo/wellbeing';
import { PROPOSED_SLEEP_TARGETS, type SleepTargets } from '../domain/phase2';
import type { Meal } from '../domain/wellbeing';
import { setActivityStatus, toggleActivityStep, workoutTables } from '../db/repo/workouts';
import { buildResetSummary } from '../share/wellbeing';
import { longDate, shortDate } from '../share/summary';
import { useDb } from './context';
import { Share2 } from './icons';
import { TimeInput24, Toast } from './kit';
import { DayNav, RatingPicker, TextShareSheet } from './WellbeingKit';
import { PlanSleepCard } from './PlanKit';

type Tab = 'log' | 'week';

function qualityMeta(q: number): { label: string; pill: string } {
  const labels = ['', 'Poor', 'Fair', 'OK', 'Good', 'Great'];
  return { label: labels[q] ?? 'OK', pill: q >= 4 ? 'green' : q === 3 ? 'amber' : 'red' };
}
function sorenessMeta(s: number): { label: string; color: string; pill: string } {
  const labels = ['', 'Fresh', 'Low', 'Moderate', 'High', 'Pain'];
  if (s <= 2) return { label: labels[s] ?? 'Low', color: '#86EFAC', pill: 'green' };
  if (s === 3) return { label: 'Moderate', color: '#FCD34D', pill: 'amber' };
  return { label: labels[s] ?? 'High', color: '#FCA5A5', pill: 'red' };
}
function energyMeta(e: number): { label: string; pill: string } {
  const labels = ['', 'Drained', 'Low', 'OK', 'High', 'Peak'];
  return { label: labels[e] ?? 'OK', pill: e >= 4 ? 'green' : e === 3 ? 'amber' : 'red' };
}

function SleepHeroAndChart(props: { date: string; week: RecoveryWeek | undefined; onShare: () => void }) {
  const days = props.week?.days ?? [];
  const nightMap = new Map((props.week?.nights ?? []).map((n) => [n.date, n]));
  const latestLogged = nightMap.get(props.date) ?? (props.week?.nights ?? []).slice(-1)[0] ?? null;
  const sore = latestLogged ? sorenessMeta(latestLogged.soreness) : null;
  const targetMin = 480; // 8h goal
  const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="v3-card-hero indigo" data-testid="recovery-v3-hero">
        <div className="row between" style={{ marginBottom: 10 }}>
          <span className="v3-eyebrow indigo">Sleep &amp; recovery · RESET</span>
          <button type="button" className="v3-pill indigo" style={{ cursor: 'pointer', minHeight: 34 }} onClick={props.onShare} data-testid="recovery-hero-share">
            <Share2 size={13} aria-hidden="true" /> Share with RESET
          </button>
        </div>
        {latestLogged ? (
          <div className="col" style={{ gap: 10 }}>
            <div className="row between" style={{ alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div className="v3-stat-hero">{fmtDuration(latestLogged.durationMin)}</div>
                <div className="muted v3-mono" style={{ fontSize: 12, marginTop: 4 }}>
                  {latestLogged.bedtime} → {latestLogged.wakeTime} · Goal 8h 00m
                </div>
              </div>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className={`v3-pill ${qualityMeta(latestLogged.quality).pill}`} data-testid="quality-clear-badge">
                Quality: {qualityMeta(latestLogged.quality).label} · {latestLogged.quality}/5
              </span>
              {sore && (
                <span className={`v3-pill ${sore.pill}`} data-testid="soreness-clear-badge">
                  Soreness: {sore.label} · {latestLogged.soreness}/5
                </span>
              )}
              <span className={`v3-pill ${energyMeta(latestLogged.energy).pill}`} data-testid="energy-clear-badge">
                Energy: {energyMeta(latestLogged.energy).label} · {latestLogged.energy}/5
              </span>
            </div>
            {sore && (
              <div className="row" style={{ gap: 8 }}>
                {latestLogged.sorenessAreas && latestLogged.sorenessAreas.length > 0 && (
                  <span className="muted" style={{ fontSize: 12 }}>{latestLogged.sorenessAreas.join(', ')}</span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="muted" style={{ fontSize: 13.5 }}>Log last night&apos;s sleep and soreness below to populate your 7-day trend.</div>
        )}
      </div>

      {/* 7-Day Sleep Bar Chart with 8h goal line + Legend (FORGE review note #1) */}
      {days.length > 0 && (
        <div className="v3-card" data-testid="recovery-sleep-chart">
          <div className="row between" style={{ marginBottom: 10 }}>
            <span className="v3-eyebrow">7-day sleep duration</span>
            <span className="muted v3-mono" style={{ fontSize: 12 }}>
              Avg {props.week?.avgSleepMin != null ? fmtDuration(Math.round(props.week.avgSleepMin)) : '—'}
            </span>
          </div>
          <svg viewBox="0 0 320 112" width="100%" style={{ display: 'block' }} role="img" aria-label="7-day sleep bar chart">
            {/* 8h goal dashed line (max scale = 10h = 600m) */}
            <line x1="8" x2="312" y1="24" y2="24" stroke="#A5B4FC" strokeOpacity="0.45" strokeDasharray="4 3" strokeWidth="1" />
            <text x="10" y="18" fill="#A5B4FC" fontSize="10" fontWeight="600">8h goal</text>
            {days.slice(0, 7).map((d, i) => {
              const dur = nightMap.get(d)?.durationMin ?? 0;
              const h = dur > 0 ? Math.max(8, Math.min(72, (dur / 600) * 72)) : 4;
              const x = 18 + i * 43;
              const y = 90 - h;
              const isToday = d === props.date;
              const metGoal = dur >= targetMin;
              const fill = dur === 0 ? '#1E2330' : metGoal ? '#22C55E' : '#818CF8';
              return (
                <g key={d}>
                  <rect x={x} y={y} width="24" height={h} rx="6" fill={fill} />
                  <text x={x + 12} y="106" textAnchor="middle" fill={isToday ? '#F5F7FA' : '#687283'} fontSize="10" fontWeight={isToday ? '700' : '500'}>
                    {DOW[i] ?? ''}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className="row" style={{ gap: 12, marginTop: 8, fontSize: 11.5, color: 'var(--v3-text-tertiary)', flexWrap: 'wrap' }} data-testid="sleep-chart-legend">
            <span className="row" style={{ gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: '#22C55E', display: 'inline-block' }} /> Hit 8h+ goal</span>
          <span className="row" style={{ gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: '#818CF8', display: 'inline-block' }} /> Under 8h</span>
          <span className="row" style={{ gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: 'transparent', border: '1.5px solid #F5F7FA', display: 'inline-block' }} /> Last night</span>
          </div>
        </div>
      )}
    </div>
  );
}


/** Recovery (phase 2, for RESET): sleep log, recovery routine, weekly summary, Share with RESET. Minimal UI; redesign comes later. */
export function RecoveryScreen() {
  const [tab, setTab] = useState<Tab>('log');
  const [date, setDate] = useState(todayLocal());
  const [share, setShare] = useState(false);
  const week = useRecoveryWeek(date);
  const data = useRecoveryData();
  return (
    <section className="screen" aria-label="Recovery" data-testid="recovery-screen">
      <SleepHeroAndChart date={date} week={week} onShare={() => setShare(true)} />
      <div className="seg" role="tablist" aria-label="Recovery views">
        <button type="button" role="tab" aria-selected={tab === 'log'} className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')} data-testid="recovery-tab-log">Log</button>
        <button type="button" role="tab" aria-selected={tab === 'week'} className={tab === 'week' ? 'on' : ''} onClick={() => setTab('week')} data-testid="recovery-tab-week">Week</button>
      </div>
      {tab === 'log' ? <RecoveryLog date={date} setDate={setDate} /> : <RecoveryWeekView date={date} setDate={setDate} week={week} onShare={() => setShare(true)} />}
      {share && week && <TextShareSheet title="Share with RESET" coach="RESET" text={buildResetSummary(week, { meals: data?.meals, checkins: data?.checkins, activities: data?.activities, targets: data?.targets })} onClose={() => setShare(false)} testId="reset-share-sheet" />}
    </section>
  );
}

export function useRecoveryData() {
  const db = useDb();
  return useLiveQuery(async () => {
    const tb = wellbeingTables(db);
    const [sleepLogs, checkins, activities, workouts, meals, targets] = await Promise.all([
      tb.sleepLogs.toArray(),
      tb.recoveryCheckins.toArray(),
      workoutTables(db).activities.toArray(),
      workoutTables(db).workouts.toArray(),
      tb.meals.toArray() as Promise<Meal[]>,
      getSleepTargets(db),
    ]);
    return { sleepLogs, checkins, activities, workouts, meals, targets };
  }, [db]);
}

function useRecoveryWeek(date: string): RecoveryWeek | undefined {
  const data = useRecoveryData();
  return useMemo(() => (data ? recoveryWeek(data, date) : undefined), [data, date]);
}

function RecoveryLog(props: { date: string; setDate: (d: string) => void }) {
  const db = useDb();
  const { date } = props;
  const existing = useLiveQuery(async () => (await wellbeingTables(db).sleepLogs.where('date').equals(date).toArray()).find((s) => !s.deletedAt) ?? null, [db, date]);
  const [bedtime, setBedtime] = useState('');
  const [wake, setWake] = useState('');
  const [quality, setQuality] = useState(0);
  const [soreness, setSoreness] = useState(0);
  const [energy, setEnergy] = useState(0);
  const [areas, setAreas] = useState<string[]>([]);
  const [areaText, setAreaText] = useState('');
  const [notes, setNotes] = useState('');
  const [pain, setPain] = useState(false);
  const [painArea, setPainArea] = useState('');
  const [nap, setNap] = useState(false);
  const [napMin, setNapMin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<{ id: string } | null>(null);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (existing === undefined || loadedFor.current === date) return;
    loadedFor.current = date;
    setBedtime(existing?.bedtime ?? '');
    setWake(existing?.wakeTime ?? '');
    setQuality(existing?.quality ?? 0);
    setSoreness(existing?.soreness ?? 0);
    setEnergy(existing?.energy ?? 0);
    setAreas(existing?.sorenessAreas ?? []);
    setNotes(existing?.notes ?? '');
    setPain(!!existing?.painFlag);
    setPainArea(existing?.painArea ?? '');
    setNap(!!existing?.nap);
    setNapMin(existing?.napMin ? String(existing.napMin) : '');
    setErr(null); setMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing, date]);

  const dur = bedtime && wake ? sleepDurationMin(bedtime, wake) : null;

  const save = async () => {
    setErr(null); setMsg(null);
    try {
      const extra = areaText.split(',').map((s) => s.trim()).filter(Boolean);
      await saveSleepLog(db, { date, bedtime, wakeTime: wake, quality, soreness, energy, sorenessAreas: [...areas, ...extra], notes, painFlag: pain, painArea, nap, napMin: napMin.trim() ? Number(napMin) : null });
      setAreaText('');
      setMsg('Sleep saved.');
    } catch (e) { setErr(friendlyMessage(e)); }
  };

  return (
    <>
      <DayNav date={date} onChange={props.setDate} label="Morning of (the day you woke up)" testId="sleep-date" />
      <div className="card" data-testid="sleep-form">
        <div className="card-head"><span className="overline">Sleep</span>{existing && <span className="chip">Logged</span>}</div>
        <div className="row2">
          <label className="field"><span className="label">Lights out (24h)</span>
            <TimeInput24 value={bedtime} onChange={setBedtime} placeholder="23:15" ariaLabel="Lights out" className="time-input-24" testId="sleep-bedtime" /></label>
          <label className="field"><span className="label">Wake time (24h)</span>
            <TimeInput24 value={wake} onChange={setWake} placeholder="07:00" ariaLabel="Wake time" className="time-input-24" testId="sleep-wake" /></label>
        </div>
        <p className="meta" data-testid="sleep-duration">Time asleep: {dur === null ? '—' : fmtDuration(dur)}</p>
        <RatingPicker label="Sleep quality" value={quality} onChange={setQuality} testId="sleep-quality" low="1 Poor" high="5 Great" />
        <RatingPicker label="Soreness" value={soreness} onChange={setSoreness} testId="sleep-soreness" low="1 Fresh" high="5 Pain" />
        <div className="field"><span className="label">Sore areas (optional)</span>
          <div className="chips">
            {[...new Set([...SORENESS_AREA_CHOICES, ...areas])].map((a) => (
              <button key={a} type="button" className={`chip ${areas.includes(a) ? 'on' : ''}`} aria-pressed={areas.includes(a)}
                onClick={() => setAreas(areas.includes(a) ? areas.filter((x) => x !== a) : [...areas, a])} data-testid={`sore-${a.toLowerCase()}`}>{a}</button>
            ))}
          </div>
          <input type="text" value={areaText} onChange={(e) => setAreaText(e.target.value)} placeholder="Other area (optional)" aria-label="Other sore area" data-testid="sore-other" />
        </div>
        <RatingPicker label="Energy" value={energy} onChange={setEnergy} testId="sleep-energy" low="1 Drained" high="5 Peak" />
        <div className="field" data-testid="pain-field">
          <span className="label">Pain (not just soreness)?</span>
          <div className="seg" role="radiogroup" aria-label="Pain, not just soreness">
            <button type="button" role="radio" aria-checked={!pain} className={!pain ? 'on' : ''} onClick={() => setPain(false)} data-testid="pain-no">No</button>
            <button type="button" role="radio" aria-checked={pain} className={pain ? 'on' : ''} onClick={() => setPain(true)} data-testid="pain-yes">Yes</button>
          </div>
          {pain && <input type="text" value={painArea} onChange={(e) => setPainArea(e.target.value)} placeholder="Body area, e.g. left knee" aria-label="Pain body area" data-testid="pain-area" />}
        </div>
        <div className="field" data-testid="nap-field">
          <span className="label">Nap today? (optional)</span>
          <div className="seg" role="radiogroup" aria-label="Nap today">
            <button type="button" role="radio" aria-checked={!nap} className={!nap ? 'on' : ''} onClick={() => setNap(false)} data-testid="nap-no">No</button>
            <button type="button" role="radio" aria-checked={nap} className={nap ? 'on' : ''} onClick={() => setNap(true)} data-testid="nap-yes">Yes</button>
          </div>
          {nap && <input type="number" inputMode="numeric" value={napMin} onChange={(e) => setNapMin(e.target.value)} placeholder="Nap minutes" aria-label="Nap minutes" data-testid="nap-min" />}
        </div>
        <label className="field"><span className="label">Notes (optional)</span>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} data-testid="sleep-notes" /></label>
        {err && <p className="error" role="alert" data-testid="sleep-error">{err}</p>}
        {msg && <p className="meta" role="status" data-testid="sleep-saved">{msg}</p>}
        <div className="btn-row">
          <button type="button" className="btn primary wide" onClick={() => void save()} data-testid="sleep-save">{existing ? 'Update sleep' : 'Save sleep'}</button>
        </div>
        {existing && (
          <>
            <div className="divider" style={{ margin: '12px 0' }} />
            <button
              type="button"
              className="btn ghost danger-text wide"
              onClick={async () => {
                const delId = existing.id;
                await setSleepLogDeleted(db, delId, true);
                setUndoToast({ id: delId });
              }}
              data-testid="sleep-delete"
            >
              Delete sleep log
            </button>
          </>
        )}
      </div>
      {undoToast && (
        <Toast
          text="Sleep log deleted"
          actionLabel="Undo"
          onAction={async () => {
            await setSleepLogDeleted(db, undoToast.id, false);
            setUndoToast(null);
          }}
          onDone={() => setUndoToast(null)}
          testId="sleep-delete-toast"
        />
      )}
      <PlanSleepCard date={date} />
      <RoutineCard date={date} />
      <TargetsCard />
    </>
  );
}

function TargetsCard() {
  const db = useDb();
  const saved = useLiveQuery(() => getSleepTargets(db), [db], undefined as SleepTargets | null | undefined);
  const [t, setT] = useState<SleepTargets>(PROPOSED_SLEEP_TARGETS);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    if (saved === undefined || loaded.current) return;
    loaded.current = true;
    setT(saved ?? PROPOSED_SLEEP_TARGETS);
  }, [saved]);
  const field = (key: keyof SleepTargets, label: string) => (
    <label className="field"><span className="label">{label}</span>
      <TimeInput24 value={t[key]} onChange={(v) => setT({ ...t, [key]: v })} placeholder={PROPOSED_SLEEP_TARGETS[key]} ariaLabel={label} className="time-input-24" testId={`target-${key}`} /></label>
  );
  return (
    <div className="card" data-testid="targets-card">
      <div className="card-head"><span className="overline">Lights out &amp; wake targets</span></div>
      {saved === null && <p className="meta" data-testid="targets-proposed">Proposed defaults, not confirmed yet. Edit them if your targets are different.</p>}
      <div className="row2">{field('schoolLightsOut', 'School nights: lights out')}{field('schoolWake', 'School days: wake')}</div>
      <div className="row2">{field('weekendLightsOut', 'Weekends: lights out')}{field('weekendWake', 'Weekends: wake')}</div>
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className="meta" role="status" data-testid="targets-saved">{msg}</p>}
      <button type="button" className="btn secondary wide" data-testid="targets-save" onClick={async () => {
        setErr(null); setMsg(null);
        try { await setSleepTargets(db, t); setMsg('Targets saved.'); } catch (e) { setErr(friendlyMessage(e)); }
      }}>Save targets</button>
    </div>
  );
}

function RoutineCard(props: { date: string }) {
  const db = useDb();
  const { date } = props;
  const routine = useLiveQuery(() => getRecoveryRoutine(db), [db], undefined as string[] | undefined);
  const checkin = useLiveQuery(async () => (await wellbeingTables(db).recoveryCheckins.where('date').equals(date).toArray()).find((c) => !c.deletedAt), [db, date], undefined as RecoveryCheckin | undefined);
  const acts = useLiveQuery(() => workoutTables(db).activities.where('date').equals(date).filter((a) => !a.deletedAt && isRecoveryActivity(a)).toArray(), [db, date], [] as Activity[]);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const items: RecoveryItem[] = routine ? routineForDay(routine, checkin) : [];

  const toggle = async (id: string, done: boolean) => {
    const next = items.map((i) => (i.id === id ? { ...i, done } : i));
    try { await saveRecoveryCheckin(db, date, next); } catch (e) { setErr(friendlyMessage(e)); }
  };
  const saveList = async () => {
    try { await setRecoveryRoutine(db, draft.split('\n')); setEdit(false); setErr(null); } catch (e) { setErr(friendlyMessage(e)); }
  };

  return (
    <div className="card" data-testid="routine-card">
      <div className="card-head"><span className="overline">Recovery routine</span>
        <button type="button" className="btn ghost sm" onClick={() => {
          if (edit) {
            if (draft !== (routine ?? []).join('\n')) { setConfirmCancel(true); return; }
            setEdit(false);
          } else {
            setDraft((routine ?? []).join('\n'));
            setEdit(true);
          }
        }} data-testid="routine-edit">{edit ? 'Cancel' : 'Edit list'}</button></div>
      {edit ? (
        <div className="field">
          <span className="label">One item per line</span>
          <textarea rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="routine-list" />
          <button type="button" className="btn secondary" onClick={() => void saveList()} data-testid="routine-save-list">Save routine</button>
          {confirmCancel && (
            <div className="scrim center" style={{ zIndex: 70 }} data-testid="routine-cancel-prompt">
              <div className="dialog" role="alertdialog" aria-modal="true" aria-label="Discard routine changes">
                <h2>Discard changes to routine?</h2>
                <p>You edited your recovery routine items.</p>
                <div className="dialog-actions">
                  <button type="button" className="secondary" onClick={() => setConfirmCancel(false)}>Keep editing</button>
                  <button type="button" className="danger" onClick={() => { setConfirmCancel(false); setEdit(false); }}>Discard</button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <ul className="list flush" data-testid="routine-items">
          {items.map((i) => (
            <li key={i.id}><label className="list-row">
              <input type="checkbox" className="cbox" checked={i.done} onChange={(e) => void toggle(i.id, e.target.checked)} data-testid={`routine-item-${i.title.toLowerCase().replace(/\s+/g, '-')}`} />
              <span className="grow">{i.title}</span>
            </label></li>
          ))}
          {routine && items.length === 0 && <li className="meta">No routine items yet. Use Edit list to add some.</li>}
        </ul>
      )}
      {acts.length > 0 && (
        <>
          <p className="meta">Scheduled today</p>
          <ul className="list flush" data-testid="routine-scheduled">
            {acts.map((a) => (
              <li key={a.id}>
                <label className="list-row">
                  <input type="checkbox" className="cbox" checked={a.status === 'completed'} onChange={() => void setActivityStatus(db, a.id, a.status === 'completed' ? 'planned' : 'completed')} data-testid={`routine-act-${a.id}`} />
                  <span className="grow">{a.title}{a.plannedStartMin !== null ? <small className="meta"> · {minutesToHhmm(a.plannedStartMin)}</small> : null}</span>
                </label>
                {(a.steps ?? []).map((s) => (
                  <label key={s.id} className="list-row step-row">
                    <input type="checkbox" className="cbox" checked={s.done} onChange={() => void toggleActivityStep(db, a.id, s.id)} />
                    <span className="grow">{s.title}</span>
                  </label>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  );
}

function RecoveryWeekView(props: { date: string; setDate: (d: string) => void; week: RecoveryWeek | undefined; onShare: () => void }) {
  const w = props.week;
  const start = weekStartOf(props.date);
  return (
    <>
      <div className="btn-row" style={{ flexWrap: "nowrap", alignItems: "center" }}>
        <button type="button" className="btn secondary sm" onClick={() => props.setDate(addDays(start, -7))} data-testid="recovery-prev-week">‹ Previous</button>
        <span className="meta grow center" data-testid="recovery-week-label">{shortDate(start)} – {shortDate(addDays(start, 6))}</span>
        <button type="button" className="btn secondary sm" onClick={() => props.setDate(addDays(start, 7))} data-testid="recovery-next-week">Next ›</button>
      </div>
      <button type="button" className="btn secondary wide" onClick={props.onShare} disabled={!w} data-testid="share-reset"><Share2 size={20} aria-hidden="true" /> Share with RESET</button>
      {!w ? <p className="meta">Loading…</p> : (
        <>
          <div className="card" data-testid="recovery-week-sleep">
            <div className="card-head"><span className="overline">Sleep</span></div>
            <ul className="list flush">
              <li>Nights logged: {w.nightsLogged} of 7</li>
              <li>Average sleep: {fmtDuration(w.avgSleepMin === null ? null : Math.round(w.avgSleepMin))}</li>
              <li>Average bedtime: {clockText(w.avgBedMin)}{w.bedSpreadMin !== null ? ` (±${w.bedSpreadMin} min)` : ''}</li>
              <li>Average wake time: {clockText(w.avgWakeMin)}{w.wakeSpreadMin !== null ? ` (±${w.wakeSpreadMin} min)` : ''}</li>
              <li>Nights under 8h: {w.nightsLogged ? `${w.nightsUnder8h} of ${w.nightsLogged}` : '—'}</li>
              <li>Soreness avg: {w.avgSoreness === null ? '—' : Math.round(w.avgSoreness * 10) / 10}/5{w.sorenessTrend ? ` · ${w.sorenessTrend.direction === 'steady' ? 'steady' : w.sorenessTrend.direction === 'up' ? 'rising' : 'falling'}` : ''}</li>
              <li>Energy avg: {w.avgEnergy === null ? '—' : Math.round(w.avgEnergy * 10) / 10}/5{w.energyTrend ? ` · ${w.energyTrend.direction}` : ''}</li>
            </ul>
          </div>
          <div className="card" data-testid="recovery-week-nights">
            <div className="card-head"><span className="overline">Nights</span></div>
            {w.nights.length === 0 ? <p className="meta">No sleep logged this week.</p> : (
              <ul className="list flush">
                {w.nights.map((n: SleepLog) => <li key={n.id}>{longDate(n.date)}: {n.bedtime}–{n.wakeTime} · {fmtDuration(n.durationMin)} · Q{n.quality} · S{n.soreness} · E{n.energy}</li>)}
              </ul>
            )}
          </div>
          <div className="card" data-testid="recovery-week-routine">
            <div className="card-head"><span className="overline">Recovery &amp; training</span></div>
            <ul className="list flush">
              <li>Routine days with something done: {w.routineDaysDone} of 7</li>
              <li>Scheduled stretch / mobility / recovery: {w.scheduledRecoveryDone} of {w.scheduledRecoveryTotal} done</li>
              <li>Training days: {w.trainingDays} · workouts completed: {w.workoutsDone}</li>
            </ul>
          </div>
        </>
      )}
    </>
  );
}
