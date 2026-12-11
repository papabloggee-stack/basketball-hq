export type StorageErrorKind = 'unavailable' | 'quota' | 'blocked' | 'version-newer' | 'closed' | 'validation' | 'stalled' | 'unknown';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** A write did not finish in time. It may still complete later; we stop waiting so nothing hangs on "Saving…". */
export class WriteStalledError extends Error {
  constructor() {
    super('The phone is taking too long to save. Wait a moment and check your numbers; nothing is lost from the screen.');
    this.name = 'WriteStalledError';
  }
}

export class NewerDatabaseError extends Error {
  constructor(public stored: number, public supported: number) {
    super(`Your data was saved by a newer version of the app (schema v${stored}; this app supports v${supported}). Update the app — nothing was changed.`);
    this.name = 'NewerDatabaseError';
  }
}

function names(e: unknown): string[] {
  const out: string[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const o = cur as { name?: string; inner?: unknown };
    if (o.name) out.push(o.name);
    cur = o.inner;
  }
  return out;
}

export function classifyError(e: unknown): StorageErrorKind {
  const n = names(e);
  if (n.includes('ValidationError')) return 'validation';
  if (n.includes('WriteStalledError')) return 'stalled';
  if (n.includes('NewerDatabaseError') || n.includes('VersionError')) return 'version-newer';
  if (n.includes('QuotaExceededError')) return 'quota';
  if (n.includes('MissingAPIError')) return 'unavailable';
  if (n.includes('BlockedError') || n.includes('VersionChangeError')) return 'blocked';
  if (n.includes('DatabaseClosedError')) return 'closed';
  return 'unknown';
}

export function friendlyMessage(e: unknown): string {
  switch (classifyError(e)) {
    case 'validation':
      return (e as Error).message;
    case 'stalled':
      return (e as Error).message;
    case 'quota':
      return 'Your phone is out of storage space. The last change was NOT saved. Free up space and export a backup.';
    case 'blocked':
      return 'Another Basketball HQ tab or window is using an older version. Close it, then reload.';
    case 'version-newer':
      return (e as Error).message || 'Data was saved by a newer app version. Update the app.';
    case 'closed':
      return 'The database connection closed (maybe an update in another tab). Reload the app.';
    case 'unavailable':
      return 'This browser is not allowing the app to store data (private mode?). Nothing can be saved here.';
    default:
      return `Not saved: ${(e as Error)?.message ?? String(e)}`;
  }
}
