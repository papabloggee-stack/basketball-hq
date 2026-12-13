import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource-variable/inter/wght.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/compact.css';
import { openAppDb } from './db/db';
import { friendlyMessage } from './db/errors';
import { requestPersistentStorage } from './db/persist';
import { seedDefaults } from './db/repo/vocab';
import { App } from './ui/App';

const root = createRoot(document.getElementById('root')!);

/** If opening the database is blocked (another copy of the app, e.g. a Chrome tab, still holds an older version), say so instead of a blank screen. */
const BOOT_STALL_MS = 8000;
let booted = false;
const stallTimer = setTimeout(() => {
  if (booted) return;
  root.render(
    <div className="screen" role="alert" data-testid="boot-stalled">
      <h1>Still opening…</h1>
      <p>Another copy of Basketball HQ (a Chrome tab or the installed app) may be open and holding up the update. Close it, then tap Reload. Nothing was changed and your data is safe.</p>
      <button type="button" className="primary" onClick={() => location.reload()}>Reload</button>
    </div>,
  );
}, BOOT_STALL_MS);

async function boot() {
  try {
    const db = await openAppDb();
    db.on('versionchange', () => {
      // Another tab opened a newer schema: Dexie closes this connection. Tell the user.
      window.dispatchEvent(new Event('bhq-db-versionchange'));
    });
    await seedDefaults(db);
    booted = true;
    clearTimeout(stallTimer);
    void requestPersistentStorage();
    root.render(
      <StrictMode>
        <App db={db} />
      </StrictMode>,
    );
  } catch (e) {
    booted = true;
    clearTimeout(stallTimer);
    root.render(
      <div className="screen" role="alert" data-testid="storage-error">
        <h1>Storage problem</h1>
        <p>{friendlyMessage(e)}</p>
        <p>The app will not pretend to work without saving. Nothing was changed.</p>
        <button type="button" className="primary" onClick={() => location.reload()}>Try again</button>
      </div>,
    );
  }
}
void boot();
