import { useEffect, useState } from 'react';

const PREFIX = 'bhq-draft:';

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadDraft<T>(key: string): T | null {
  const s = safeStorage();
  if (!s) return null;
  try {
    const raw = s.getItem(PREFIX + key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function saveDraft<T>(key: string, value: T): void {
  const s = safeStorage();
  if (!s) return;
  try {
    s.setItem(PREFIX + key, JSON.stringify(value));
    window.dispatchEvent(new CustomEvent('bhq-draft-change', { detail: { key } }));
  } catch {
    // Ignore quota errors on draft cache
  }
}

export function clearDraft(key: string): void {
  const s = safeStorage();
  if (!s) return;
  try {
    s.removeItem(PREFIX + key);
    window.dispatchEvent(new CustomEvent('bhq-draft-change', { detail: { key } }));
  } catch {
    // ignore
  }
}

export function hasDraft(key: string): boolean {
  const s = safeStorage();
  if (!s) return false;
  try {
    return s.getItem(PREFIX + key) !== null;
  } catch {
    return false;
  }
}

export function useHasDraft(key: string): boolean {
  const [present, setPresent] = useState(() => hasDraft(key));
  useEffect(() => {
    setPresent(hasDraft(key));
    const onChange = () => setPresent(hasDraft(key));
    window.addEventListener('bhq-draft-change', onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener('bhq-draft-change', onChange);
      window.removeEventListener('storage', onChange);
    };
  }, [key]);
  return present;
}

export interface GlobalToastPayload {
  id: number;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}

let toastSeq = 0;
let currentToast: GlobalToastPayload | null = null;
const toastListeners = new Set<(t: GlobalToastPayload | null) => void>();

export function emitGlobalToast(text: string, actionLabel?: string, onAction?: () => void): void {
  currentToast = { id: ++toastSeq, text, actionLabel, onAction };
  for (const l of [...toastListeners]) l(currentToast);
}

export function clearGlobalToast(): void {
  currentToast = null;
  for (const l of [...toastListeners]) l(null);
}

export function useGlobalToast(): GlobalToastPayload | null {
  const [t, setT] = useState<GlobalToastPayload | null>(() => currentToast);
  useEffect(() => {
    toastListeners.add(setT);
    return () => { toastListeners.delete(setT); };
  }, []);
  return t;
}
