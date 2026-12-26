import { app, safeStorage, shell } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AccountProfile, AccountState } from '../src/types';

/** Margin's account API (server/ in the repo). Override for local development. */
export const ACCOUNT_API = (process.env.MARGIN_API_URL || 'https://api.marginplayer.com').replace(/\/$/, '');

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

interface StoredSession {
  token: string;
  profile: AccountProfile;
}

interface TokenPayload {
  sub: string;
  username: string;
  name: string;
  avatar: string | null;
  exp: number;
}

function decodeToken(token: string): TokenPayload | null {
  try {
    const body = token.split('.')[0];
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as TokenPayload;
  } catch {
    return null;
  }
}

export function avatarUrl(id: string, avatar: string | null): string {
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

const CALLBACK_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Margin</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;background:#0b0b0c;color:#f4f4f6;
    font:15px/1.5 "Inter",system-ui,-apple-system,"Segoe UI",sans-serif}
  main{text-align:center;max-width:380px;padding:24px}
  h1{font:400 38px/1.05 "Instrument Serif",Georgia,serif;margin:0 0 10px}
  em{color:#d9f2b8}
  p{color:#9a9aa3;margin:0}
</style></head>
<body><main><h1 id="t">One moment…</h1><p id="d"></p></main>
<script>
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', '/callback');
  const t = document.getElementById('t'), d = document.getElementById('d');
  fetch('/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: params.get('token'), nonce: params.get('nonce'), error: params.get('error') })
  }).then(r => r.json()).then(r => {
    if (r.ok) { t.innerHTML = 'You\\u2019re <em>in.</em>'; d.textContent = 'You can close this tab and go back to Margin.'; }
    else { t.textContent = 'Sign-in didn\\u2019t finish'; d.textContent = 'Close this tab and try again from Margin.'; }
  }).catch(() => { t.textContent = 'Sign-in didn\\u2019t finish'; d.textContent = 'Margin was closed. Try again from the app.'; });
</script></body></html>`;

/**
 * Optional "Sign in with Discord". The session is a token signed by the
 * Margin API, kept on disk encrypted with the OS keychain (safeStorage).
 */
export class AccountManager {
  private session: StoredSession | null = null;
  private pendingLogin: { cancel: () => void } | null = null;

  constructor(private onChange: (state: AccountState) => void) {
    this.session = this.read();
  }

  private get file() {
    return path.join(app.getPath('userData'), 'account.bin');
  }

  getState(): AccountState {
    return this.session ? { signedIn: true, profile: this.session.profile } : { signedIn: false };
  }

  getToken(): string | null {
    return this.session?.token ?? null;
  }

  private read(): StoredSession | null {
    try {
      const raw = fs.readFileSync(this.file);
      const text = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf-8');
      const stored = JSON.parse(text) as StoredSession;
      const payload = decodeToken(stored.token);
      if (!payload || payload.exp < Date.now() / 1000) return null;
      return stored;
    } catch {
      return null;
    }
  }

  private write(session: StoredSession | null) {
    this.session = session;
    try {
      if (!session) {
        fs.rmSync(this.file, { force: true });
      } else {
        const text = JSON.stringify(session);
        const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text, 'utf-8');
        fs.writeFileSync(this.file, data);
      }
    } catch (err) {
      console.error('[account] could not save session', err);
    }
    this.onChange(this.getState());
  }

  logout() {
    this.cancelLogin();
    this.write(null);
  }

  cancelLogin() {
    this.pendingLogin?.cancel();
  }

  /** Re-reads the profile from the API (name or avatar may have changed). */
  async refresh(): Promise<void> {
    const token = this.getToken();
    if (!token) return;
    try {
      const res = await fetch(`${ACCOUNT_API}/me`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) {
        this.write(null);
        return;
      }
      if (!res.ok) return;
      const { profile } = (await res.json()) as {
        profile: { id: string; username: string; name: string; avatar: string | null };
      };
      this.write({ token, profile: profileFrom(profile) });
    } catch {
      // offline: keep the stored session
    }
  }

  private async api(method: string, route: string, body?: unknown): Promise<Response> {
    const token = this.getToken();
    if (!token) throw new Error('signed_out');
    const res = await fetch(`${ACCOUNT_API}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      this.write(null);
      throw new Error('signed_out');
    }
    return res;
  }

  /** The library saved online and its version (0 when there is none yet). */
  async pullLibrary(): Promise<{ library: unknown; version: number }> {
    const res = await this.api('GET', '/library');
    if (!res.ok) throw new Error(`pull_failed_${res.status}`);
    return (await res.json()) as { library: unknown; version: number };
  }

  /** Saves the library if nobody wrote since `version`; else reports the conflict. */
  async pushLibrary(library: unknown, version: number): Promise<{ ok: boolean; version: number }> {
    const res = await this.api('PUT', '/library', { library, version });
    if (res.status === 409) return { ok: false, ...((await res.json()) as { version: number }) };
    if (!res.ok) throw new Error(`push_failed_${res.status}`);
    return { ok: true, ...((await res.json()) as { version: number }) };
  }

  /** Shares what's playing (or null for nothing) for the public Now Playing card. */
  async setNowPlaying(payload: unknown): Promise<void> {
    if (!this.getToken()) return;
    const res = await this.api('PUT', '/now-playing', payload);
    if (!res.ok) throw new Error(`now_playing_failed_${res.status}`);
  }

  /** Stops sharing: removes the Now Playing data from the server. */
  async stopSharing(): Promise<void> {
    if (!this.getToken()) return;
    await this.api('DELETE', '/now-playing');
  }

  /** Deletes everything stored online for this user, then signs out. */
  async deleteAccount(): Promise<void> {
    const res = await this.api('DELETE', '/account');
    if (!res.ok) throw new Error(`delete_failed_${res.status}`);
    this.write(null);
  }

  /**
   * Opens Discord's consent page in the browser and waits for the API to hand
   * the session back to a one-shot server on 127.0.0.1.
   */
  login(): Promise<AccountState> {
    this.cancelLogin();
    const nonce = crypto.randomBytes(24).toString('base64url');

    return new Promise<AccountState>((resolve, reject) => {
      let finished = false;
      const server = http.createServer();

      const finish = (err: Error | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        this.pendingLogin = null;
        // let the browser receive the last response before closing
        setTimeout(() => {
          server.close();
          server.closeAllConnections();
        }, 500);
        if (err) reject(err);
        else resolve(this.getState());
      };

      const timer = setTimeout(() => finish(new Error('timeout')), LOGIN_TIMEOUT_MS);
      this.pendingLogin = { cancel: () => finish(new Error('cancelled')) };

      server.on('request', (req, res) => {
        const port = (server.address() as { port: number }).port;
        if (req.headers.host !== `127.0.0.1:${port}`) {
          res.writeHead(400).end();
          return;
        }
        if (req.method === 'GET' && req.url?.startsWith('/callback')) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(CALLBACK_PAGE);
          return;
        }
        if (req.method === 'POST' && req.url === '/complete') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
            if (body.length > 16_384) req.destroy();
          });
          req.on('end', () => {
            const reply = (ok: boolean) => {
              res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok }));
            };
            try {
              const data = JSON.parse(body) as { token?: string | null; nonce?: string | null; error?: string | null };
              const nonceOk =
                typeof data.nonce === 'string' &&
                data.nonce.length === nonce.length &&
                crypto.timingSafeEqual(Buffer.from(data.nonce), Buffer.from(nonce));
              if (!nonceOk) {
                reply(false);
                return;
              }
              const payload = data.token ? decodeToken(data.token) : null;
              if (data.error || !data.token || !payload) {
                reply(false);
                finish(new Error(data.error || 'no_token'));
                return;
              }
              this.write({ token: data.token, profile: profileFrom(payload) });
              reply(true);
              finish(null);
            } catch {
              reply(false);
            }
          });
          return;
        }
        res.writeHead(404).end();
      });

      server.on('error', (err) => finish(err));
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as { port: number }).port;
        const url = `${ACCOUNT_API}/auth/start?${new URLSearchParams({ port: String(port), nonce })}`;
        shell.openExternal(url).catch((err) => finish(err));
      });
    });
  }
}
