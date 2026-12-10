/** Ask the browser not to evict our data under storage pressure. The browser may say no. */
export type PersistStatus = 'granted' | 'denied' | 'unsupported';

export async function requestPersistentStorage(): Promise<PersistStatus> {
  const s = globalThis.navigator?.storage;
  if (!s?.persist) return 'unsupported';
  if (await s.persisted?.()) return 'granted';
  return (await s.persist()) ? 'granted' : 'denied';
}

export async function persistedNow(): Promise<PersistStatus> {
  const s = globalThis.navigator?.storage;
  if (!s?.persisted) return 'unsupported';
  return (await s.persisted()) ? 'granted' : 'denied';
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  const s = globalThis.navigator?.storage;
  if (!s?.estimate) return null;
  const e = await s.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}
