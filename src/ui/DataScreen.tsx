import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { applyRestore, exportBackup, validateBackupText, type RestoreResult, type ValidationResult } from '../backup/backup';
import { shotsToCsv } from '../backup/csv';
import { listSafetySnapshots, type SafetySnapshot } from '../db/db';
import { friendlyMessage } from '../db/errors';
import { persistedNow, requestPersistentStorage, storageEstimate, type PersistStatus } from '../db/persist';
import { getSettings } from '../db/repo/settings';
import { DEFAULT_SETTINGS } from '../domain/types';
import { todayLocal } from '../domain/dates';
import { downloadText, useDb } from './context';
import { VocabEditor } from './VocabEditor';

export function DataScreen(props: { checkForUpdate: () => void }) {
  const db = useDb();
  const settings = useLiveQuery(() => getSettings(db), [], DEFAULT_SETTINGS);
  const [persist, setPersist] = useState<PersistStatus | '…'>('…');
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [snaps, setSnaps] = useState<SafetySnapshot[]>([]);

  const refresh = async () => {
    setPersist(await persistedNow());
    setEst(await storageEstimate());
    setSnaps(await listSafetySnapshots());
  };
  useEffect(() => { void refresh(); }, []);

  async function doExport() {
    setBusy('export'); setMsg(null);
    try {
      const { text, filename, file } = await exportBackup(db);
      downloadText(filename, text, 'application/json');
      setMsg(`Backup created: ${filename} (${Object.values(file.counts).reduce((a, b) => a + b, 0)} records). Keep it somewhere safe off this phone.`);
    } catch (e) { setMsg(friendlyMessage(e)); } finally { setBusy(null); }
  }
  async function doCsv() {
    const csv = shotsToCsv(await db.shotEntries.toArray(), await db.shotLocations.toArray(), await db.shotTypes.toArray());
    downloadText(`basketball-hq-shooting_${todayLocal()}.csv`, csv, 'text/csv');
  }
  async function onFile(f: File | undefined) {
    setValidation(null); setResult(null); setConfirmText('');
    if (!f) return;
    setBusy('validate');
    try { setValidation(await validateBackupText(await f.text(), db)); } finally { setBusy(null); }
  }
  async function doRestore() {
    if (!validation?.ok || confirmText !== 'RESTORE') return;
    setBusy('restore');
    try {
      const r = await applyRestore(db, validation.backup);
      setResult(r); setValidation(null); setConfirmText('');
      await refresh();
    } catch (e) {
      setResult({ ok: false, message: `Restore failed, your data was NOT changed: ${friendlyMessage(e)}`, safety: null as never, restoredCounts: {} });
    } finally { setBusy(null); }
  }

  const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
  const daysSince = settings.lastBackupAt ? Math.floor((Date.now() - Date.parse(settings.lastBackupAt)) / 86400000) : null;

  return (
    <section className="screen" aria-labelledby="data-h">
      <h1 id="data-h">Data &amp; backup</h1>
      <div className="card">
        <h2>Where your data lives</h2>
        <p>Everything is stored <b>only on this device</b>, inside this browser (IndexedDB) for this web address. Nothing is uploaded. Clearing this site’s data or uninstalling the browser deletes it, so keep backups.</p>
        <p data-testid="persist-status">Protected from automatic cleanup: <b>{persist === 'granted' ? 'Yes' : persist === 'denied' ? 'Not yet (browser decides)' : persist === 'unsupported' ? 'Not supported' : '…'}</b>
          {persist === 'denied' && <button type="button" className="ghost" onClick={async () => { setPersist(await requestPersistentStorage()); }}>Ask again</button>}
        </p>
        {est && <p className="muted">Using {mb(est.usage)} of about {mb(est.quota)} available.</p>}
      </div>

      <div className="card">
        <h2>Backup</h2>
        <p data-testid="last-backup">Last backup: <b>{settings.lastBackupAt ? `${new Date(settings.lastBackupAt).toLocaleString()} (${daysSince} days ago)` : 'never'}</b></p>
        <button type="button" className="primary" onClick={doExport} disabled={!!busy} data-testid="export-json">Back up now (JSON)</button>
        <button type="button" className="secondary" onClick={doCsv} data-testid="export-csv">Export shooting stats (CSV)</button>
        {msg && <p className="ok" data-testid="export-msg">{msg}</p>}
      </div>

      <div className="card">
        <h2>Restore from a backup</h2>
        <p className="muted">Restoring REPLACES all data on this device with the backup. A safety copy of your current data is made automatically first.</p>
        <input type="file" accept="application/json,.json" onChange={(e) => onFile(e.target.files?.[0])} data-testid="restore-file" />
        {busy === 'validate' && <p>Checking file…</p>}
        {validation && !validation.ok && (
          <div className="banner danger" role="alert" data-testid="restore-errors">
            <b>This backup can’t be restored. Nothing was changed.</b>
            <ul>{validation.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </div>
        )}
        {validation?.ok && (
          <div className="preview" data-testid="restore-preview">
            <p><b>Backup from {new Date(validation.preview.exportedAt).toLocaleString()}</b> (schema v{validation.preview.schemaVersion}, app {validation.preview.appVersion})</p>
            <table className="tbl">
              <thead><tr><th>Data</th><th>In backup</th><th>On this device now</th></tr></thead>
              <tbody>
                {Object.keys({ ...validation.preview.counts, ...validation.preview.currentCounts }).filter((k) => (validation.preview.counts[k] ?? 0) + (validation.preview.currentCounts[k] ?? 0) > 0).map((k) => (
                  <tr key={k}><td>{k}</td><td className="num">{validation.preview.counts[k] ?? 0}</td><td className="num">{validation.preview.currentCounts[k] ?? 0}</td></tr>
                ))}
              </tbody>
            </table>
            {validation.preview.shotDateRange && <p>Shots from {validation.preview.shotDateRange[0]} to {validation.preview.shotDateRange[1]}.</p>}
            {validation.preview.backupLooksOlder && <p className="warn">⚠ This backup looks OLDER than the data on this device. Newer changes would be replaced.</p>}
            {validation.warnings.map((w, i) => <p key={i} className="warn">{w}</p>)}
            <label className="field">
              <span>Type RESTORE to confirm</span>
              <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoCapitalize="characters" data-testid="restore-confirm" />
            </label>
            <button type="button" className="danger" disabled={confirmText !== 'RESTORE' || !!busy} onClick={doRestore} data-testid="restore-apply">Replace my data with this backup</button>
          </div>
        )}
        {result && (
          <div className={`banner ${result.ok ? 'success' : 'danger'}`} role="status" data-testid="restore-result">
            {result.message}
            {result.safety && (
              <button type="button" className="ghost" onClick={() => downloadText(`basketball-hq-safety-copy_${result.safety.createdAt.slice(0, 19).replace(/:/g, '')}.json`, JSON.stringify(result.safety.backup, null, 1), 'application/json')}>
                Download the safety copy
              </button>
            )}
            <span className="muted"> Total now: {total(result.restoredCounts)} records.</span>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Safety copies</h2>
        <p className="muted">Made automatically before every restore and every database upgrade (last 5 kept, on this device).</p>
        <p data-testid="safety-count">{snaps.length} safety cop{snaps.length === 1 ? 'y' : 'ies'}</p>
        <ul className="plain">
          {snaps.map((s) => (
            <li key={s.id}>
              {new Date(s.createdAt).toLocaleString()} · {s.reason} · {total(s.backup.counts)} records
              <button type="button" className="ghost" onClick={() => downloadText(`basketball-hq-safety-copy_${s.createdAt.slice(0, 19).replace(/:/g, '')}.json`, JSON.stringify(s.backup, null, 1), 'application/json')}>Download</button>
            </li>
          ))}
        </ul>
      </div>

      <VocabEditor />

      <div className="card">
        <h2>App version</h2>
        <p className="muted" data-testid="build-info">Build {__BHQ_BUILD__} · database schema v{db.verno}</p>
        <button type="button" className="secondary" onClick={props.checkForUpdate} data-testid="check-update">Check for app update</button>
        <p className="muted">Updates replace only the app’s code. Your data stays in the database and is never cleared by an update.</p>
      </div>
    </section>
  );
}
