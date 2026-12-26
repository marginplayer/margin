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
 *
 * Now Playing (public, for people who opt in from the app):
 *   PUT/DELETE /now-playing          the app reports or stops sharing
 *   GET /v1/users/:id/now-playing    JSON for developers (CORS open)
 *   GET /embed/:id                   a card any site can put in an <iframe>
 *   GET /card/:id.svg                an image for GitHub READMEs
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
        case 'PUT /now-playing':
          return cors(await putNowPlaying(request, env));
        case 'DELETE /now-playing':
          return cors(await deleteNowPlaying(request, env));
      }

      if (request.method === 'GET') {
        let m = url.pathname.match(/^\/v1\/users\/(\d{5,25})\/now-playing$/);
        if (m) return cors(await cached(request, () => nowPlayingJson(m![1], env)));
        m = url.pathname.match(/^\/embed\/(\d{5,25})$/);
        if (m) return embedPage(m[1], url, env);
        m = url.pathname.match(/^\/card\/(\d{5,25})\.svg$/);
        if (m) return await cached(request, () => svgCard(m![1], url, env));
      }

      return cors(json({ error: 'not_found' }, 404));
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
  await env.DB.batch([
    env.DB.prepare('DELETE FROM libraries WHERE user_id = ?').bind(session.sub),
    env.DB.prepare('DELETE FROM now_playing WHERE user_id = ?').bind(session.sub),
  ]);
  return json({ ok: true });
}

function publicProfile(s: SessionPayload) {
  return { id: s.sub, username: s.username, name: s.name, avatar: s.avatar };
}

/* ───────────── Now Playing ───────────── */

interface NowTrack {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  thumbnail?: string;
  duration: number;
}

interface NowRow {
  user_id: string;
  name: string;
  username: string;
  avatar: string | null;
  track: string | null;
  is_playing: number;
  position: number;
  updated_at: number;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanTrack(t: unknown): NowTrack | null {
  if (!t || typeof t !== 'object') return null;
  const o = t as Record<string, unknown>;
  const videoId = str(o.videoId, 32);
  const title = str(o.title, 200);
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(videoId) || !title) return null;
  const thumb = str(o.thumbnail, 500);
  return {
    videoId,
    title,
    artist: str(o.artist, 200),
    album: str(o.album, 200) || undefined,
    // only image hosts YouTube uses, so the card never loads anything else
    thumbnail: /^https:\/\/([a-z0-9-]+\.)*(ytimg\.com|googleusercontent\.com|ggpht\.com)\//.test(thumb) ? thumb : undefined,
    duration: Math.max(0, Math.min(36000, Number(o.duration) || 0)),
  };
}

async function putNowPlaying(request: Request, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const track = cleanTrack(body.track);
  const position = Math.max(0, Math.min(36000, Number(body.position) || 0));
  await env.DB.prepare(
    `INSERT INTO now_playing (user_id, name, username, avatar, track, is_playing, position, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, username = excluded.username, avatar = excluded.avatar,
       track = excluded.track, is_playing = excluded.is_playing, position = excluded.position, updated_at = excluded.updated_at`
  )
    .bind(session.sub, session.name, session.username, session.avatar, track ? JSON.stringify(track) : null,
      track && body.isPlaying ? 1 : 0, position, Date.now())
    .run();
  return json({ ok: true });
}

async function deleteNowPlaying(request: Request, env: Env): Promise<Response> {
  const session = await readSession(request, env);
  if (!session) return json({ error: 'unauthorized' }, 401);
  await env.DB.prepare('DELETE FROM now_playing WHERE user_id = ?').bind(session.sub).run();
  return json({ ok: true });
}

interface NowPlaying {
  user: { id: string; name: string; username: string; avatar: string | null };
  listening: boolean;
  isPlaying: boolean;
  track: (NowTrack & { url: string }) | null;
  position: number;
  updatedAt: number;
}

/** null when the user doesn't share. "listening" turns false once the data is stale. */
async function readNowPlaying(id: string, env: Env): Promise<NowPlaying | null> {
  const row = await env.DB.prepare('SELECT * FROM now_playing WHERE user_id = ?').bind(id).first<NowRow>();
  if (!row) return null;
  const track = row.track ? (JSON.parse(row.track) as NowTrack) : null;
  const elapsed = (Date.now() - row.updated_at) / 1000;
  let position = row.position;
  let isPlaying = Boolean(row.is_playing) && !!track;
  if (isPlaying && track) {
    position += elapsed;
    // the app stopped reporting (closed, offline): the song is over by now
    if (track.duration > 0 && position > track.duration + 30) isPlaying = false;
    if (track.duration > 0) position = Math.min(position, track.duration);
  }
  // paused for more than 15 minutes, or nothing heard from the app for a while: not listening
  const listening = !!track && (isPlaying || elapsed < 15 * 60);
  return {
    user: {
      id: row.user_id,
      name: row.name,
      username: row.username,
      avatar: row.avatar ? `https://cdn.discordapp.com/avatars/${row.user_id}/${row.avatar}.png?size=128` : null,
    },
    listening,
    isPlaying: listening && isPlaying,
    track: listening && track ? { ...track, url: `https://music.youtube.com/watch?v=${track.videoId}` } : null,
    position: listening ? Math.round(position) : 0,
    updatedAt: row.updated_at,
  };
}

async function nowPlayingJson(id: string, env: Env): Promise<Response> {
  const np = await readNowPlaying(id, env);
  if (!np) return json({ error: 'not_sharing', message: 'This user does not share what they listen to on Margin.' }, 404);
  return json(np);
}

/** Short edge cache so a popular embed doesn't hit the database on every view. */
async function cached(request: Request, make: () => Promise<Response>): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(request.url, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await make();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'public, max-age=10');
  if (res.status === 200 || res.status === 404) await cache.put(key, out.clone());
  return out;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The card a site shows in an <iframe>. It refreshes itself every 15 s. */
function embedPage(id: string, url: URL, env: Env): Response {
  const light = url.searchParams.get('theme') === 'light';
  const api = `${env.PUBLIC_URL}/v1/users/${id}/now-playing`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Now playing on Margin</title>
<style>
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:transparent;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
.card{display:flex;gap:14px;align-items:center;height:100%;min-height:100px;padding:12px;border-radius:18px;
background:${light ? '#ffffff' : '#141216'};color:${light ? '#17141a' : '#f6f2f4'};border:1px solid ${light ? '#ebe6ea' : '#2a2530'};overflow:hidden;position:relative}
.bg{position:absolute;inset:0;background-size:cover;background-position:center;filter:blur(36px) saturate(1.4);opacity:${light ? '.18' : '.35'};transform:scale(1.4)}
.art{position:relative;width:76px;height:76px;flex:none;border-radius:12px;background:#2a2530 center/cover;box-shadow:0 8px 20px -10px rgba(0,0,0,.7)}
.meta{position:relative;min-width:0;flex:1}
.top{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.7}
.dot{width:7px;height:7px;border-radius:50%;background:#ff4d7d}
.paused .dot{background:#9a929e}
.t{display:block;margin-top:5px;font-size:16px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:inherit;text-decoration:none}
.t:hover{text-decoration:underline}
.a{font-size:13px;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.bar{height:4px;border-radius:4px;background:${light ? '#eee8ec' : '#2f2a35'};margin-top:9px;overflow:hidden}
.fill{height:100%;width:0;background:#ff4d7d;border-radius:4px;transition:width 1s linear}
.foot{display:flex;justify-content:space-between;font-size:10.5px;opacity:.6;margin-top:5px}
.foot a{color:inherit;font-weight:700;text-decoration:none}
.idle .art{display:grid;place-items:center;font-size:30px}
</style></head><body>
<div class="card" id="c"><div class="bg" id="bg"></div><div class="art" id="art"></div><div class="meta">
<div class="top"><span class="dot"></span><span id="state">Margin</span></div>
<a class="t" id="t" target="_blank" rel="noopener">…</a><div class="a" id="a"></div>
<div class="bar"><div class="fill" id="f"></div></div>
<div class="foot"><span id="time"></span><a href="https://marginplayer.com" target="_blank" rel="noopener">Get Margin</a></div>
</div></div>
<script>
const $=id=>document.getElementById(id);let d=null,at=0;
const fmt=s=>{s=Math.max(0,Math.floor(s));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
function draw(){const c=$('c');
 if(!d||!d.listening){c.className='card idle';$('state').textContent=d?d.user.name:'Margin';$('t').textContent='Not listening right now';$('t').removeAttribute('href');$('a').textContent=d?'Last seen on Margin':'';$('art').style.backgroundImage='';$('art').textContent='♪';$('bg').style.backgroundImage='';$('f').style.width='0';$('time').textContent='';return;}
 const t=d.track,pos=Math.min(t.duration||0,d.position+(d.isPlaying?(Date.now()-at)/1000:0));
 c.className='card'+(d.isPlaying?'':' paused');$('state').textContent=(d.isPlaying?'Listening on Margin':'Paused')+' · '+d.user.name;
 $('t').textContent=t.title;$('t').href=t.url;$('a').textContent=t.artist+(t.album?' · '+t.album:'');
 const img=t.thumbnail?'url("'+t.thumbnail.replace(/"/g,'')+'")':'';$('art').textContent=img?'':'♪';$('art').style.backgroundImage=img;$('bg').style.backgroundImage=img;
 $('f').style.width=(t.duration?pos/t.duration*100:0)+'%';$('time').textContent=t.duration?fmt(pos)+' / '+fmt(t.duration):'';}
async function load(){try{const r=await fetch(${JSON.stringify(api)},{cache:'no-store'});d=r.ok?await r.json():null;at=Date.now();}catch(e){}draw();}
load();setInterval(load,15000);setInterval(draw,1000);
</script></body></html>`;
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      // the card only talks to this API and shows YouTube artwork
      'Content-Security-Policy': `default-src 'none'; img-src https://i.ytimg.com https://*.googleusercontent.com https://*.ggpht.com; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src ${env.PUBLIC_URL}; frame-ancestors *`,
    },
  });
}

/** An image card for READMEs. GitHub proxies images, so the cover is inlined. */
async function svgCard(id: string, url: URL, env: Env): Promise<Response> {
  const light = url.searchParams.get('theme') === 'light';
  const np = await readNowPlaying(id, env);
  const bg = light ? '#ffffff' : '#141216';
  const fg = light ? '#17141a' : '#f6f2f4';
  const sub = light ? '#6b6270' : '#a59fa9';
  const border = light ? '#ebe6ea' : '#2a2530';

  let cover = '';
  const track = np?.listening ? np.track : null;
  if (track?.thumbnail) {
    try {
      const small = track.thumbnail.replace(/=w\d+-h\d+[^/]*$/, '=w180-h180-l90-rj');
      const r = await fetch(small, { cf: { cacheTtl: 86400 } } as RequestInit);
      if (r.ok && (r.headers.get('content-type') ?? '').startsWith('image/')) {
        const buf = new Uint8Array(await r.arrayBuffer());
        if (buf.length < 300_000) {
          let bin = '';
          for (const b of buf) bin += String.fromCharCode(b);
          cover = `data:${r.headers.get('content-type')};base64,${btoa(bin)}`;
        }
      }
    } catch {
      // no cover then
    }
  }

  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const label = !np ? 'Margin' : track ? `${np.isPlaying ? 'Listening on Margin' : 'Paused'} · ${np.user.name}` : np.user.name;
  const title = track ? track.title : np ? 'Not listening right now' : 'Not sharing on Margin';
  const artist = track ? track.artist : '';
  const progress = track && track.duration ? Math.min(1, np!.position / track.duration) : 0;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="110" viewBox="0 0 420 110" role="img" aria-label="${esc(title)}">
<defs><clipPath id="r"><rect x="14" y="14" width="82" height="82" rx="12"/></clipPath></defs>
<rect x="0.5" y="0.5" width="419" height="109" rx="18" fill="${bg}" stroke="${border}"/>
${cover ? `<image href="${cover}" x="14" y="14" width="82" height="82" preserveAspectRatio="xMidYMid slice" clip-path="url(#r)"/>` : `<rect x="14" y="14" width="82" height="82" rx="12" fill="${border}"/><text x="55" y="66" font-size="30" text-anchor="middle" fill="${sub}">♪</text>`}
<g font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif">
<circle cx="115" cy="28" r="3.5" fill="${track && np?.isPlaying ? '#ff4d7d' : '#9a929e'}"/>
<text x="124" y="32" font-size="10.5" font-weight="700" letter-spacing=".6" fill="${sub}">${esc(cut(label.toUpperCase(), 44))}</text>
<text x="110" y="56" font-size="16" font-weight="800" fill="${fg}">${esc(cut(title, 34))}</text>
<text x="110" y="75" font-size="12.5" fill="${sub}">${esc(cut(artist, 46))}</text>
<rect x="110" y="86" width="290" height="4" rx="2" fill="${border}"/>
<rect x="110" y="86" width="${Math.round(290 * progress)}" height="4" rx="2" fill="#ff4d7d"/>
</g></svg>`;
  return new Response(svg, {
    headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=30' },
  });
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
