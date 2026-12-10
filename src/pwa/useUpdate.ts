import { useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Service-worker updates use the PROMPT strategy: a new version waits until the
 * user taps "Update". The service worker only caches app files; it never touches
 * IndexedDB, so updating cannot delete data.
 */
export function useAppUpdate() {
  const reg = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, r) {
      reg.current = r;
    },
  });
  return {
    needRefresh,
    dismiss: () => setNeedRefresh(false),
    applyUpdate: () => updateServiceWorker(true),
    checkForUpdate: () => void reg.current?.update(),
  };
}
