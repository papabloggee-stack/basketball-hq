import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { addDays, todayLocal, weekStartOf } from '../domain/dates';
import { aggregate, compareTrend, formatPct, summarize, type Agg } from '../domain/stats';
import { normalizeWidgets, type HomeWidgetId, type ShotCategory, type ShotEntry } from '../domain/types';
import { inferWorkoutCategory, minutesToHhmm, type Activity, type DrillEntry, type Workout, type WorkoutCategory } from '../domain/workouts';
import { CategoryTile } from './categoryIcons';
import { spotState } from '../domain/court';
import { updateSettings } from '../db/repo/settings';
import { setActivityStatus, workoutTables } from '../db/repo/workouts';
import { useDb } from './context';
import { Apple, CalendarDays, Check, ChevronRight, Flag, Moon, Play, Target, TriangleAlert } from './icons';
import { pickHero, resumeRoute, routeForEntry, useNextActivity, useTodayWorkouts } from './homeData';
import { useSettings } from './settingsHooks';
import { Glyph } from './perf';

/** Home dashboard (DESIGN-SPEC §9.1). Only real data; widgets without Phase-1 data show an empty state. */
export function HomeScreen(props: { go: (r: string) => void; openLog: () => void }) {
  const settings = useSettings();
  const widgets = normalizeWidgets(settings.homeWidgets).filter((w) => w.visible);
  const days = settings.lastBackupAt ? Math.floor((Date.now() - Date.parse(settings.lastBackupAt)) / 86400000) : null;
  const needBackup = days === null || days >= settings.backupReminderDays;
  const render: Record<HomeWidgetId, () => ReactNode> = {
    hero: () => <Hero go={props.go} />,
    today: () => <TodayWidget go={props.go} />,
    week: () => <WeekWidget go={props.go} />,
    objectives: () => <Soon id="objectives" title="Today's objectives" body="Write 1–3 focus points for the day. Arrives with the day-plan update (Phase 2)." />,
    recent: () => <RecentWidget go={props.go} />,
    trend: () => <TrendWidget />,
    upcoming: () => <Soon id="upcoming" title="Coming up" body="Games and camps you schedule will show here (game tracking is Phase 2)." icon={<Flag size={26} aria-hidden="true" />} />,
    priorities: () => <Soon id="priorities" title="Development priorities" body="Your top goals and progress. Goals arrive in Phase 2." icon={<Target size={26} aria-hidden="true" />} />,
    recovery: () => <RecoveryHomeWidget go={props.go} />,
  };
  return (
    <section className="screen home" aria-label="Home" data-testid="home">
      {needBackup && (
        <div className="card warn-card" data-testid="backup-reminder">
          <TriangleAlert size={20} aria-hidden="true" />
          <div><b>{days === null ? 'No backup yet' : `Last backup ${days} days ago`}</b><p className="meta">Your data lives only on this phone. Save a backup file.</p></div>
          <button type="button" className="btn secondary sm" onClick={() => props.go('/more/data')}>Back up now</button>
        </div>
      )}
      {widgets.map((w) => <div key={w.id} data-widget={w.id}>{render[w.id]()}</div>)}
      {widgets.length === 0 && <div className="empty-card"><h3>All widgets hidden</h3><p>Turn some back on in More → Settings → Dashboard widgets.</p></div>}
      <button type="button" className="btn ghost wide" onClick={() => props.go('/more/settings')} data-testid="edit-widgets">Edit widgets</button>
    </section>
  );
}

function Card(props: { title: string; right?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <div className={`card ${props.className ?? ''}`} data-testid={props.testId}>
      <div className="card-head"><span className="overline">{props.title}</span>{props.right}</div>
      {props.children}
    </div>
  );
}

function Soon(props: { id: string; title: string; body: string; icon?: ReactNode }) {
  return (
    <Card title={props.title} testId={`w-${props.id}`}>
      <div className="soon-row">{props.icon && <span className="icon-tile">{props.icon}</span>}<p className="meta">{props.body}</p></div>
    </Card>
  );
}

function Hero(props: { go: (r: string) => void }) {
  const today = useTodayWorkouts();
  const next = useNextActivity();
  if (!today) return <div className="card hero skeleton" />;
  const hero = pickHero(today);
  if (hero) {
    const { activity: a } = hero;
    const pctDone = hero.topLevel.length ? hero.doneTop / hero.topLevel.length : 0;
    return (
      <div className="card hero" data-testid="w-hero">
        <div className="card-head">
          <span className="overline accent">{hero.started ? `In progress · drill ${hero.next!.index} of ${hero.topLevel.length}` : 'Today'}</span>
          {(a.plannedStartMin !== null || a.plannedDurationMin) && <span className="chip">{[a.plannedStartMin !== null ? minutesToHhmm(a.plannedStartMin) : null, a.plannedDurationMin ? `${a.plannedDurationMin} min` : null].filter(Boolean).join(' · ')}</span>}
        </div>
        <div className="hero-head"><CategoryTile category={hero.category} testId="hero-cat" /><h2 className="hero-title">{hero.workout.title}</h2></div>
        <p className="meta">Next: {hero.next!.entry.parentId ? `${hero.entries.find((e) => e.id === hero.next!.entry.parentId)?.name} → ` : ''}{hero.next!.entry.name}</p>
        <div className="progress-row"><div className="progress"><i style={{ width: `${pctDone * 100}%` }} /></div><span className="meta">{hero.doneTop} of {hero.topLevel.length} drills</span></div>
        <button type="button" className="btn primary xl" onClick={() => props.go(resumeRoute(hero))} data-testid="hero-resume"><Play size={24} aria-hidden="true" /> {hero.started ? 'Resume logging' : 'Start workout'}</button>
        {hero.back && <button type="button" className="btn ghost wide" onClick={() => props.go(routeForEntry(hero.back!.entry))} data-testid="hero-back">Back to {hero.back.entry.name}</button>}
      </div>
    );
  }
  const doneToday = today.length > 0;
  return (
    <div className="card hero" data-testid="w-hero">
      <span className="overline accent">{doneToday ? 'Today' : 'Next up'}</span>
      {doneToday ? <h2 className="hero-title">Today's workout is done <Check size={28} aria-hidden="true" /></h2>
        : next ? <><h2 className="hero-title">{next.title}</h2><p className="meta">{next.date === todayLocal() ? 'Today' : next.date}{next.plannedStartMin !== null ? ` · ${minutesToHhmm(next.plannedStartMin)}` : ''}</p></>
          : <><h2 className="hero-title">Nothing planned today</h2><p className="meta">Plan your day or log a quick shot set.</p></>}
      <div className="btn-row">
        <button type="button" className="btn secondary" onClick={() => props.go('/schedule')} data-testid="hero-plan"><CalendarDays size={20} aria-hidden="true" /> Plan today</button>
        <button type="button" className="btn primary" onClick={() => props.go('/track')} data-testid="hero-quick"><Target size={20} aria-hidden="true" /> Quick shot set</button>
      </div>
    </div>
  );
}

function TodayWidget(props: { go: (r: string) => void }) {
  const db = useDb();
  const today = todayLocal();
  const acts = useLiveQuery(() => workoutTables(db).activities.where('date').equals(today).filter((a) => !a.deletedAt).toArray(), [today], [] as Activity[]);
  const cats = useLiveQuery(async () => {
    const m = new Map<string, WorkoutCategory>();
    for (const a of acts) {
      if (!a.workoutId) continue;
      const w = (await workoutTables(db).workouts.get(a.workoutId)) as Workout | undefined;
      const es = ((await workoutTables(db).entries.where('workoutId').equals(a.workoutId).toArray()) as DrillEntry[]).filter((e) => !e.deletedAt);
      m.set(a.id, inferWorkoutCategory(w?.category, es));
    }
    return m;
  }, [acts], new Map<string, WorkoutCategory>());
  const list = [...acts].sort((a, b) => (a.plannedStartMin ?? 9999) - (b.plannedStartMin ?? 9999));
  const done = list.filter((a) => a.status === 'completed').length;
  return (
    <Card title="Today" right={list.length ? <span className="meta">{done} of {list.length} done</span> : undefined} testId="w-today">
      {list.length === 0 ? <p className="meta">Nothing on today's schedule. <button type="button" className="btn ghost sm inline" onClick={() => props.go('/schedule')}>Open schedule</button></p> : (
        <ul className="timeline">
          {list.map((a) => (
            <li key={a.id} className={a.status}>
              <button type="button" className={`cbox ${a.status === 'completed' ? 'done' : ''}`} role="checkbox" aria-checked={a.status === 'completed'} aria-label={`Mark ${a.title} done`}
                onClick={() => void setActivityStatus(db, a.id, a.status === 'completed' ? 'planned' : 'completed')}><i>{a.status === 'completed' && <Check size={18} aria-hidden="true" />}</i></button>
              <span className="tl-time num">{a.plannedStartMin !== null ? minutesToHhmm(a.plannedStartMin) : '—'}</span>
              {cats.get(a.id) && <CategoryTile category={cats.get(a.id)!} size="xs" testId="today-act-cat" />}
              <span className="tl-title">{a.title}{a.status === 'skipped' && <small> · skipped</small>}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const TILE: { c: ShotCategory; label: string }[] = [{ c: 'three', label: '3PT' }, { c: 'mid', label: 'Mid' }, { c: 'finishing', label: 'Rim' }, { c: 'ft', label: 'FT' }];

export function PctTile(props: { label: string; agg: Agg; category: ShotCategory; testId?: string }) {
  const s = useSettings();
  const st = spotState(props.category, props.agg, { smallSample: s.smallSampleThreshold, thresholds: s.perfThresholds });
  return (
    <div className={`tile st-${st}`} data-testid={props.testId} data-state={st}>
      <span className="tile-label">{props.label}</span>
      <b className="tile-value num">{st !== 'none' && st !== 'small' && <Glyph band={st} />}{formatPct(props.agg.pct, 0)}</b>
      <span className="tile-sub num">{props.agg.attempts ? `${props.agg.makes}/${props.agg.attempts}` : 'No data'}{st === 'small' ? ' · small' : ''}</span>
    </div>
  );
}

function WeekWidget(props: { go: (r: string) => void }) {
  const db = useDb();
  const s = useSettings();
  const ws = weekStartOf(todayLocal());
  const rows = useLiveQuery(() => db.shotEntries.where('date').between(addDays(ws, -7), addDays(ws, 6), true, true).toArray(), [ws], [] as ShotEntry[]);
  const cur = summarize(rows, 'practice', ws, addDays(ws, 6));
  const prev = summarize(rows, 'practice', addDays(ws, -7), addDays(ws, -1));
  const tr = compareTrend(cur.fg, prev.fg, s.trendMinAttempts);
  const small = cur.fg.attempts > 0 && cur.fg.attempts < s.smallSampleThreshold;
  return (
    <Card title="This week · field goals" testId="w-week"
      right={tr.kind === 'insufficient' ? <span className="chip dashed">No trend yet</span> : <span className={`chip trend-${tr.kind}`}>{tr.kind === 'up' ? '▲' : tr.kind === 'down' ? '▼' : '='} {tr.deltaPts > 0 ? '+' : ''}{tr.deltaPts.toFixed(1)} vs last wk</span>}>
      <button type="button" className="hero-stat" onClick={() => props.go('/stats')} aria-label="Open shooting stats">
        <b className={`display-xl num ${cur.fg.pct === null ? 'nodata' : ''}`} data-testid="week-fg">{cur.fg.pct === null ? '—' : (cur.fg.pct * 100).toFixed(1)}{cur.fg.pct !== null && <small>%</small>}</b>
        <span className="meta">{cur.fg.attempts ? `FG ${cur.fg.makes} / ${cur.fg.attempts}` : 'No shots logged this week'} · free throws not included{small ? ' · small sample' : ''}</span>
      </button>
      <div className="tiles four">
        {TILE.map((t) => <PctTile key={t.c} label={t.label} agg={cur[t.c]} category={t.c} testId={`week-${t.c}`} />)}
      </div>
    </Card>
  );
}

function RecentWidget(props: { go: (r: string) => void }) {
  const db = useDb();
  const tb = workoutTables(db);
  const today = todayLocal();
  const data = useLiveQuery(async () => {
    const ws = (await tb.workouts.where('date').belowOrEqual(today).toArray()).filter((w) => !w.deletedAt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
    const out: { w: Workout; agg: Agg }[] = [];
    for (const w of ws) out.push({ w, agg: aggregate((await db.shotEntries.where('workoutId').equals(w.id).toArray()).filter((s) => !s.deletedAt && s.context === 'practice')) });
    return out;
  }, [today], [] as { w: Workout; agg: Agg }[]);
  return (
    <Card title="Recent sessions" testId="w-recent">
      {data.length === 0 ? <p className="meta">No workouts yet. Build one in Train and add it to your schedule.</p> : (
        <ul className="list">
          {data.map(({ w, agg }) => (
            <li key={w.id}><button type="button" className="list-row" onClick={() => props.go('/schedule')}>
              <span><b>{w.title}</b><small className="meta">{w.date}</small></span>
              <span className="num right">{agg.attempts ? <><b>{formatPct(agg.pct, 0)}</b><small className="meta">{agg.makes}/{agg.attempts}</small></> : <small className="meta">— not logged</small>}</span>
            </button></li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TrendWidget() {
  const db = useDb();
  const s = useSettings();
  const ws = weekStartOf(todayLocal());
  const from = addDays(ws, -7 * 7);
  const rows = useLiveQuery(() => db.shotEntries.where('date').between(from, addDays(ws, 6), true, true).toArray(), [from, ws], [] as ShotEntry[]);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const a = addDays(from, i * 7);
    return summarize(rows, 'practice', a, addDays(a, 6)).three;
  });
  const has = weeks.filter((w) => w.pct !== null).length;
  return (
    <Card title="3-pt trend · 8 weeks" testId="w-trend" right={<span className="meta">hollow = under {s.smallSampleThreshold} shots</span>}>
      {has < 2 ? <p className="meta">Log 3-pointers in at least two different weeks to see a trend.</p> : <Sparkline points={weeks.map((w) => ({ v: w.pct, small: w.attempts < s.smallSampleThreshold }))} />}
    </Card>
  );
}

export function Sparkline(props: { points: { v: number | null; small: boolean }[]; h?: number }) {
  const w = 320, h = props.h ?? 64;
  const vals = props.points.map((p) => p.v).filter((v): v is number => v !== null);
  const mn = Math.min(...vals) - 0.02, mx = Math.max(...vals) + 0.02;
  const X = (i: number) => 6 + (i * (w - 12)) / (props.points.length - 1);
  const Y = (v: number) => h - 6 - ((v - mn) / (mx - mn || 1)) * (h - 12);
  // Gaps where there is no data: the line breaks, never drops to 0.
  const segs: string[] = [];
  let cur = '';
  props.points.forEach((p, i) => {
    if (p.v === null) { if (cur) segs.push(cur); cur = ''; return; }
    cur += `${cur ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.v).toFixed(1)}`;
  });
  if (cur) segs.push(cur);
  const last = [...props.points].reverse().find((p) => p.v !== null);
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`3-point trend, latest ${last ? formatPct(last.v, 0) : 'no data'}`} preserveAspectRatio="none">
      {segs.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--color-series-current)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />)}
      {props.points.map((p, i) => p.v === null ? null : <circle key={i} cx={X(i)} cy={Y(p.v)} r={i === props.points.length - 1 ? 4.5 : 3.2} fill={p.small ? 'var(--color-bg-surface)' : 'var(--color-series-current)'} stroke="var(--color-series-current)" strokeWidth="2" />)}
    </svg>
  );
}

export { updateSettings };

/** Phase 2 entry point: last night's logged sleep (only real data) plus links to Recovery and Fuel. */
function RecoveryHomeWidget(props: { go: (r: string) => void }) {
  const db = useDb();
  const today = todayLocal();
  const last = useLiveQuery(async () => (await db.table('sleepLogs').where('date').equals(today).toArray() as { deletedAt: string | null; bedtime: string; wakeTime: string; durationMin: number; energy: number }[]).find((s) => !s.deletedAt) ?? null, [today]);
  return (
    <Card title="Sleep, recovery & fuel" testId="w-recovery">
      <div className="soon-row"><span className="icon-tile"><Moon size={26} aria-hidden="true" /></span>
        <p className="meta" data-testid="home-sleep">{last ? `Last night: ${last.bedtime}–${last.wakeTime} · ${fmtSleep(last.durationMin)} · energy ${last.energy}/5` : 'No sleep logged for last night yet.'}</p></div>
      <div className="btn-row">
        <button type="button" className="btn secondary" onClick={() => props.go('/recovery')} data-testid="home-recovery"><Moon size={20} aria-hidden="true" /> Recovery <ChevronRight size={18} aria-hidden="true" /></button>
        <button type="button" className="btn secondary" onClick={() => props.go('/fuel')} data-testid="home-fuel"><Apple size={20} aria-hidden="true" /> Fuel <ChevronRight size={18} aria-hidden="true" /></button>
      </div>
    </Card>
  );
}

function fmtSleep(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
}
