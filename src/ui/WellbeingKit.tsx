import { useEffect, useState } from 'react';
import { Check, Copy, Share2 } from './icons';
import { Sheet } from './kit';

export function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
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

/** Plain-text share sheet (same Web Share / Copy mechanism as "Share with APEX"). Nothing leaves the phone until a tap. */
export function TextShareSheet(props: { title: string; text: string; coach: string; onClose: () => void; testId?: string }) {
  const [status, setStatus] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  useEffect(() => { if (!status) return; const t = window.setTimeout(() => setStatus(null), 4000); return () => window.clearTimeout(t); }, [status]);

  const onCopy = async () => {
    setManual(false);
    if (await copyText(props.text)) setStatus(`Copied. Paste it into ${props.coach}'s chat.`);
    else { setManual(true); setStatus('Couldn’t copy automatically. Select the text below and copy it.'); }
  };
  const onShare = async () => {
    setManual(false);
    if (!canNativeShare()) { await onCopy(); return; }
    try {
      await navigator.share({ title: props.title, text: props.text });
      setStatus('Shared.');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') await onCopy();
    }
  };

  return (
    <Sheet title={props.title} onClose={props.onClose} testId={props.testId ?? 'text-share-sheet'}>
      <p className="meta share-privacy">Nothing is sent automatically. You choose where it goes.</p>
      <h3 className="share-h">Preview</h3>
      {manual ? (
        <textarea className="share-preview" readOnly value={props.text} aria-label="Summary preview" data-testid="wellbeing-share-preview" rows={12} onFocus={(e) => e.currentTarget.select()} />
      ) : (
        <pre className="share-preview" tabIndex={0} aria-label="Summary preview" data-testid="wellbeing-share-preview">{props.text}</pre>
      )}
      <div className="share-actions">
        {canNativeShare() && (
          <button type="button" className="btn primary" onClick={() => void onShare()} data-testid="wellbeing-share-send"><Share2 size={20} aria-hidden="true" /> Share…</button>
        )}
        <button type="button" className={`btn ${canNativeShare() ? 'secondary' : 'primary'}`} onClick={() => void onCopy()} data-testid="wellbeing-share-copy"><Copy size={20} aria-hidden="true" /> Copy</button>
      </div>
      {!canNativeShare() && <p className="meta">Sharing isn’t available in this browser, so use Copy.</p>}
      {status && <p className="share-status" role="status" data-testid="wellbeing-share-status"><Check size={18} aria-hidden="true" /> {status}</p>}
    </Sheet>
  );
}

export function RatingPicker(props: { label: string; value: number; onChange: (n: number) => void; testId: string; low?: string; high?: string }) {
  return (
    <div className="field">
      <span className="label">{props.label}</span>
      <div className="chips rating-row" role="radiogroup" aria-label={props.label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={props.value === n} className={`chip ${props.value === n ? 'on' : ''}`} onClick={() => props.onChange(n)} data-testid={`${props.testId}-${n}`}>{n}</button>
        ))}
      </div>
      {(props.low || props.high) && <small className="meta">1 = {props.low} · 5 = {props.high}</small>}
    </div>
  );
}

export function DayNav(props: { date: string; onChange: (d: string) => void; label: string; testId: string }) {
  return (
    <div className="field">
      <span className="label">{props.label}</span>
      <input type="date" className="num" value={props.date} onChange={(e) => e.target.value && props.onChange(e.target.value)} aria-label={props.label} data-testid={props.testId} />
    </div>
  );
}
