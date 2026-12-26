/**
 * "Sign in with Discord" in the phone apps. Same Margin API and same session
 * token as the desktop app (electron/account.ts), with two differences:
 *
 * - Login: the API normally hands the session back to a one-shot server on
 *   127.0.0.1. On a phone the native side opens the Discord page in an in-app
 *   browser sheet and catches that redirect before it is loaded, then gives us
 *   the URL (`account.login`). We check the nonce here.
 * - The token is kept by the native side (Keychain on iPhone, the app's private
 *   storage on Android) through `account.token.get` / `account.token.set`.
 *
 * API requests go through the native `http` call like the rest of the bridge.
 */
import type { AccountProfile, AccountState, NowPlayingPayload } from '../types';
import type { HttpFetch } from '../core/http';

export const ACCOUNT_API = 'https://api.marginplayer.com';

interface TokenPayload {
  sub: string;
  username: string;
  name: string;
  avatar: string | null;
  exp: number;
}

type Native = <T = unknown>(method: string, args?: unknown) => Promise<T>;

function base64UrlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function decodeToken(token: string): TokenPayload | null {
  try {
    return JSON.parse(base64UrlDecode(token.split('.')[0])) as TokenPayload;
  } catch {
    return null;
  }
}

function avatarUrl(id: string, avatar: string | null): string {
  if (avatar) {
    const ext = avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${id}/${avatar}.${ext}?size=128`;
  }
  let index = 0;
  try {
    index = Number((BigInt(id) >> 22n) % 6n);
  } catch {
    // keep the first default avatar
  }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function profileFrom(p: { sub?: string; id?: string; username: string; name: string; avatar: string | null }): AccountProfile {
  const id = (p.sub ?? p.id) as string;
  return { id, username: p.username, name: p.name, avatarUrl: avatarUrl(id, p.avatar) };
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createPhoneAccount(native: Native, http: HttpFetch) {
  let token: string | null = null;
  let profile: AccountProfile | null = null;
  let loggingIn = false;
  const listeners = new Set<(state: AccountState) => void>();

  const state = (): AccountState => (token && profile ? { signedIn: true, profile } : { signedIn: false });
  const changed = () => {
    const s = state();
    listeners.forEach((cb) => cb(s));
  };

  const save = async (next: string | null, nextProfile: AccountProfile | null) => {
    token = next;
    profile = nextProfile;
    await native('account.token.set', { token: next }).catch(() => {});
    changed();
  };

  // the stored session, if it hasn't expired
  const ready = native<string | null>('account.token.get')
    .then((stored) => {
      const payload = stored ? decodeToken(stored) : null;
      if (stored && payload && payload.exp > Date.now() / 1000) {
        token = stored;
        profile = profileFrom(payload);
        changed();
        setTimeout(refresh, 4000);
      }
    })
    .catch(() => {});

  async function api(method: string, route: string, body?: unknown) {
    if (!token) throw new Error('signed_out');
    const res = await http(`${ACCOUNT_API}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      await save(null, null);
      throw new Error('signed_out');
    }
    return res;
  }

  /** Re-reads the profile (name or avatar may have changed). */
  async function refresh() {
    try {
      const res = await api('GET', '/me');
      if (!res.ok) return;
      const data = (await res.json()) as { profile: { id: string; username: string; name: string; avatar: string | null } };
      profile = profileFrom(data.profile);
      changed();
    } catch {
      // offline or signed out: nothing to do
    }
  }

  async function login(): Promise<AccountState> {
    if (loggingIn) native('account.cancel').catch(() => {});
    loggingIn = true;
    const nonce = randomNonce();
    const port = 49152 + Math.floor(Math.random() * 16000);
    const url = `${ACCOUNT_API}/auth/start?${new URLSearchParams({ port: String(port), nonce })}`;
    try {
      // resolves with the redirect to http://127.0.0.1:<port>/callback#token=…&nonce=…
      const back = await native<string>('account.login', { url, callbackPrefix: `http://127.0.0.1:${port}/callback` });
      const params = new URLSearchParams(back.split('#')[1] ?? '');
      if (params.get('nonce') !== nonce) throw new Error('bad_nonce');
      const error = params.get('error');
      if (error) throw new Error(error);
      const next = params.get('token');
      const payload = next ? decodeToken(next) : null;
      if (!next || !payload) throw new Error('no_token');
      await save(next, profileFrom(payload));
      return state();
    } finally {
      loggingIn = false;
    }
  }

  return {
    getAccount: async () => {
      await ready;
      return state();
    },
    accountLogin: login,
    accountCancelLogin: () => {
      native('account.cancel').catch(() => {});
    },
    accountLogout: () => {
      save(null, null);
    },
    pullLibrary: async () => {
      const res = await api('GET', '/library');
      if (!res.ok) throw new Error(`pull_failed_${res.status}`);
      return (await res.json()) as { library: unknown; version: number };
    },
    pushLibrary: async (library: unknown, version: number) => {
      const res = await api('PUT', '/library', { library, version });
      if (res.status === 409) return { ok: false, ...((await res.json()) as { version: number }) };
      if (!res.ok) throw new Error(`push_failed_${res.status}`);
      return { ok: true, ...((await res.json()) as { version: number }) };
    },
    deleteAccount: async () => {
      const res = await api('DELETE', '/account');
      if (!res.ok) throw new Error(`delete_failed_${res.status}`);
      await save(null, null);
    },
    shareNowPlaying: (payload: NowPlayingPayload) => {
      if (token) api('PUT', '/now-playing', payload).catch(() => {});
    },
    stopSharingNowPlaying: () => {
      if (token) api('DELETE', '/now-playing').catch(() => {});
    },
    onAccountChanged: (cb: (s: AccountState) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
