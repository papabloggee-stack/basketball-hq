import { createContext, useEffect, useState, type ReactNode } from 'react';
import type { BhqDb } from '../db/db';
import { isLocalDate, todayLocal } from '../domain/dates';
import type { ShotCategory } from '../domain/types';
import { useAppUpdate } from '../pwa/useUpdate';
import { DbContext } from './context';
import { CourtScreen } from './CourtScreen';
import { DataScreen } from './DataScreen';
import { ErrorBoundary } from './ErrorBoundary';
import { FuelScreen } from './FuelScreen';
import { RecoveryScreen } from './RecoveryScreen';
import { HomeScreen } from './HomeScreen';
import { Share2 } from './icons';
import { ArrowLeft, CalendarDays, ChartColumn, Dumbbell, Ellipsis, House, Plus } from './icons';
import { LogScreen } from './LogScreen';
import { LogSheet } from './LogSheet';
import { MoreScreen, SettingsScreen } from './MoreScreen';
import { SaveErrorBanner, SaveStatus } from './SaveStatus';
import { ScheduleScreen } from './ScheduleScreen';
import { ShareSheet } from './ShareSheet';
import { StatsScreen } from './StatsScreen';
import { TrackerScreen } from './TrackerScreen';
import { TrainScreen } from './TrainScreen';
import { WorkoutBuilder } from './WorkoutBuilder';
import { getCourtMode, setCourtMode } from './settingsHooks';

/** Compact Stats (PIXEL compact-ui-spec §4.4): phones show the view switch, period chips and date as ONE control row.
 *  StatsTabs owns the row and publishes a slot element; the Stats screens portal their period chips + date chip into it on phones. */
export const StatsControlsSlot = createContext<HTMLElement | null>(null);
export function useCompactPhone() {
  const q = '(max-width: 639px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(q).matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

type Tab = 'home' | 'schedule' | 'train' | 'stats' | 'more';
const TABS: { id: Tab; label: string; Icon: typeof House }[] = [
  { id: 'home', label: 'Home', Icon: House },
  { id: 'schedule', label: 'Schedule', Icon: CalendarDays },
  { id: 'train', label: 'Train', Icon: Dumbbell },
  { id: 'stats', label: 'Stats', Icon: ChartColumn },
  { id: 'more', label: 'More', Icon: Ellipsis },
];

/**
 * Hash routes (DESIGN-SPEC §8):
 *  #/ home · #/schedule · #/train[/today|/workouts|/drills] · #/train/workout/<id> (builder)
 *  #/track[/<drillEntryId>] (full-screen tracker) · #/stats[/summary] (shooting court | summary)
 *  #/more · #/more/data · #/more/settings · #/log (manual entry & corrections)
 *  #/recovery · #/fuel (phase 2: sleep & recovery for RESET, food & water for FUEL; reached from More / Home / Log)
 *  Legacy aliases kept so old links work: #/court → #/stats, #/data → #/more/data.
 */
export interface Route { tab: Tab; parts: string[] }
export function parseRoute(hash: string): Route {
  let parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'court') parts = ['stats'];
  if (parts[0] === 'data') parts = ['more', 'data'];
  const head = parts[0] ?? 'home';
  if (head === 'track') return { tab: 'train', parts };
  if (head === 'log' || head === 'recovery' || head === 'fuel') return { tab: 'more', parts };
  const tab = (TABS.find((t) => t.id === head)?.id ?? 'home') as Tab;
  return { tab, parts: [tab, ...parts.slice(1)] };
}

export function App({ db }: { db: BhqDb }) {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  const [date, setDate] = useState(todayLocal());
  const [preset, setPreset] = useState<{ category: ShotCategory; locationId: string } | null>(null);
  const [dbGone, setDbGone] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [share, setShare] = useState<{ workoutId?: string } | null>(null);
  const upd = useAppUpdate();
  useEffect(() => { setCourtMode(getCourtMode()); }, []);

  useEffect(() => {
    const onHash = () => { const r = parseRoute(location.hash); setRoute(r); if (r.parts[0] === 'schedule' && isLocalDate(r.parts[1])) setDate(r.parts[1]); };
    const onGone = () => setDbGone(true);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('bhq-db-versionchange', onGone);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('bhq-db-versionchange', onGone); };
  }, []);
  const nav = (path: string, replace = false) => { if (replace) history.replaceState(null, '', `#${path.startsWith('/') ? path : `/${path}`}`); else location.hash = path; const r = parseRoute(location.hash); setRoute(r); if (r.parts[0] === 'schedule' && isLocalDate(r.parts[1])) setDate(r.parts[1]); window.scrollTo(0, 0); };

  const p = route.parts;
  const wellbeing = p[0] === 'recovery' || p[0] === 'fuel';
  const fullScreen = p[0] === 'track' || (p[0] === 'train' && p[1] === 'workout') || p[0] === 'log' || (p[0] === 'more' && !!p[1]) || wellbeing;
  const showLog = !fullScreen && !logOpen; // header "+ Log" pill: five tab screens only (PIXEL v1.1 §6.8)
  let title = '';
  let back: (() => void) | null = null;
  let screen: ReactNode = null;

  if (p[0] === 'track') {
    title = p[1] ? 'Workout' : 'Quick shot set'; back = () => history.length > 1 ? history.back() : nav('/train');
    screen = <TrackerScreen key={p[1] ?? 'quick'} drillEntryId={p[1]} date={date} setDate={setDate} go={nav} onShareWorkout={(workoutId) => setShare({ workoutId })} />;
  } else if (p[0] === 'recovery') {
    title = 'Recovery'; back = () => nav('/more');
    screen = <RecoveryScreen />;
  } else if (p[0] === 'fuel') {
    title = 'Fuel'; back = () => nav('/more');
    screen = <FuelScreen />;
  } else if (p[0] === 'log') {
    title = 'Log & correct'; back = () => nav('/more');
    screen = <LogScreen date={date} setDate={setDate} preset={preset} />;
  } else if (route.tab === 'home') {
    screen = <HomeScreen go={nav} openLog={() => setLogOpen(true)} />;
  } else if (route.tab === 'schedule') {
    title = 'Schedule'; screen = <ScheduleScreen date={date} setDate={setDate} go={nav} />;
  } else if (route.tab === 'train') {
    if (p[1] === 'workout' && p[2]) { title = 'Workout builder'; back = () => nav('/train/workouts'); screen = <WorkoutBuilder templateId={p[2]} back={() => nav('/train/workouts')} />; }
    else { title = 'Train'; screen = <TrainScreen go={nav} section={(p[1] as 'today' | 'workouts' | 'drills') ?? 'today'} />; }
  } else if (route.tab === 'stats') {
    title = 'Stats';
    screen = p[1] === 'summary'
      ? <StatsTabs go={nav} active="summary" onShare={() => setShare({})}><StatsScreen date={date} setDate={setDate} /></StatsTabs>
      : <StatsTabs go={nav} active="shooting" onShare={() => setShare({})}><CourtScreen date={date} setDate={setDate} onLogSpot={(category, locationId) => { setPreset({ category, locationId }); nav('/log'); }} /></StatsTabs>;
  } else if (route.tab === 'more') {
    if (p[1] === 'data') { title = 'Data & backup'; back = () => nav('/more'); screen = <DataScreen checkForUpdate={upd.checkForUpdate} />; }
    else if (p[1] === 'settings') { title = 'Settings'; back = () => nav('/more'); screen = <SettingsScreen go={nav} />; }
    else { title = 'More'; screen = <MoreScreen go={nav} onShare={() => setShare({})} />; }
  }

  return (
    <DbContext.Provider value={db}>
      <div className={`shell ${fullScreen ? 'full' : ''}`} data-testid="app-shell" data-route={p.join('/')}>
        <header className="topbar">
          {back && <button type="button" className="icon-btn" aria-label="Back" onClick={back} data-testid="back"><ArrowLeft size={24} aria-hidden="true" /></button>}
          {title ? <h1 className="topbar-title">{title}</h1> : <Wordmark />}
          {route.tab === 'stats' && !fullScreen && <button type="button" className="icon-btn head-icon compact-only" aria-label="Share with APEX" onClick={() => setShare({})} data-testid="share-apex-stats"><Share2 size={22} aria-hidden="true" /></button>}
          {showLog && <button type="button" className="log-pill" onClick={() => setLogOpen(true)} data-testid="log-pill"><Plus size={18} aria-hidden="true" strokeWidth={2.4} /> Log</button>}
          <SaveStatus onClick={() => nav('/more/data')} />
        </header>
        {upd.needRefresh && (
          <div className="banner info" role="status" data-testid="update-banner">
            <span>A new version is ready. Your data is kept.</span>
            <div className="banner-actions">
              <button type="button" className="btn primary sm" onClick={upd.applyUpdate} data-testid="update-apply">Update now</button>
              <button type="button" className="btn ghost sm" onClick={upd.dismiss}>Later</button>
            </div>
          </div>
        )}
        {dbGone && <div className="banner danger" role="alert"><span>The app was updated in another tab. Reload to continue (your data is safe).</span><button type="button" className="btn ghost sm" onClick={() => location.reload()}>Reload</button></div>}
        <SaveErrorBanner />
        <main>
          <ErrorBoundary db={db}>{screen}</ErrorBoundary>
        </main>
        {!fullScreen && (
          <nav className="tabbar" aria-label="Main">
            {TABS.map(({ id, label, Icon }) => (
              <button key={id} type="button" className={route.tab === id ? 'on' : ''} aria-current={route.tab === id ? 'page' : undefined} onClick={() => nav(id === 'home' ? '/' : `/${id}`)} data-testid={`tab-${id}`}>
                <Icon size={24} aria-hidden="true" strokeWidth={1.9} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        )}
        {share && <ShareSheet workoutId={share.workoutId} onClose={() => setShare(null)} />}
        {logOpen && <LogSheet onClose={() => setLogOpen(false)} go={(r) => { setLogOpen(false); nav(r); }} />}
      </div>
    </DbContext.Provider>
  );
}

function StatsTabs(props: { go: (r: string) => void; active: 'shooting' | 'summary'; onShare: () => void; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <StatsControlsSlot.Provider value={slot}>
      <div className="screen stats-head">
        <div className="stats-controls compact-only">
          <div className="seg view-seg" role="tablist" aria-label="Stats views">
            <button type="button" role="tab" aria-selected={props.active === 'shooting'} className={props.active === 'shooting' ? 'on' : ''} onClick={() => props.go('/stats')} data-testid="stats-shooting-compact">Shooting</button>
            <button type="button" role="tab" aria-selected={props.active === 'summary'} className={props.active === 'summary' ? 'on' : ''} onClick={() => props.go('/stats/summary')} data-testid="stats-summary-compact">Summary</button>
          </div>
          <div className="stats-slot" ref={setSlot} style={{ display: 'contents' }} />
        </div>
        <div className="seg desk-only" role="tablist" aria-label="Stats views">
          <button type="button" role="tab" aria-selected={props.active === 'shooting'} className={props.active === 'shooting' ? 'on' : ''} onClick={() => props.go('/stats')} data-testid="stats-shooting">Shooting</button>
          <button type="button" role="tab" aria-selected={props.active === 'summary'} className={props.active === 'summary' ? 'on' : ''} onClick={() => props.go('/stats/summary')} data-testid="stats-summary">Summary</button>
        </div>
        <button type="button" className="btn secondary wide share-entry desk-only" onClick={props.onShare}><Share2 size={20} aria-hidden="true" /> Share with APEX</button>
      </div>
      {props.children}
    </StatsControlsSlot.Provider>
  );
}

export function Wordmark() {
  return (
    <div className="wordmark" aria-label="Basketball HQ">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true" className="ball">
        <circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2v20" /><path d="M5 4.9c2.6 2.2 3.9 4.6 3.9 7.1s-1.3 4.9-3.9 7.1" /><path d="M19 4.9c-2.6 2.2-3.9 4.6-3.9 7.1s1.3 4.9 3.9 7.1" />
      </svg>
      <span>BASKETBALL <b>HQ</b></span>
    </div>
  );
}
