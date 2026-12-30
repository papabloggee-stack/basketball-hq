import { useEffect, useRef, useState, type ReactNode } from 'react';
import { validateSetSize } from '../domain/court';
import { parseTime24 } from '../domain/workouts';
import { X } from './icons';

/** Bottom sheet (Android Back closes it via a pushed history entry). */
export function Sheet(props: { title: string; onClose: () => void; children: ReactNode; testId?: string }) {
  const closed = useRef(false);
  useEffect(() => {
    history.pushState({ bhqSheet: true }, '');
    const onPop = () => { closed.current = true; props.onClose(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!closed.current && history.state?.bhqSheet) {
        // The popstate caused by this self-close must not close a sheet that opens in its place: swallow it once.
        window.addEventListener('popstate', (e) => e.stopImmediatePropagation(), { capture: true, once: true });
        history.back();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={props.title} data-testid={props.testId}>
        <div className="grab" aria-hidden="true" />
        <button type="button" className="icon-btn sheet-x" aria-label="Close" onClick={props.onClose} data-testid="sheet-close"><X size={24} aria-hidden="true" /></button>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>
  );
}

/** Centered confirm dialog — only for bulk/irreversible actions. Default focus on Cancel. */
export function Confirm(props: { title: string; body: string; action: string; onCancel: () => void; onConfirm: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div className="scrim center">
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={props.title} data-testid="confirm-dialog">
        <h2>{props.title}</h2>
        <p>{props.body}</p>
        <div className="dialog-actions">
          <button ref={cancel} type="button" className="secondary" onClick={props.onCancel} data-testid="confirm-cancel">Cancel</button>
          <button type="button" className="danger" onClick={props.onConfirm} data-testid="confirm-ok">{props.action}</button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState(props: { title: string; body: string; children?: ReactNode; testId?: string }) {
  return (
    <div className="empty-card" data-testid={props.testId}>
      <h3>{props.title}</h3>
      <p>{props.body}</p>
      {props.children}
    </div>
  );
}

/** Auto-hides after 6 s (PIXEL: "Undo for 6 s"). */
export function Toast(props: { text: string; actionLabel?: string; onAction?: () => void; onDone?: () => void; testId?: string }) {
  const [gone, setGone] = useState(false);
  useEffect(() => { setGone(false); const t = window.setTimeout(() => { setGone(true); props.onDone?.(); }, 5500); return () => window.clearTimeout(t); }, [props.text]);
  if (gone) return null;
  return (
    <div className="toast" role="status" data-testid={props.testId}>
      <span>{props.text}</span>
      {props.actionLabel && <button type="button" className="ghost" onClick={props.onAction}>{props.actionLabel}</button>}
    </div>
  );
}

/** Set-size stepper: presets 5/10/15/20 + custom whole number (validated 1–200). */
export function SetSizePicker(props: { value: number; onChange: (n: number) => void; testId?: string }) {
  const [text, setText] = useState(String(props.value));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(String(props.value)), [props.value]);
  const set = (n: number) => { setErr(null); setText(String(n)); props.onChange(n); };
  const tid = (s: string) => (props.testId ? `${props.testId}-${s}` : undefined);
  return (
    <div className="setsize" data-testid={props.testId}>
      <div className="stepper">
        <button type="button" aria-label="Fewer shots" onClick={() => props.value > 1 && set(props.value - 1)} disabled={props.value <= 1}>−</button>
        <input aria-label="Shots per set" inputMode="numeric" className="num" value={text} aria-invalid={!!err}
          onChange={(e) => {
            setText(e.target.value);
            const v = validateSetSize(e.target.value);
            if (v.ok) { setErr(null); props.onChange(v.value); } else setErr(v.error);
          }}
          onBlur={() => { if (err) { setErr(null); setText(String(props.value)); } }}
          data-testid={tid('input')} />
        <button type="button" aria-label="More shots" onClick={() => props.value < 200 && set(props.value + 1)} disabled={props.value >= 200}>+</button>
      </div>
      <div className="chips">
        {[5, 10, 15, 20].map((n) => (
          <button key={n} type="button" className={`chip ${props.value === n ? 'on' : ''}`} onClick={() => set(n)} data-testid={tid(String(n))}>{n}</button>
        ))}
      </div>
      {err && <p className="error" role="alert" data-testid={tid('error')}>{err}</p>}
    </div>
  );
}

/** 24-hour time text input (HH:MM, 00:00–23:59). Avoids Android's 12-hour <input type="time"> rejecting "18:30". */
export function TimeInput24(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  testId?: string;
  className?: string;
}) {
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={5}
      className={props.className ? `num ${props.className}` : 'num'}
      placeholder={props.placeholder ?? '18:30'}
      aria-label={props.ariaLabel}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value.replace(/[^0-9:]/g, '').slice(0, 5))}
      onBlur={() => {
        const parsed = parseTime24(props.value);
        if (parsed.ok && parsed.formatted !== props.value) props.onChange(parsed.formatted);
      }}
      data-testid={props.testId}
    />
  );
}
