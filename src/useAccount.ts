import { useCallback, useEffect, useState } from 'react';
import type { AccountState } from './types';

export type LoginPhase = 'idle' | 'waiting' | 'error';

let cached: AccountState = { signedIn: false };
let loginPhase: LoginPhase = 'idle';
const listeners = new Set<() => void>();
let subscribed = false;

function emit() {
  for (const l of listeners) l();
}

function ensureSubscribed() {
  if (subscribed || !window.marginAPI?.getAccount) return;
  subscribed = true;
  window.marginAPI.getAccount().then((s) => {
    cached = s;
    emit();
  });
  window.marginAPI.onAccountChanged((s) => {
    cached = s;
    emit();
  });
}

/** Optional Discord account, shared by every component that shows it. */
export function useAccount() {
  const [, force] = useState(0);

  useEffect(() => {
    ensureSubscribed();
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  const login = useCallback(async () => {
    loginPhase = 'waiting';
    emit();
    try {
      cached = await window.marginAPI.accountLogin();
      loginPhase = 'idle';
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      loginPhase = /cancelled/.test(msg) ? 'idle' : 'error';
    }
    emit();
  }, []);

  const cancel = useCallback(() => {
    window.marginAPI.accountCancelLogin();
    loginPhase = 'idle';
    emit();
  }, []);

  const logout = useCallback(() => {
    window.marginAPI.accountLogout();
    cached = { signedIn: false };
    emit();
  }, []);

  return { account: cached, loginPhase, login, cancel, logout };
}
