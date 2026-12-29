/**
 * Phone version of the Electron bridge (window.marginAPI), for the iPhone app
 * (ios/Margin) and the Android app (android/).
 *
 * The interface runs in a web view of the native app. Calls that need the phone
 * (the hidden YouTube Music player, network requests without CORS, the lock
 * screen) go to native code: on iPhone through `webkit.messageHandlers.margin`,
 * which answers with a promise; on Android through `MarginAndroid.postMessage`,
 * which answers later with `__marginNative.reply(id, error, value)`. Search,
 * radio and lyrics reuse the desktop code in src/core, with the native side
 * doing the HTTP requests.
 */
import type {
  LocalLibrary,
  LyricsResult,
  MarginAPI,
  MediaKey,
  PlayerState,
  Track,
} from '../types';
import type { HttpFetch } from '../core/http';
import { createYtMusic } from '../core/ytmusic';
import { fetchLyrics, type LyricsCache } from '../core/lyrics';
import { createPhoneAccount } from './account';
import { createSpotify } from '../core/spotify';
import { createPhoneUpdates } from './updates';

interface NativeHandler {
  postMessage(message: { method: string; args?: unknown }): Promise<any>;
}

/** Objects the Android app puts in its pages (addJavascriptInterface). */
interface AndroidHost {
  postMessage(json: string): void;
  version(): string;
}

declare global {
  interface Window {
    __MARGIN_IOS__?: { version: string };
    /** The Android app's bridge (android/…/MainActivity.kt) */
    MarginAndroid?: AndroidHost;
    /** The Android app's hidden YouTube Music page (android/…/HiddenPlayer.kt) */
    MarginPlayer?: { postMessage(json: string): void };
    /**
     * The native side calls `__marginNative.emit(name, payload)` to send events,
     * and on Android `__marginNative.reply(id, error, value)` to answer a call.
     */
    __marginNative?: {
      emit: (name: string, payload: unknown) => void;
      reply?: (id: number, error: string | null, value: unknown) => void;
    };
    /** `margin`: the interface's bridge; `player`: the hidden YouTube Music page. */
    webkit?: { messageHandlers?: { margin?: NativeHandler; player?: { postMessage(m: unknown): unknown } } };
  }
}

export function isIOSApp(): boolean {
  return Boolean(window.__MARGIN_IOS__ && window.webkit?.messageHandlers?.margin);
}

export function isAndroidApp(): boolean {
  return Boolean(window.MarginAndroid);
}

/** Calls waiting for the Android app's answer, by id */
const pendingCalls = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void }>();
let nextCallId = 1;

function native<T = unknown>(method: string, args?: unknown): Promise<T> {
  const android = window.MarginAndroid;
  if (android) {
    return new Promise<T>((resolve, reject) => {
      const id = nextCallId++;
      pendingCalls.set(id, { resolve, reject });
      try {
        android.postMessage(JSON.stringify({ id, method, args: args ?? {} }));
      } catch (err) {
        pendingCalls.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }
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
    text: async () => res.body,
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
  const android = isAndroidApp();
  const phone = android ? 'Android' : 'iPhone';
  const version = (android ? window.MarginAndroid!.version() : window.__MARGIN_IOS__?.version) ?? '0.0.0';
  const ytmusic = createYtMusic(http);
  const lyricsInflight = new Map<string, Promise<LyricsResult>>();
  const getLyrics: MarginAPI['getLyrics'] = (track) => {
    const key = `${track.artist}__${track.title}`.toLowerCase();
    const pending = lyricsInflight.get(key);
    if (pending) return pending;
    const p = fetchLyrics(track, {
      http,
      cache: lyricsCache,
      userAgent: `Margin/${version} ${phone} (https://github.com/marginplayer/margin)`,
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
    reply(id, error, value) {
      const call = pendingCalls.get(id);
      if (!call) return;
      pendingCalls.delete(id);
      if (error) call.reject(new Error(error));
      else call.resolve(value);
    },
  };

  const account = createPhoneAccount(native, http);
  const spotify = createSpotify(http);
  const updates = createPhoneUpdates(native, http, on, version, android);
  const notOnIPhone = () => Promise.reject(new Error(`Not available on ${phone} yet.`));

  const api: MarginAPI = {
    searchMusic: (query) => ytmusic.search(query),
    getStreamUrl: () => notOnIPhone(),
    getLyrics,
    getRelatedTracks: (videoId) => ytmusic.related(videoId),
    getArtist: (ref) => ytmusic.artist(ref),
    getAlbum: (browseId) => ytmusic.album(browseId),
    getPlaylistTracks: (browseId) => ytmusic.playlist(browseId),
    searchAll: (query) => ytmusic.searchAll(query),
    searchKind: (kind, query, next) => ytmusic.searchKind(kind, query, next),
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
    // new versions from the latest GitHub release (see updates.ts)
    getUpdateStatus: updates.getUpdateStatus,
    checkForUpdates: updates.checkForUpdates,
    installUpdate: updates.installUpdate,
    openReleaseNotes: (v) =>
      send('openURL', { url: `https://github.com/marginplayer/margin/releases/tag/v${encodeURIComponent(v)}` }),
    onUpdateStatus: updates.onUpdateStatus,

    // optional Discord account: library sync and the Now Playing card
    ...account,

    spotifyRead: (link) => spotify.read(link),

    // your own audio files: the phone reads and plays them itself
    // (android/…/LocalFiles.kt, ios/Margin/LocalFiles.swift)
    localNative: true,
    localLibrary: () => native<LocalLibrary>('local.library'),
    localAddFolder: () => native<LocalLibrary>('local.add'),
    localRemoveFolder: (folder) => native<LocalLibrary>('local.remove', { folder }),
    localRescan: () => native<LocalLibrary>('local.rescan'),
    onLocalLibrary: (cb) => on<LocalLibrary>('localLibrary', cb),

    windowMinimize: () => {},
    windowMaximize: () => {},
    windowClose: () => {},
    windowIsMaximized: async () => false,
  };

  window.marginAPI = api;
  send('ready');
}
