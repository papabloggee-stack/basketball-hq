import { useSaveState } from './context';

export function SaveStatus() {
  const s = useSaveState();
  const time = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  let text = 'All changes saved';
  let cls = 'idle';
  if (s.status === 'saving') { text = 'Saving…'; cls = 'saving'; }
  if (s.status === 'saved') { text = `Saved ✓ ${time(s.at)}`; cls = 'saved'; }
  if (s.status === 'error') { text = 'Not saved'; cls = 'error'; }
  return (
    <div className={`save-status ${cls}`} data-testid="save-status" data-status={s.status} role="status" aria-live="polite" title={s.status === 'error' ? s.message : undefined}>
      {text}
    </div>
  );
}

export function SaveErrorBanner() {
  const s = useSaveState();
  if (s.status !== 'error') return null;
  return (
    <div className="banner danger" role="alert" data-testid="save-error">
      {s.message}
    </div>
  );
}
