import { useSaveState } from './context';

/** Header save pill (DESIGN-SPEC §6.12). "Saved" only after the DB transaction commits. Tap → Data & backup. */
export function SaveStatus(props: { onClick?: () => void }) {
  const s = useSaveState();
  let text = 'Saved';
  let cls = 'idle';
  if (s.status === 'saving') { text = 'Saving…'; cls = 'saving'; }
  if (s.status === 'saved') { text = 'Saved'; cls = 'saved'; }
  if (s.status === 'error') { text = 'Not saved, tap to retry'; cls = 'error'; }
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false && s.status !== 'error';
  return (
    <button type="button" className={`save-pill ${cls}`} data-testid="save-status" data-status={s.status} role="status" aria-live="polite"
      title={s.status === 'saved' ? `Saved at ${s.at.toLocaleTimeString()}` : s.status === 'error' ? s.message : undefined} onClick={props.onClick}>
      <i className="dot" aria-hidden="true" />
      <span className="save-text">{offline ? 'Offline: saved on device' : text}</span>
    </button>
  );
}

export function SaveErrorBanner() {
  const s = useSaveState();
  if (s.status !== 'error') return null;
  return (
    <div className="banner danger" role="alert" data-testid="save-error">
      <span><b>Not saved.</b> {s.message} What you typed is still on screen.</span>
    </div>
  );
}
