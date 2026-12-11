import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { shotsToCsv } from '../backup/csv';
import { todayLocal } from '../domain/dates';
import { DEFAULT_SETTINGS } from '../domain/types';
import { getSettings } from '../db/repo/settings';
import { loadSummaryData } from '../share/load';
import { buildApexSummary, presetRange, summaryCsvFilename, summaryShots, validateRange, type SharePreset, type SummaryData } from '../share/summary';
import { downloadText, useDb } from './context';
import { Check, Copy, Share2 } from './icons';
import { Sheet } from './kit';

const PRESETS: { id: SharePreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'custom', label: 'Custom' },
];

const canNativeShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

/** Bottom sheet: pick a period, preview the coach summary, Share or Copy it. Nothing leaves the phone until a tap. */
export function ShareSheet(props: { onClose: () => void; workoutId?: string; initialPreset?: SharePreset }) {
  const db = useDb();
  const today = todayLocal();
  const [preset, setPreset] = useState<SharePreset>(props.initialPreset ?? '7d');
  const [cFrom, setCFrom] = useState(presetRange('7d', today).from);
  const [cTo, setCTo] = useState(today);
  const [attachCsv, setAttachCsv] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const settings = useLiveQuery(() => getSettings(db), [], DEFAULT_SETTINGS);
  const data = useLiveQuery(() => loadSummaryData(db), [], undefined as SummaryData | undefined);

  const custom = validateRange(cFrom, cTo);
  const range = preset === 'custom' ? (custom.ok ? custom.range : null) : presetRange(preset, today);
  const workout = props.workoutId ? data?.workouts.find((w) => w.id === props.workoutId) : undefined;

  const text = useMemo(() => {
    if (!data || !range) return '';
    return buildApexSummary(data, range, { smallSampleThreshold: settings.smallSampleThreshold, trendMinAttempts: settings.trendMinAttempts, workoutId: props.workoutId });
  }, [data, range?.from, range?.to, settings.smallSampleThreshold, settings.trendMinAttempts, props.workoutId]); // eslint-disable-line react-hooks/exhaustive-deps

  const csvRange = props.workoutId && workout ? { from: workout.date, to: workout.date } : range;
  const csv = useMemo(() => (data && csvRange ? shotsToCsv(summaryShots(data, csvRange, props.workoutId), data.locations, data.shotTypes) : ''), [data, csvRange?.from, csvRange?.to, props.workoutId]); // eslint-disable-line react-hooks/exhaustive-deps
  const csvName = csvRange ? summaryCsvFilename(csvRange) : 'basketball-hq-apex.csv';
  const csvFile = useMemo(() => (csv ? new File([csv], csvName, { type: 'text/csv' }) : null), [csv, csvName]);
  const filesOk = !!csvFile && typeof navigator.canShare === 'function' && (() => { try { return navigator.canShare!({ files: [csvFile] }); } catch { return false; } })();
  const ready = !!data && !!text;

  useEffect(() => { if (!status) return; const t = window.setTimeout(() => setStatus(null), 4000); return () => window.clearTimeout(t); }, [status]);

  const onCopy = async () => {
    setManual(false);
    const ok = await copyText(text);
    if (ok) setStatus('Copied. Paste it into APEX’s chat.');
    else { setManual(true); setStatus('Couldn’t copy automatically. Select the text below and copy it.'); }
  };

  const onShare = async () => {
    setManual(false);
    if (!canNativeShare()) { await onCopy(); return; }
    try {
      if (attachCsv && filesOk && csvFile) await navigator.share({ title: 'Basketball HQ summary for APEX', text, files: [csvFile] });
      else await navigator.share({ title: 'Basketball HQ summary for APEX', text });
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return; // user closed the share sheet
      const ok = await copyText(text);
      setStatus(ok ? 'Sharing didn’t work, so the summary was copied instead.' : 'Sharing didn’t work. Select the text below and copy it.');
      if (!ok) setManual(true);
    }
  };

  return (
    <Sheet title={props.workoutId ? 'Share workout with APEX' : 'Share with APEX'} onClose={props.onClose} testId="share-sheet">
      <p className="meta share-privacy" data-testid="share-privacy">Only shared when you tap Share or Copy.</p>
      {!props.workoutId && (
        <>
          <div className="seg share-presets" role="radiogroup" aria-label="Period">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={preset === p.id} className={preset === p.id ? 'on' : ''} onClick={() => { setPreset(p.id); setStatus(null); }} data-testid={`share-${p.id}`}>
                {p.label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="share-dates">
              <label className="field"><span>From</span><input type="date" value={cFrom} onChange={(e) => setCFrom(e.target.value)} data-testid="share-from" /></label>
              <label className="field"><span>To</span><input type="date" value={cTo} onChange={(e) => setCTo(e.target.value)} data-testid="share-to" /></label>
            </div>
          )}
          {preset === 'custom' && !custom.ok && <p className="error" role="alert" data-testid="share-range-error">{custom.error}</p>}
        </>
      )}
      <h3 className="share-h">Preview</h3>
      {manual || !ready ? (
        <textarea className="share-preview" readOnly value={ready ? text : 'Loading…'} aria-label="Summary preview" data-testid="share-preview" rows={12} onFocus={(e) => e.currentTarget.select()} />
      ) : (
        <pre className="share-preview" tabIndex={0} aria-label="Summary preview" data-testid="share-preview">{text}</pre>
      )}
      <label className="share-csv">
        <input type="checkbox" checked={attachCsv} onChange={(e) => setAttachCsv(e.target.checked)} data-testid="share-attach-csv" />
        <span className="grow"><b>Attach CSV</b><small className="meta">Shot-by-shot rows for this {props.workoutId ? 'workout' : 'period'}{canNativeShare() && !filesOk ? ' · this browser can’t attach files when sharing, so use Save CSV' : ''}</small></span>
      </label>
      {attachCsv && (
        <button type="button" className="btn secondary wide" disabled={!csv} onClick={() => { downloadText(csvName, csv, 'text/csv'); setStatus('CSV saved to your downloads.'); }} data-testid="share-save-csv">Save CSV file</button>
      )}
      <div className="share-actions">
        {canNativeShare() && (
          <button type="button" className="btn primary" disabled={!ready} onClick={() => void onShare()} data-testid="share-send"><Share2 size={20} aria-hidden="true" /> Share…</button>
        )}
        <button type="button" className={`btn ${canNativeShare() ? 'secondary' : 'primary'}`} disabled={!ready} onClick={() => void onCopy()} data-testid="share-copy"><Copy size={20} aria-hidden="true" /> Copy</button>
      </div>
      {!canNativeShare() && <p className="meta" data-testid="share-unsupported">Sharing isn’t available in this browser, so use Copy.</p>}
      {status && <p className="share-status" role="status" data-testid="share-status"><Check size={18} aria-hidden="true" /> {status}</p>}
    </Sheet>
  );
}
