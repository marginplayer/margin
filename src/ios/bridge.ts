/**
 * iPhone version of the Electron bridge (window.marginAPI).
 *
 * The interface runs in a WKWebView of the native app (ios/Margin). Calls that
 * need the phone (the hidden YouTube Music player, network requests without
 * CORS, the lock screen) are sent to Swift through `webkit.messageHandlers.margin`,
 * which answers with a promise. Search, radio and lyrics reuse the desktop code
 * in src/core, with Swift doing the HTTP requests.
 */
import type {
  AccountState,
  LyricsResult,
  MarginAPI,
  MediaKey,
  PlayerState,
  Track,
  UpdateStatus,
} from '../types';
import type { HttpFetch } from '../core/http';
import { createYtMusic } from '../core/ytmusic';
import { fetchLyrics, type LyricsCache } from '../core/lyrics';

interface NativeHandler {
  postMessage(message: { method: string; args?: unknown }): Promise<any>;
}

declare global {
  interface Window {
    __MARGIN_IOS__?: { version: string };
    /** Swift calls `__marginNative.emit(name, payload)` to send events. */
    __marginNative?: { emit: (name: string, payload: unknown) => void };
    /** `margin`: the interface's bridge; `player`: the hidden YouTube Music page. */
    webkit?: { messageHandlers?: { margin?: NativeHandler; player?: { postMessage(m: unknown): unknown } } };
  }
}

export function isIOSApp(): boolean {
  return Boolean(window.__MARGIN_IOS__ && window.webkit?.messageHandlers?.margin);
}

function native<T = unknown>(method: string, args?: unknown): Promise<T> {
  return window.webkit!.messageHandlers!.margin!.postMessage({ method, args });
}

/** Fire and forget: errors are only logged. */
function send(method: string, args?: unknown) {
  native(method, args).catch((err) => console.warn(`[margin] ${method} failed:`, err));
}

// ---- events from Swift ----------------------------------------------------

const listeners = new Map<string, Set<(payload: any) => void>>();

function on<T>(name: string, callback: (payload: T) => void): () => void {
  let set = listeners.get(name);
  if (!set) listeners.set(name, (set = new Set()));
  set.add(callback);
  return () => set!.delete(callback);
}

// ---- network through Swift (no CORS, any header) -----------------------------

const http: HttpFetch = async (url, init = {}) => {
  const res = await native<{ status: number; body: string }>('http', {
    url,
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    body: init.body ?? null,
  });
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    json: async () => JSON.parse(res.body),
  };
};

// ---- lyrics cache in localStorage (kept small) ---------------------------------

const LYRICS_PREFIX = 'margin_lyrics:';
const LYRICS_INDEX = 'margin_lyrics_index';
const LYRICS_MAX = 300;

const lyricsCache: LyricsCache = {
  get(key) {
    const raw = localStorage.getItem(LYRICS_PREFIX + key);
    return raw ? (JSON.parse(raw) as LyricsResult) : null;
  },
  set(key, value) {
    let index: string[] = [];
    try {
      index = JSON.parse(localStorage.getItem(LYRICS_INDEX) || '[]');
    } catch {
      index = [];
    }
    index = index.filter((k) => k !== key);
    index.push(key);
    while (index.length > LYRICS_MAX) localStorage.removeItem(LYRICS_PREFIX + index.shift());
    try {
      localStorage.setItem(LYRICS_PREFIX + key, JSON.stringify(value));
      localStorage.setItem(LYRICS_INDEX, JSON.stringify(index));
    } catch {
      // storage full: lyrics are just fetched again next time
    }
  },
};

export function installIOSApi() {
  const version = window.__MARGIN_IOS__?.version ?? '0.0.0';
  const ytmusic = createYtMusic(http);
  const lyricsInflight = new Map<string, Promise<LyricsResult>>();
  const getLyrics: MarginAPI['getLyrics'] = (track) => {
    const key = `${track.artist}__${track.title}`.toLowerCase();
    const pending = lyricsInflight.get(key);
    if (pending) return pending;
    const p = fetchLyrics(track, {
      http,
      cache: lyricsCache,
      userAgent: `Margin/${version} iPhone (https://github.com/marginplayer/margin)`,
    }).finally(() => lyricsInflight.delete(key));
    lyricsInflight.set(key, p);
    return p;
  };

  window.__marginNative = {
    emit(name, payload) {
      listeners.get(name)?.forEach((cb) => {
        try {
          cb(payload);
        } catch (err) {
          console.error(`[margin] ${name} listener failed:`, err);
        }
      });
    },
  };

  const signedOut: AccountState = { signedIn: false };
  const notOnIPhone = () => Promise.reject(new Error('Not available on iPhone yet.'));
  const noUpdates: UpdateStatus = { state: 'dev' };

  const api: MarginAPI = {
    searchMusic: (query) => ytmusic.search(query),
    getStreamUrl: () => notOnIPhone(),
    getLyrics,
    getRelatedTracks: (videoId) => ytmusic.related(videoId),
    prefetchTrack: (track) => {
      getLyrics(track).catch(() => {});
      ytmusic.related(track.videoId).catch(() => {});
    },

    playerLoad: (videoId) => native('player.load', { videoId }),
    playerPlay: () => native('player.play'),
    playerPause: () => native('player.pause'),
    playerSeek: (seconds) => native('player.seek', { seconds }),
    playerSetVolume: (volume) => send('player.volume', { volume }),
    playerSetMuted: (muted) => send('player.muted', { muted }),
    playerSetEffects: (fx) => send('player.effects', fx),
    onPlayerState: (cb) => on<PlayerState>('playerState', cb),
    onMediaKey: (cb) => on<MediaKey>('mediaKey', cb),
    nativeQueue: (current: Track | null, upNext: Track[], repeatOne: boolean) =>
      send('queue', { current, upNext, repeatOne }),
    onNativeAdvance: (cb) => on<string>('nativeAdvance', cb),

    // Discord can't run on iPhone
    discordConfigure: () => {},
    discordUpdate: () => {},
    discordClear: () => {},
    discordStatus: async () => ({ connected: false, enabled: false }),

    getAppVersion: async () => version,
    getLaunchAtLogin: async () => false,
    setLaunchAtLogin: async () => false,
    // updates come from reinstalling the app
    getUpdateStatus: async () => noUpdates,
    checkForUpdates: async () => noUpdates,
    installUpdate: () => {},
    openReleaseNotes: (v) =>
      send('openURL', { url: `https://github.com/marginplayer/margin/releases/tag/v${encodeURIComponent(v)}` }),
    onUpdateStatus: () => () => {},

    // the Discord account comes in a later step
    getAccount: async () => signedOut,
    accountLogin: () => notOnIPhone(),
    accountCancelLogin: () => {},
    accountLogout: () => {},
    pullLibrary: () => notOnIPhone(),
    pushLibrary: () => notOnIPhone(),
    deleteAccount: () => notOnIPhone(),
    shareNowPlaying: () => {},
    stopSharingNowPlaying: () => {},
    onAccountChanged: () => () => {},

    windowMinimize: () => {},
    windowMaximize: () => {},
    windowClose: () => {},
    windowIsMaximized: async () => false,
  };

  window.marginAPI = api;
  send('ready');
}
