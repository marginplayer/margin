import { useEffect, useRef, useState } from 'react';
import { asLibrary, EMPTY_LIBRARY, Library, mergeLibraries, sameLibrary } from './librarySync';

const BASE_KEY = 'margin_sync_base_v1';
const DEBOUNCE_MS = 3000;
const INTERVAL_MS = 5 * 60 * 1000;

export type SyncState = 'off' | 'syncing' | 'synced' | 'error';
export interface SyncStatus {
  state: SyncState;
  at?: number;
}

/* Small shared store so Settings can show the status without prop drilling */
let status: SyncStatus = { state: 'off' };
const statusListeners = new Set<() => void>();
function setStatus(next: SyncStatus) {
  status = next;
  statusListeners.forEach((l) => l());
}
export function useSyncStatus(): SyncStatus {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    statusListeners.add(l);
    return () => {
      statusListeners.delete(l);
    };
  }, []);
  return status;
}

interface SyncBase {
  accountId: string;
  library: Library;
}

function readBase(accountId: string): Library {
  try {
    const raw = JSON.parse(localStorage.getItem(BASE_KEY) || 'null') as SyncBase | null;
    if (raw && raw.accountId === accountId) return asLibrary(raw.library) ?? EMPTY_LIBRARY;
  } catch {
    // ignore
  }
  return EMPTY_LIBRARY;
}

function writeBase(accountId: string, library: Library) {
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify({ accountId, library } satisfies SyncBase));
  } catch {
    // ignore
  }
}

/** Forget the last synced state (after deleting the account). */
export function clearSyncBase() {
  try {
    localStorage.removeItem(BASE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Keeps the library in sync with the account while signed in: on sign-in, a few
 * seconds after each change, every 5 minutes and when the window gets focus.
 * Works offline: failures only mark the status, the next sync catches up.
 */
export function useLibrarySync(local: Library, apply: (lib: Library) => void, accountId: string | null) {
  const localRef = useRef(local);
  localRef.current = local;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const appliedRef = useRef<string>('');
  const running = useRef(false);
  const again = useRef(false);

  const syncRef = useRef<() => Promise<void>>(async () => {});
  syncRef.current = async () => {
    if (!accountId) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    setStatus({ state: 'syncing', at: status.at });
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const snapshot = localRef.current;
        const { library: raw, version } = await window.marginAPI.pullLibrary();
        const remote = asLibrary(raw) ?? EMPTY_LIBRARY;
        const merged = mergeLibraries(readBase(accountId), snapshot, remote);

        if (localRef.current !== snapshot) {
          // the user changed something while we were pulling: start over with it
          continue;
        }
        if (!sameLibrary(merged, snapshot)) {
          appliedRef.current = JSON.stringify(merged);
          applyRef.current(merged);
        }
        if (version > 0 && sameLibrary(merged, remote)) {
          writeBase(accountId, merged);
          setStatus({ state: 'synced', at: Date.now() });
          return;
        }
        const pushed = await window.marginAPI.pushLibrary(merged, version);
        if (pushed.ok) {
          writeBase(accountId, merged);
          setStatus({ state: 'synced', at: Date.now() });
          return;
        }
        // another computer wrote first: pull again and merge with it
      }
      setStatus({ state: 'error', at: status.at });
    } catch (err) {
      console.warn('[sync]', err);
      setStatus({ state: accountId ? 'error' : 'off', at: status.at });
    } finally {
      running.current = false;
      if (again.current) {
        again.current = false;
        void syncRef.current();
      }
    }
  };

  // Sign-in, interval and focus
  useEffect(() => {
    if (!accountId) {
      setStatus({ state: 'off' });
      return;
    }
    void syncRef.current();
    const id = window.setInterval(() => void syncRef.current(), INTERVAL_MS);
    const onFocus = () => void syncRef.current();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [accountId]);

  // A few seconds after each local change (not after applying a sync)
  // (`local` must be memoized by the caller so this runs only on real changes)
  useEffect(() => {
    if (!accountId || JSON.stringify(local) === appliedRef.current) return;
    const id = window.setTimeout(() => void syncRef.current(), DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [local, accountId]);
}
