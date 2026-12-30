import { useSaveState } from './context';

/**
 * v3 SaveStatus (SPEC §5): Mystery green header dot is removed.
 * Data saves silently to IndexedDB. Only render a visible pill when saving or on error;
 * keep a screen-reader status element with data-testid="save-status" so status is always observable.
 */
export function SaveStatus(props: { onClick?: () => void }) {
  const s = useSaveState();
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false && s.status !== 'error';
  if (s.status === 'error') {
    return (
      <button type="button" className="save-pill error" data-testid="save-status" data-status={s.status} role="status" aria-live="polite" onClick={props.onClick}>
        <i className="dot" aria-hidden="true" />
        <span className="save-text">Save failed — tap to retry</span>
      </button>
    );
  }
  if (s.status === 'saving') {
    return (
      <button type="button" className="save-pill saving" data-testid="save-status" data-status={s.status} role="status" aria-live="polite" onClick={props.onClick}>
        <span className="save-text">Saving…</span>
      </button>
    );
  }
  return (
    <span className="sr-only" data-testid="save-status" data-status={s.status} role="status" aria-live="polite">
      {offline ? 'Offline: saved on device' : 'Saved on device'}
    </span>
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
