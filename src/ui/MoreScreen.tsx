import { useState } from 'react';
import { CATEGORY_LABEL, HOME_WIDGET_LABEL, SHOT_CATEGORIES, normalizeWidgets, type HomeWidgetPref } from '../domain/types';
import { friendlyMessage } from '../db/errors';
import { updateSettings } from '../db/repo/settings';
import { useDb, useSaveState } from './context';
import { Apple, ChevronDown, ChevronRight, ChevronUp, Share2, Copy, Download, HardDrive, LayoutDashboard, Moon, Pencil, Settings, Target, Trophy } from './icons';
import { SetSizePicker, Sheet } from './kit';
import { getCourtMode, setCourtMode, useSettings } from './settingsHooks';

export function MoreScreen(props: { go: (r: string) => void; onShare: () => void }) {
  const s = useSettings();
  const save = useSaveState();
  const days = s.lastBackupAt ? Math.floor((Date.now() - Date.parse(s.lastBackupAt)) / 86400000) : null;
  const Row = (p: { icon: React.ReactNode; label: string; sub?: string; to?: string; soon?: boolean; testId?: string }) => (
    <li><button type="button" className="list-row nav" disabled={p.soon} onClick={() => p.to && props.go(p.to)} data-testid={p.testId}>
      <span className="icon-tile sm">{p.icon}</span>
      <span className="grow"><b>{p.label}</b>{p.sub && <small className="meta">{p.sub}</small>}</span>
      {p.soon ? <span className="chip">Phase 2</span> : <ChevronRight size={20} aria-hidden="true" />}
    </button></li>
  );
  return (
    <section className="screen" aria-label="More">
      <button type="button" className="card status-card" onClick={() => props.go('/more/data')} data-testid="storage-card">
        <span className={`save-pill ${save.status === 'error' ? 'error' : 'saved'}`}><i className="dot" />{save.status === 'error' ? 'Not saved' : 'Saved'}</span>
        <span className="grow"><b>Stored on this device only</b><small className="meta">Last backup: {days === null ? 'never' : days === 0 ? 'today' : `${days} days ago`} · Sync off</small></span>
        <ChevronRight size={20} aria-hidden="true" />
      </button>
      <ul className="card list flush">
        <Row icon={<Copy size={20} />} label="Workouts & templates" to="/train/workouts" testId="more-workouts" />
        <Row icon={<Pencil size={20} />} label="Manual entry & corrections" sub="Add or fix shots for any date" to="/log" testId="more-log" />
        <Row icon={<HardDrive size={20} />} label="Data & backup" sub="Backup file, JSON, stats CSV, restore" to="/more/data" testId="more-data" />
        <li><button type="button" className="list-row nav" onClick={props.onShare} data-testid="more-share-apex">
          <span className="icon-tile sm"><Share2 size={20} /></span>
          <span className="grow"><b>Share with APEX</b><small className="meta">Summary of a period as text you can send or copy</small></span>
          <ChevronRight size={20} aria-hidden="true" />
        </button></li>
        <Row icon={<Settings size={20} />} label="Settings" sub="Vibration, court mode, set sizes, widgets" to="/more/settings" testId="more-settings" />
        <Row icon={<Trophy size={20} />} label="Game journal" soon />
        <Row icon={<Moon size={20} />} label="Recovery" sub="Sleep log, recovery routine, weekly summary for RESET" to="/recovery" testId="more-recovery" />
        <Row icon={<Apple size={20} />} label="Fuel" sub="Meals, water, weekly summary for FUEL" to="/fuel" testId="more-fuel" />
        <Row icon={<Target size={20} />} label="Goals & development plan" soon />
      </ul>
      <p className="meta center">Basketball HQ · build {__BHQ_BUILD__}</p>
    </section>
  );
}

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: string; sub?: string; testId?: string }) {
  return (
    <label className="switch-row">
      <span className="grow"><b>{props.label}</b>{props.sub && <small className="meta">{props.sub}</small>}</span>
      <input type="checkbox" role="switch" className="switch" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} data-testid={props.testId} aria-label={props.label} />
    </label>
  );
}

export function SettingsScreen(props: { go: (r: string) => void }) {
  const db = useDb();
  const s = useSettings();
  const [court, setCourt] = useState(getCourtMode());
  const [err, setErr] = useState<string | null>(null);
  const [sizes, setSizes] = useState(false);
  const [thr, setThr] = useState(String(s.smallSampleThreshold));
  const run = async (p: Parameters<typeof updateSettings>[1]) => { setErr(null); try { await updateSettings(db, p); } catch (e) { setErr(friendlyMessage(e)); } };
  const widgets = normalizeWidgets(s.homeWidgets);
  const setW = (next: HomeWidgetPref[]) => void run({ homeWidgets: next });
  const move = (i: number, d: -1 | 1) => { const n = [...widgets]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j]!, n[i]!]; setW(n); };

  return (
    <section className="screen" aria-label="Settings">
      {err && <p className="error" role="alert">{err}</p>}
      <div className="card list flush">
        <Switch label="Vibration" sub="Short buzz on every Make / Miss tap · on by default" checked={s.vibration} onChange={(v) => void run({ vibration: v })} testId="set-vibration" />
        <Switch label="Court mode" sub="Higher contrast for bright gyms (this device)" checked={court} onChange={(v) => { setCourt(v); setCourtMode(v); }} testId="set-court-mode" />
        <button type="button" className="list-row nav" onClick={() => setSizes(true)} data-testid="set-sizes">
          <span className="grow"><b>Default set size (quick sessions)</b><small className="meta">{SHOT_CATEGORIES.map((c) => `${CATEGORY_LABEL[c]} ${s.setSizeByCategory[c]}`).join(' · ')}</small></span>
          <ChevronRight size={20} aria-hidden="true" />
        </button>
        <label className="switch-row">
          <span className="grow"><b>Small-sample threshold</b><small className="meta">Spots with fewer shots show grey, no colour rating</small></span>
          <input className="input xs num" inputMode="numeric" value={thr} onChange={(e) => setThr(e.target.value)} data-testid="set-small"
            onBlur={() => { const n = Number(thr); if (/^\d+$/.test(thr) && n >= 1 && n <= 500) void run({ smallSampleThreshold: n }); else { setErr('Threshold must be a whole number from 1 to 500.'); setThr(String(s.smallSampleThreshold)); } }} />
        </label>
      </div>

      <h2 className="section-h"><LayoutDashboard size={20} aria-hidden="true" /> Dashboard widgets</h2>
      <p className="meta">Show, hide and reorder what's on Home.</p>
      <ul className="card list flush" data-testid="widget-list">
        {widgets.map((w, i) => (
          <li key={w.id} className="widget-row" data-testid={`widget-${w.id}`}>
            <label className="grow switch-inline">
              <input type="checkbox" role="switch" className="switch" checked={w.visible} aria-label={`Show ${HOME_WIDGET_LABEL[w.id]}`}
                onChange={(e) => setW(widgets.map((x) => (x.id === w.id ? { ...x, visible: e.target.checked } : x)))} data-testid={`widget-toggle-${w.id}`} />
              <span>{HOME_WIDGET_LABEL[w.id]}</span>
            </label>
            <button type="button" className="icon-btn" aria-label={`Move ${HOME_WIDGET_LABEL[w.id]} up`} disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={20} /></button>
            <button type="button" className="icon-btn" aria-label={`Move ${HOME_WIDGET_LABEL[w.id]} down`} disabled={i === widgets.length - 1} onClick={() => move(i, 1)}><ChevronDown size={20} /></button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn secondary wide" onClick={() => props.go('/more/data')}><Download size={20} aria-hidden="true" /> Back up &amp; export</button>

      {sizes && (
        <Sheet title="Default set size" onClose={() => setSizes(false)} testId="sizes-sheet">
          <p className="meta">Used for quick shot sets. Each drill keeps its own set size (edit it in the workout builder).</p>
          {SHOT_CATEGORIES.map((c) => (
            <div key={c} className="field"><span className="label">{CATEGORY_LABEL[c]}</span>
              <SetSizePicker value={s.setSizeByCategory[c]} onChange={(n) => void run({ setSizeByCategory: { ...s.setSizeByCategory, [c]: n } })} testId={`size-${c}`} />
            </div>
          ))}
        </Sheet>
      )}
    </section>
  );
}
