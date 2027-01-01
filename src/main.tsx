import '@fontsource-variable/inter';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/compact.css';
import './styles/v3.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { openAppDb } from './db/db';
import { NewerDatabaseError } from './db/errors';
import { seedDefaults } from './db/repo/vocab';
import { seedTrainingPlan } from './db/planSeed';
import { requestPersistentStorage } from './db/persist';
import { App } from './ui/App';

async function boot() {
  const root = createRoot(document.getElementById('root')!);
  try {
    const db = await openAppDb();
    await seedDefaults(db);
    // Preloaded APEX plan (Jan 2–10, 2027): once, insert-only. A failure here must never block the app.
    try { await seedTrainingPlan(db); } catch (e) { console.error('Plan seed failed', e); }
    void requestPersistentStorage();
    root.render(
      <StrictMode>
        <App db={db} />
      </StrictMode>,
    );
  } catch (e) {
    if (e instanceof NewerDatabaseError) {
      root.render(
        <div className="screen" style={{ padding: 24 }}>
          <h1>Update needed</h1>
          <p>{e.message}</p>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>,
      );
      return;
    }
    throw e;
  }
}

void boot();
