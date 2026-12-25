/**
 * Margin API (Cloudflare Worker).
 *
 * Holds the Discord client secret so the open-source desktop app never ships it.
 * Sign-in follows the OAuth "loopback" flow for native apps (RFC 8252):
 *
 *   app  ──opens browser──▶  GET /auth/start?port=P&nonce=N
 *   worker ──302──▶ discord.com/oauth2/authorize (state = N.P)
 *   discord ──302──▶ GET /auth/callback?code&state
 *   worker exchanges the code, reads the Discord profile, signs a Margin session
 *   worker ──302──▶ http://127.0.0.1:P/callback#token=…&nonce=N
 *
 * The token travels in the URL fragment, which browsers never send to servers;
 * the app's local page reads it and hands it to the app.
 * The Discord access token is used once and never stored.
 *
 * Signed-in apps sync their library with GET/PUT /library (optimistic
 * versioning: a stale write gets 409 and the app merges, then retries).
 */

export interface Env {
  DISCORD_CLIENT_ID: string;
  DISCORD_CLIENT_SECRET: string;
  /** Random string (32+ chars) used to sign Margin sessions. */
  SESSION_SECRET: string;
  /** Public origin of this worker, e.g. https://api.marginplayer.com */
  PUBLIC_URL: string;
  /** D1 database holding one library per user */
  DB: D1Database;
}

interface SessionPayload {
  v: 1;
  /** Discord user id */
  sub: string;
  username: string;
  name: string;
  avatar: string | null;
  iat: number;
  exp: number;
}

const SESSION_DAYS = 180;
const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));

    try {
      switch (`${request.method} ${url.pathname}`) {
        case 'GET /':
        case 'GET /health':
          return cors(json({ ok: true, service: 'margin-api' }));
        case 'GET /auth/start':
          return authStart(url, env);
        case 'GET /auth/callback':
          return await authCallback(url, env);
        case 'GET /me':
          return cors(await me(request, env));
        case 'GET /library':
          return cors(await getLibrary(request, env));
        case 'PUT /library':
          return cors(await putLibrary(request, env));
        case 'DELETE /account':
          return cors(await deleteAccount(request, env));
        default:
          return cors(json({ error: 'not_found' }, 404));
      }
    } catch (err) {
      console.error(err);
      return cors(json({ error: 'server_error' }, 500));
    }
  },
};

/* ───────────── Auth ───────────── */

function parseLoopback(nonce: string | null, port: string | null) {
  const p = Number(port);
  if (!nonce || !NONCE_RE.test(nonce)) return null;
  if (!Number.isInteger(p) || p < 1024 || p > 65535) return null;
  return { nonce, port: p };
}

function authStart(url: URL, env: Env): Response {
  const loop = parseLoopback(url.searchParams.get('nonce'), url.searchParams.get('port'));
  if (!loop) return json({ error: 'bad_request' }, 400);

  const authorize = new URL('https://discord.com/oauth2/authorize');
  authorize.searchParams.set('client_id', env.DISCORD_CLIENT_ID);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('redirect_uri', `${env.PUBLIC_URL}/auth/callback`);
  authorize.searchParams.set('scope', 'identify');
  authorize.searchParams.set('state', `${loop.nonce}.${loop.port}`);
  authorize.searchParams.set('prompt', 'none');
  return Response.redirect(authorize.toString(), 302);
}

async function authCallback(url: URL, env: Env): Promise<Response> {
  const [nonce, port] = (url.searchParams.get('state') ?? '').split('.');
  const loop = parseLoopback(nonce ?? null, port ?? null);
  if (!loop) return json({ error: 'bad_state' }, 400);

  // Only ever redirect to the local machine, on the port the app chose
  const back = (fragment: Record<string, string>) =>
    Response.redirect(
      `http://127.0.0.1:${loop.port}/callback#${new URLSearchParams({ ...fragment, nonce: loop.nonce })}`,
      302
    );

  const code = url.searchParams.get('code');
  if (!code) return back({ error: url.searchParams.get('error') || 'cancelled' });

  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${env.PUBLIC_URL}/auth/callback`,
    }),
  });
  if (!tokenRes.ok) {
    console.error('token exchange failed', tokenRes.status, await tokenRes.text());
    return back({ error: 'exchange_failed' });
  }
  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const userRes = await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!userRes.ok) return back({ error: 'profile_failed' });
  const user = (await userRes.json()) as {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
  };

  const now = Math.floor(Date.now() / 1000);
  const token = await signSession(
    {
      v: 1,
      sub: user.id,
      username: user.username,
      name: user.global_name || user.username,
      avatar: user.avatar ?? null,
      iat: now,
      exp: now + SESSION_DAYS * 86400,
    },
    env.SESSION_SECRET
  );
  return back({ token });
}

async function me(request: Request, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401);
  return json({ profile: publicProfile(session) });
}

/* ───────────── Library sync ───────────── */

const MAX_LIBRARY_BYTES = 2_000_000;

async function getLibrary(request: Request, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401);
  const row = await env.DB.prepare('SELECT data, version FROM libraries WHERE user_id = ?')
    .bind(session.sub)
    .first<{ data: string; version: number }>();
  return json(row ? { library: JSON.parse(row.data), version: row.version } : { library: null, version: 0 });
}

async function putLibrary(request: Request, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401);

  const text = await request.text();
  if (text.length > MAX_LIBRARY_BYTES) return json({ error: 'too_large' }, 413);
  let body: { library?: unknown; version?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const base = Number(body.version);
  if (!body.library || typeof body.library !== 'object' || Array.isArray(body.library) || !Number.isInteger(base)) {
    return json({ error: 'bad_request' }, 400);
  }

  const data = JSON.stringify(body.library);
  const now = Date.now();
  // Write only if nobody else wrote since the version the app last saw
  const result =
    base === 0
      ? await env.DB.prepare(
          'INSERT INTO libraries (user_id, data, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING'
        )
          .bind(session.sub, data, now)
          .run()
      : await env.DB.prepare(
          'UPDATE libraries SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?'
        )
          .bind(data, now, session.sub, base)
          .run();

  if (!result.meta.changes) {
    const row = await env.DB.prepare('SELECT version FROM libraries WHERE user_id = ?')
      .bind(session.sub)
      .first<{ version: number }>();
    return json({ error: 'conflict', version: row?.version ?? 0 }, 409);
  }
  return json({ version: base + 1 });
}

async function deleteAccount(request: Request, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401);
  await env.DB.prepare('DELETE FROM libraries WHERE user_id = ?').bind(session.sub).run();
  return json({ ok: true });
}

function publicProfile(s: SessionPayload) {
  return { id: s.sub, username: s.username, name: s.name, avatar: s.avatar };
}

/* ───────────── Sessions (HMAC-SHA256 signed) ───────────── */

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

async function verifySession(token: string, secret: string): Promise<SessionPayload | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), enc.encode(body));
  if (!ok) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as SessionPayload;
    if (payload.v !== 1 || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

async function readSession(request: Request, env: Env) {
  const auth = request.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return token ? verifySession(token, env.SESSION_SECRET) : null;
}

/* ───────────── Helpers ───────────── */

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function cors(res: Response): Response {
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', '*');
  h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  return new Response(res.body, { status: res.status, headers: h });
}
