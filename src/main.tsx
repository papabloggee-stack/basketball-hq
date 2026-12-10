import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource-variable/inter/wght.css';
import './styles/tokens.css';
import './styles/app.css';
import { openAppDb } from './db/db';
import { friendlyMessage } from './db/errors';
import { requestPersistentStorage } from './db/persist';
import { seedDefaults } from './db/repo/vocab';
import { App } from './ui/App';

const root = createRoot(document.getElementById('root')!);

async function boot() {
  try {
    const db = await openAppDb();
    db.on('versionchange', () => {
      // Another tab opened a newer schema: Dexie closes this connection. Tell the user.
      window.dispatchEvent(new Event('bhq-db-versionchange'));
    });
    await seedDefaults(db);
    void requestPersistentStorage();
    root.render(
      <StrictMode>
        <App db={db} />
      </StrictMode>,
    );
  } catch (e) {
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
