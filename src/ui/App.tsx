import { useEffect, useState } from 'react';
import type { BhqDb } from '../db/db';
import { todayLocal } from '../domain/dates';
import type { ShotCategory } from '../domain/types';
import { useAppUpdate } from '../pwa/useUpdate';
import { DbContext } from './context';
import { DataScreen } from './DataScreen';
import { ErrorBoundary } from './ErrorBoundary';
import { LogScreen } from './LogScreen';
import { SaveErrorBanner, SaveStatus } from './SaveStatus';
import { StatsScreen } from './StatsScreen';
import { CourtScreen } from './CourtScreen';
import { ScheduleScreen } from './ScheduleScreen';
import { TrackerScreen } from './TrackerScreen';
import { TrainScreen } from './TrainScreen';
import { WorkoutBuilder } from './WorkoutBuilder';

type Tab = 'schedule' | 'train' | 'log' | 'court' | 'stats' | 'data';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'schedule', label: 'Schedule', icon: '▦' },
  { id: 'train', label: 'Train', icon: '◎' },
  { id: 'log', label: 'Log', icon: '＋' },
  { id: 'court', label: 'Court', icon: '◠' },
  { id: 'stats', label: 'Stats', icon: '▤' },
  { id: 'data', label: 'Data', icon: '⛁' },
];

/** Routes: #/<tab>, #/train/workout/<id>, #/track, #/track/<drillEntryId>. Default tab stays Log so existing links work. */
function routeFromHash(): { tab: Tab; sub: string[] } {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'track') return { tab: 'train', sub: parts };
  const tab = (TABS.find((t) => t.id === parts[0])?.id ?? 'log') as Tab;
  return { tab, sub: parts.slice(1) };
}

export function App({ db }: { db: BhqDb }) {
  const [route, setRoute] = useState(routeFromHash);
  const tab = route.tab;
  const [date, setDate] = useState(todayLocal());
  const [preset, setPreset] = useState<{ category: ShotCategory; locationId: string } | null>(null);
  const [dbGone, setDbGone] = useState(false);
  const upd = useAppUpdate();

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    const onGone = () => setDbGone(true);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('bhq-db-versionchange', onGone);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('bhq-db-versionchange', onGone); };
  }, []);
  const nav = (path: string) => { location.hash = path; setRoute(routeFromHash()); window.scrollTo(0, 0); };
  const go = (t: Tab) => nav(`/${t}`);
  const sub = route.sub;

  return (
    <DbContext.Provider value={db}>
      <header className="topbar">
        <div className="brand">Basketball HQ</div>
        <SaveStatus />
      </header>
      <div className="placeholder-banner" data-testid="placeholder-banner">PLACEHOLDER UI — foundation build, final design pending PIXEL</div>
      {upd.needRefresh && (
        <div className="banner info" role="status" data-testid="update-banner">
          A new version is ready. Your data is kept.
          <button type="button" className="primary sm" onClick={upd.applyUpdate} data-testid="update-apply">Update now</button>
          <button type="button" className="ghost" onClick={upd.dismiss}>Later</button>
        </div>
      )}
      {dbGone && <div className="banner danger" role="alert">The app was updated in another tab. Reload to continue (your data is safe).<button type="button" className="ghost" onClick={() => location.reload()}>Reload</button></div>}
      <SaveErrorBanner />
      <main>
        <ErrorBoundary db={db}>
          {tab === 'schedule' && <ScheduleScreen date={date} setDate={setDate} go={nav} />}
          {tab === 'train' && sub[0] === 'track' && <TrackerScreen drillEntryId={sub[1]} date={date} setDate={setDate} />}
          {tab === 'train' && sub[0] === 'workout' && sub[1] && <WorkoutBuilder templateId={sub[1]} back={() => nav('/train')} />}
          {tab === 'train' && !sub[0] && <TrainScreen go={nav} />}
          {tab === 'log' && <LogScreen date={date} setDate={setDate} preset={preset} />}
          {tab === 'court' && <CourtScreen date={date} setDate={setDate} onLogSpot={(category, locationId) => { setPreset({ category, locationId }); go('log'); }} />}
          {tab === 'stats' && <StatsScreen date={date} setDate={setDate} />}
          {tab === 'data' && <DataScreen checkForUpdate={upd.checkForUpdate} />}
        </ErrorBoundary>
      </main>
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.id)} data-testid={`tab-${t.id}`}>
            <span aria-hidden="true" className="ti">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </DbContext.Provider>
  );
}
