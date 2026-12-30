import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { BhqDb } from '../db/db';
import { saveTracker } from '../db/saveTracker';
import { v3Tables } from '../db/repo/v3';
import { clearGlobalToast, useGlobalToast } from './drafts';
import { Toast } from './kit';
import { isLocalDate, todayLocal } from '../domain/dates';
import type { ShotCategory } from '../domain/types';
import { useAppUpdate } from '../pwa/useUpdate';
import { DbContext } from './context';
import { CourtScreen } from './CourtScreen';
import { DataScreen } from './DataScreen';
import { ErrorBoundary } from './ErrorBoundary';
import { FuelScreen } from './FuelScreen';
import { HomeScreen } from './HomeScreen';
import { ArrowLeft, BarChart3, Dumbbell, House, Share2, User } from './icons';
import { LogScreen } from './LogScreen';
import { MeScreen } from './MeScreen';
import { SettingsScreen } from './MoreScreen';
import { RecoveryScreen } from './RecoveryScreen';
import { SaveErrorBanner, SaveStatus } from './SaveStatus';
import { ScoutingProfileScreen } from './ScoutingProfileScreen';
import { ShareSheet } from './ShareSheet';
import { StatsScreen } from './StatsScreen';
import { GameLogFormScreen, PostGameCheckinScreen, PreGameChecklistScreen, StatsGamesScreen } from './StatsGamesScreen';
import { StatsPhysicalScreen } from './StatsPhysicalScreen';
import { TrackerScreen } from './TrackerScreen';
import { TrainScreen, type TrainSection } from './TrainScreen';
import { WorkoutBuilder } from './WorkoutBuilder';
import { getCourtMode, setCourtMode } from './settingsHooks';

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

type Tab = 'home' | 'train' | 'stats' | 'me';
const TABS: { id: Tab; label: string; Icon: typeof House }[] = [
  { id: 'home', label: 'Home', Icon: House },
  { id: 'train', label: 'Train', Icon: Dumbbell },
  { id: 'stats', label: 'Stats', Icon: BarChart3 },
  { id: 'me', label: 'Me', Icon: User },
];

export interface Route { tab: Tab; parts: string[] }

/**
 * v3 Hash Routes with 100% Legacy Alias Compatibility (SPEC §2):
 *  #/home · #/train[/today|/schedule|/workouts|/drills|/workout/:id]
 *  #/track[/:id] · #/stats[/games|/games/log|/games/pregame|/games/postgame[/:id]|/shooting|/physical]
 *  #/me[/recovery|/fuel|/scouting|/data|/settings] · #/log
 *  Legacy aliases: #/schedule -> #/train/schedule · #/more -> #/me · #/more/data & #/data -> #/me/data
 *  #/more/settings -> #/me/settings · #/court & #/stats/summary -> #/stats/shooting
 *  #/recovery -> #/me/recovery · #/fuel -> #/me/fuel
 */
export function parseRoute(hash: string): Route {
  let parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts.length === 0) return { tab: 'home', parts: ['home'] };

  // Legacy route aliases
  if (parts[0] === 'schedule') parts = ['train', 'schedule', ...parts.slice(1)];
  else if (parts[0] === 'court') parts = ['stats', 'shooting'];
  else if (parts[0] === 'data') parts = ['me', 'data'];
  else if (parts[0] === 'more') parts = ['me', ...parts.slice(1)];
  else if (parts[0] === 'recovery') parts = ['me', 'recovery'];
  else if (parts[0] === 'fuel') parts = ['me', 'fuel'];
  // Keep #/stats/summary working directly as Shooting Summary

  const head = parts[0] ?? 'home';
  if (head === 'track') return { tab: 'train', parts };
  if (head === 'log') return { tab: 'me', parts };
  const tab = (TABS.find((t) => t.id === head)?.id ?? 'home') as Tab;
  return { tab, parts: [tab, ...parts.slice(1)] };
}

export function App({ db }: { db: BhqDb }) {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  const [date, setDate] = useState(todayLocal());
  const [preset, setPreset] = useState<{ category: ShotCategory; locationId: string } | null>(null);
  const [dbGone, setDbGone] = useState(false);
  const [share, setShare] = useState<{ workoutId?: string } | null>(null);
  const upd = useAppUpdate();
  const globalToast = useGlobalToast();
  // A global toast (e.g. "Workout saved to library") belongs to the screen it landed on; clear it on the next navigation
  // so it never reappears stale on another screen such as Quick session.
  const toastRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (!globalToast) { toastRouteRef.current = null; return; }
    const here = location.hash;
    if (toastRouteRef.current === null) toastRouteRef.current = here;
    else if (toastRouteRef.current !== here) clearGlobalToast();
  }, [globalToast, route]);
  const gameCount = useLiveQuery(() => v3Tables(db).gameLogs.filter((g) => !g.deletedAt).count(), [db], 0);
  useEffect(() => { setCourtMode(getCourtMode()); }, []);

  useEffect(() => {
    const onHash = () => {
      saveTracker.clearError();
      const r = parseRoute(location.hash);
      setRoute(r);
      if (r.parts[0] === 'train' && r.parts[1] === 'schedule' && isLocalDate(r.parts[2])) setDate(r.parts[2]);
    };
    const onGone = () => setDbGone(true);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('bhq-db-versionchange', onGone);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('bhq-db-versionchange', onGone);
    };
  }, []);

  const nav = (path: string, replace = false) => {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    if (replace) history.replaceState(null, '', `#${normalized}`);
    else location.hash = normalized;
    saveTracker.clearError();
    const r = parseRoute(location.hash);
    setRoute(r);
    if (r.parts[0] === 'train' && r.parts[1] === 'schedule' && isLocalDate(r.parts[2])) setDate(r.parts[2]);
    window.scrollTo(0, 0);
  };

  const p = route.parts;
  const isStatsSubPage = p[0] === 'stats' && p[1] === 'games' && !!p[2];
  const isMeSubPage = p[0] === 'me' && !!p[1];
  const fullScreen = p[0] === 'track' || (p[0] === 'train' && p[1] === 'workout') || p[0] === 'log' || isMeSubPage || isStatsSubPage;

  let title = '';
  let back: (() => void) | null = null;
  let screen: ReactNode = null;

  if (p[0] === 'track') {
    title = p[1] ? 'Workout' : 'Quick shot set';
    back = () => (history.length > 1 ? history.back() : nav('/train/today'));
    screen = <TrackerScreen key={p[1] ?? 'quick'} drillEntryId={p[1]} date={date} setDate={setDate} go={nav} onShareWorkout={(workoutId) => setShare({ workoutId })} />;
  } else if (p[0] === 'log') {
    title = 'Log & correct';
    back = () => nav('/me');
    screen = <LogScreen date={date} setDate={setDate} preset={preset} />;
  } else if (route.tab === 'home') {
    screen = <HomeScreen go={nav} />;
  } else if (route.tab === 'train') {
    if (p[1] === 'workout' && p[2]) {
      title = 'Workout builder';
      back = () => nav('/train/workouts');
      screen = <WorkoutBuilder templateId={p[2]} back={() => nav('/train/workouts')} />;
    } else {
      title = 'Train';
      const sec = (p[1] as TrainSection | undefined) ?? 'today';
      screen = <TrainScreen go={nav} section={sec} date={date} setDate={setDate} />;
    }
  } else if (route.tab === 'stats') {
    if (p[1] === 'games' && p[2] === 'log') {
      title = 'Log game';
      back = () => nav('/stats/games');
      screen = <GameLogFormScreen go={nav} />;
    } else if (p[1] === 'games' && p[2] === 'pregame') {
      title = 'Pre-game checklist';
      back = () => nav('/stats/games');
      screen = <PreGameChecklistScreen go={nav} />;
    } else if (p[1] === 'games' && p[2] === 'postgame') {
      title = 'Post-game check-in';
      back = () => nav('/stats/games');
      screen = <PostGameCheckinScreen gameId={p[3]} go={nav} />;
    } else if (p[1] === 'summary') {
      title = 'Stats';
      screen = (
        <StatsTabs go={nav} active="shooting" onShare={() => setShare({})}>
          <StatsScreen date={date} setDate={setDate} />
        </StatsTabs>
      );
    } else if (p[1] === 'shooting' || (!p[1] && gameCount === 0)) {
      title = 'Stats';
      screen = (
        <StatsTabs go={nav} active="shooting" onShare={() => setShare({})}>
          <CourtScreen date={date} setDate={setDate} go={nav} onLogSpot={(category, locationId) => { setPreset({ category, locationId }); nav('/log'); }} />
        </StatsTabs>
      );
    } else if (p[1] === 'physical') {
      title = 'Stats';
      screen = (
        <StatsTabs go={nav} active="physical" onShare={() => setShare({})}>
          <StatsPhysicalScreen />
        </StatsTabs>
      );
    } else {
      title = 'Stats';
      screen = (
        <StatsTabs go={nav} active="games" onShare={() => setShare({})}>
          <StatsGamesScreen go={nav} />
        </StatsTabs>
      );
    }
  } else if (route.tab === 'me') {
    if (p[1] === 'recovery') {
      title = 'Recovery';
      back = () => nav('/me');
      screen = <RecoveryScreen />;
    } else if (p[1] === 'fuel') {
      title = 'Fuel';
      back = () => nav('/me');
      screen = <FuelScreen />;
    } else if (p[1] === 'scouting') {
      title = 'Scouting Profile';
      back = () => nav('/me');
      screen = <ScoutingProfileScreen />;
    } else if (p[1] === 'data') {
      title = 'Data & backup';
      back = () => nav('/me');
      screen = <DataScreen checkForUpdate={upd.checkForUpdate} />;
    } else if (p[1] === 'settings') {
      title = 'Settings';
      back = () => nav('/me');
      screen = <SettingsScreen go={nav} />;
    } else {
      title = 'Me';
      screen = <MeScreen go={nav} onShare={() => setShare({})} />;
    }
  }

  const showTopbar = route.tab !== 'home' || fullScreen;

  return (
    <DbContext.Provider value={db}>
      <div className={`shell ${fullScreen ? 'full' : ''}`} data-testid="app-shell" data-route={p.join('/')}>
        {showTopbar && (
          <header className="topbar">
            {back && <button type="button" className="icon-btn" aria-label="Back" onClick={back} data-testid="back"><ArrowLeft size={22} aria-hidden="true" /></button>}
            {title ? <h1 className="topbar-title">{title}</h1> : <Wordmark />}
            {route.tab === 'stats' && !fullScreen && (
              <button type="button" className="icon-btn head-icon" aria-label="Share with APEX" onClick={() => setShare({})} data-testid="share-apex-stats">
                <Share2 size={20} aria-hidden="true" />
              </button>
            )}
            <SaveStatus onClick={() => nav('/me/data')} />
          </header>
        )}
        {!showTopbar && <SaveStatus onClick={() => nav('/me/data')} />}
        {upd.needRefresh && (
          <div className="banner info" role="status" data-testid="update-banner">
            <span>A new version is ready. Your data is kept.</span>
            <div className="banner-actions">
              <button type="button" className="btn primary sm" onClick={upd.applyUpdate} data-testid="update-apply">Update now</button>
              <button type="button" className="btn ghost sm" onClick={upd.dismiss}>Later</button>
            </div>
          </div>
        )}
        {dbGone && (
          <div className="banner danger" role="alert">
            <span>The app was updated in another tab. Reload to continue (your data is safe).</span>
            <button type="button" className="btn ghost sm" onClick={() => location.reload()}>Reload</button>
          </div>
        )}
        <SaveErrorBanner />
        <main>
          <ErrorBoundary db={db}>{screen}</ErrorBoundary>
        </main>
        {!fullScreen && (
          <nav className="tabbar" aria-label="Main">
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={route.tab === id ? 'on' : ''}
                aria-current={route.tab === id ? 'page' : undefined}
                onClick={() => nav(id === 'home' ? '/' : `/${id}`)}
                data-testid={`tab-${id}`}
              >
                <Icon size={22} aria-hidden="true" strokeWidth={1.85} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        )}
        {share && <ShareSheet workoutId={share.workoutId} onClose={() => setShare(null)} />}
      {globalToast && <Toast key={globalToast.id} text={globalToast.text} actionLabel={globalToast.actionLabel} onAction={() => { globalToast.onAction?.(); clearGlobalToast(); }} onDone={clearGlobalToast} testId="global-toast" />}
      </div>
    </DbContext.Provider>
  );
}

function StatsTabs(props: { go: (r: string) => void; active: 'games' | 'shooting' | 'physical'; onShare: () => void; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <StatsControlsSlot.Provider value={slot}>
      <div className="screen stats-head" style={{ gap: 12 }}>
        <div className="seg" role="tablist" aria-label="Stats views">
          <button type="button" role="tab" aria-selected={props.active === 'games'} className={props.active === 'games' ? 'on' : ''} onClick={() => props.go('/stats/games')} data-testid="stats-games">Games</button>
          <button type="button" role="tab" aria-selected={props.active === 'shooting'} className={props.active === 'shooting' ? 'on' : ''} onClick={() => props.go('/stats/shooting')} data-testid="stats-shooting">Shooting</button>
          <button type="button" role="tab" aria-selected={props.active === 'physical'} className={props.active === 'physical' ? 'on' : ''} onClick={() => props.go('/stats/physical')} data-testid="stats-physical">Physical</button>
        </div>
        <div className="stats-slot" ref={setSlot} style={{ display: 'contents' }} />
      </div>
      {props.children}
    </StatsControlsSlot.Provider>
  );
}

export function Wordmark() {
  return (
    <div className="wordmark" aria-label="Basketball HQ">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true" className="ball">
        <circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2v20" /><path d="M5 4.9c2.6 2.2 3.9 4.6 3.9 7.1s-1.3 4.9-3.9 7.1" /><path d="M19 4.9c-2.6 2.2-3.9 4.6-3.9 7.1s1.3 4.9 3.9 7.1" />
      </svg>
      <span>BASKETBALL <b>HQ</b></span>
    </div>
  );
}
