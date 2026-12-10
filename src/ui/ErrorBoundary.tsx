import { Component, type ReactNode } from 'react';
import { exportBackup } from '../backup/backup';
import type { BhqDb } from '../db/db';
import { downloadText } from './context';

/** If a screen crashes, the data is still safe in the database — offer a rescue export. */
export class ErrorBoundary extends Component<{ db: BhqDb; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="screen" role="alert">
        <h1>Something went wrong on this screen</h1>
        <p>Your saved data is still in the database. You can download a full backup now, then reload.</p>
        <button type="button" className="primary" onClick={async () => { const { text, filename } = await exportBackup(this.props.db); downloadText(filename, text, 'application/json'); }}>
          Rescue export (JSON backup)
        </button>
        <button type="button" className="secondary" onClick={() => location.reload()}>Reload</button>
        <pre className="muted">{String(this.state.error.message)}</pre>
      </div>
    );
  }
}
