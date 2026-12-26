/**
 * Browser-only mock of the Electron bridge (window.marginAPI).
 * Lets contributors run `npm run dev:renderer` and work on the UI in any
 * browser, without Electron or network access. Never bundled into Electron
 * builds unless window.marginAPI is missing.
 */
import type { AccountState, LyricsResult, MarginAPI, PlayerState, Track } from '../types';

const PALETTE = [
  ['#3b2f5c', '#e07a5f'],
  ['#14342b', '#9ad1a3'],
  ['#2b2d42', '#8d99ae'],
  ['#5c2a2a', '#f2cc8f'],
  ['#1d3557', '#a8dadc'],
  ['#3d1e3a', '#f4a3c0'],
  ['#2f3e1f', '#d4e09b'],
  ['#202020', '#bdbdbd'],
];

function cover(seed: number): string {
  const [a, b] = PALETTE[seed % PALETTE.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><circle cx="${60 + (seed * 37) % 90}" cy="${50 + (seed * 53) % 100}" r="${30 + (seed * 11) % 40}" fill="rgba(255,255,255,0.18)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const SAMPLE: Array<[string, string, string, number]> = [
  ['Midnight Avenue', 'Nova Lines', 'City Lights', 214],
  ['Paper Satellites', 'The Quiet Hours', 'Orbit', 187],
  ['Golden Static', 'Lumen & Co', 'Afterglow', 243],
  ['Slow Motion Summer', 'Marée', 'Littoral', 201],
  ['Neon Rain', 'Kairo', 'Night Drive', 228],
  ['Velvet Room', 'Sable', 'Interiors', 176],
  ['Echoes of June', 'Hollow Pines', 'Seasons', 259],
  ['Low Tide', 'Marée', 'Littoral', 195],
  ['Glass Houses', 'Nova Lines', 'City Lights', 232],
  ['Weightless', 'Aurora Field', 'Drift', 268],
];

function makeTrack(i: number, query = ''): Track {
  const [title, artist, album, duration] = SAMPLE[i % SAMPLE.length];
  const m = Math.floor(duration / 60);
  const s = String(duration % 60).padStart(2, '0');
  const thumb = cover(i + query.length);
  return {
    videoId: `mock_${i}_${query.length}`,
    title,
    artist,
    album,
    duration,
    durationText: `${m}:${s}`,
    thumbnail: thumb,
    thumbnailHd: thumb,
  };
}

const LYRIC_TEXT = [
  'Under the city lights we fade',
  'Every word a little out of place',
  'Hold the moment, let it stay',
  'We were running out of time',
  'Chasing echoes down the line',
  'Turn it up and let it shine',
  'Oh, oh, the night is ours',
  'Counting all the falling stars',
  'Never knew it went this far',
  'Let the music take us home',
];

function mockLyrics(): LyricsResult {
  return {
    synced: true,
    source: 'mock',
    lines: LYRIC_TEXT.concat(LYRIC_TEXT).map((text, i) => ({ time: 6 + i * 4.2, text })),
  };
}

let accountState: AccountState = { signedIn: false };
const accountListeners = new Set<(s: AccountState) => void>();
let cancelMockLogin = () => {};
let mockLoginItem = false;
let mockCloud: { library: unknown; version: number } = { library: null, version: 0 };

export function installMockApi() {
  const listeners = new Set<(s: PlayerState) => void>();
  let duration = 0;
  let time = 0;
  let playing = false;
  let timer: number | null = null;

  const emit = (ended = false) => {
    const state: PlayerState = { currentTime: time, duration, isPlaying: playing, isBuffering: false, ended };
    listeners.forEach((l) => l(state));
  };

  const tick = () => {
    if (!playing) return;
    time += 0.25;
    if (duration > 0 && time >= duration) {
      time = duration;
      playing = false;
      emit(true);
      return;
    }
    emit();
  };

  const ensureTimer = () => {
    if (timer === null) timer = window.setInterval(tick, 250);
  };

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const api: MarginAPI = {
    searchMusic: async (q) => {
      await wait(250);
      return Array.from({ length: 10 }, (_, i) => makeTrack(i, q));
    },
    getStreamUrl: async () => ({ url: '', contentType: '' }),
    getLyrics: async () => {
      await wait(200);
      return mockLyrics();
    },
    getRelatedTracks: async (id) => Array.from({ length: 8 }, (_, i) => makeTrack(i + 3, id)),
    prefetchTrack: () => {},
    playerLoad: async (videoId) => {
      const idx = Number(videoId.split('_')[1] ?? 0);
      duration = SAMPLE[idx % SAMPLE.length][3];
      time = 0;
      playing = true;
      ensureTimer();
      emit();
    },
    playerPlay: async () => {
      playing = true;
      emit();
    },
    playerPause: async () => {
      playing = false;
      emit();
    },
    playerSeek: async (s) => {
      time = s;
      emit();
    },
    playerSetVolume: () => {},
    playerSetMuted: () => {},
    playerSetEffects: () => {},
    onPlayerState: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onMediaKey: () => () => {},
    discordConfigure: () => {},
    discordUpdate: () => {},
    discordClear: () => {},
    discordStatus: async () => ({ connected: false, enabled: false }),
    // ?version=0.1.5 pretends to be that version (to preview What's new)
    getAppVersion: async () => new URLSearchParams(location.search).get('version') || '0.1.0-dev',
    getLaunchAtLogin: async () => mockLoginItem,
    setLaunchAtLogin: async (enabled) => (mockLoginItem = enabled),
    getUpdateStatus: async () => ({ state: 'dev' }),
    checkForUpdates: async () => ({ state: 'dev' }),
    installUpdate: () => {},
    openReleaseNotes: () => {},
    // Open the page with ?update (or ?update=0.1.10) to preview the update prompt (download, then ready)
    onUpdateStatus: (cb) => {
      if (!new URLSearchParams(location.search).has('update')) return () => {};
      const target = new URLSearchParams(location.search).get('update') || '0.2.0';
      let pct = 0;
      cb({ state: 'available', version: target });
      const id = window.setInterval(() => {
        pct += 20;
        if (pct > 100) {
          cb({ state: 'ready', version: target });
          window.clearInterval(id);
        } else cb({ state: 'downloading', percent: pct });
      }, 700);
      return () => window.clearInterval(id);
    },
    // Fake Discord sign-in: resolves after a short wait, like the real browser flow
    getAccount: async () => accountState,
    accountLogin: () =>
      new Promise((resolve, reject) => {
        cancelMockLogin = () => reject(new Error('cancelled'));
        window.setTimeout(() => {
          accountState = {
            signedIn: true,
            profile: {
              id: '80351110224678912',
              username: 'nova.lines',
              name: 'Alex',
              avatarUrl: 'https://cdn.discordapp.com/embed/avatars/2.png',
            },
          };
          accountListeners.forEach((l) => l(accountState));
          resolve(accountState);
        }, 1500);
      }),
    accountCancelLogin: () => cancelMockLogin(),
    // In-memory "cloud" library so sync can be tried in the browser
    pullLibrary: async () => ({ library: mockCloud.library, version: mockCloud.version }),
    pushLibrary: async (library, version) => {
      if (version !== mockCloud.version) return { ok: false, version: mockCloud.version };
      mockCloud = { library, version: version + 1 };
      return { ok: true, version: mockCloud.version };
    },
    shareNowPlaying: (payload) => console.info('[mock] now playing', payload),
    stopSharingNowPlaying: () => console.info('[mock] stop sharing'),
    deleteAccount: async () => {
      mockCloud = { library: null, version: 0 };
      accountState = { signedIn: false };
      accountListeners.forEach((l) => l(accountState));
    },
    accountLogout: () => {
      accountState = { signedIn: false };
      accountListeners.forEach((l) => l(accountState));
    },
    onAccountChanged: (cb) => {
      accountListeners.add(cb);
      return () => accountListeners.delete(cb);
    },
    windowMinimize: () => {},
    windowMaximize: () => {},
    windowClose: () => {},
    windowIsMaximized: async () => false,
  };

  window.marginAPI = api;
}
