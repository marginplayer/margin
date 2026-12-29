import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  getAlbum,
  getArtist,
  getPlaylistTracks,
  getRelatedTracks,
  searchAll,
  searchKind,
  searchYouTubeMusic,
} from './ytmusic';
import type { SearchKind } from '../src/types';
import { fetchLyrics } from './lyrics';
import { HiddenYTMusicPlayer } from './player';
import { DiscordRPCClient } from './discord';
import { AppUpdater } from './updater';
import { AccountManager } from './account';
import { LocalFiles } from './localFiles';
import { createSpotify } from '../src/core/spotify';

let mainWindow: BrowserWindow | null = null;
let staticServer: http.Server | null = null;
let ytPlayer: HiddenYTMusicPlayer | null = null;
const discordRpc = new DiscordRPCClient();
let updater: AppUpdater | null = null;
let account: AccountManager | null = null;

// Ensure only one Margin instance runs at a time (prevents cache/quota DB lock errors)
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

/**
 * The renderer's localStorage (liked songs, playlists, history, settings) is
 * keyed by origin, port included. A random port gave every launch a new origin
 * and an empty library, so serve on a fixed port, with a few fixed fallbacks.
 */
const RENDERER_PORTS = [41717, 41718, 41719, 41720];

async function startStaticServer(distDir: string): Promise<string> {
  for (const port of RENDERER_PORTS) {
    try {
      return await listenStatic(distDir, port);
    } catch (err) {
      console.warn(`[app] port ${port} unavailable`, (err as Error).message);
    }
  }
  return listenStatic(distDir, 0);
}

function listenStatic(distDir: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(distDir, safePath === '/' ? 'index.html' : safePath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        staticServer = server;
        resolve(`http://127.0.0.1:${addr.port}`);
      } else {
        reject(new Error('Failed to start static server'));
      }
    });
  });
}

async function createWindow() {
  // dist/logo.png ships in the packaged app; public/ does not
  const iconPath = path.join(__dirname, '../dist/logo.png');
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#09090d',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  mainWindow.webContents.on('console-message', (_event, level, message) => {
    if (level >= 1 || message.startsWith('[YT]')) {
      console.log(`[renderer:${level}] ${message}`);
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const appUrl = await startStaticServer(path.join(__dirname, '../dist'));
    console.log(`[app] serving renderer at ${appUrl}`);
    await mainWindow.loadURL(appUrl);
  }

  // Links that open a new window (target=_blank) go to the user's browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    // The hidden YouTube Music window keeps 'window-all-closed' from firing,
    // so closing the main window has to shut the whole app down itself.
    void shutdown();
  });
}

app.whenReady().then(() => {
  // Allow autoplay without requiring extra gestures inside the hidden player window
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

  // Lightweight ad/tracking network filter (do NOT cancel /ptracking or /ad_break
  // or YouTube Music cuts the audio buffer at exactly 60s)
  const adUrlPatterns = [
    '*://*.doubleclick.net/*',
    '*://*.googlesyndication.com/*',
    '*://*.googleadservices.com/*',
    '*://adservice.google.com/*',
    '*://adservice.google.fr/*',
    '*://*.youtube.com/pagead/*',
    '*://*.youtube.com/api/stats/ads*',
    '*://music.youtube.com/pagead/*',
    '*://music.youtube.com/api/stats/ads*',
  ];
  session.defaultSession.webRequest.onBeforeRequest({ urls: adUrlPatterns }, (_details, callback) => {
    callback({ cancel: true });
  });

  // Log any failed audio stream chunk requests to pinpoint 60s stalls
  session.defaultSession.webRequest.onCompleted(
    { urls: ['*://*.googlevideo.com/*', '*://music.youtube.com/youtubei/*'] },
    (details) => {
      if (details.statusCode >= 400) {
        console.log(`[net-err] ${details.statusCode} ${details.url.slice(0, 120)}`);
      }
    }
  );

  const lyricsCacheDir = path.join(app.getPath('userData'), 'lyrics-cache');

  ytPlayer = new HiddenYTMusicPlayer(
    (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('player:state', state);
      }
    },
    (key) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('media:key', key);
      }
    }
  );

  ipcMain.handle('music:search', (_event, query: string) => searchYouTubeMusic(query));
  ipcMain.handle('music:stream', async () => ({ url: '', contentType: '' }));
  ipcMain.handle('music:related', (_event, videoId: string) => getRelatedTracks(videoId));
  ipcMain.handle('music:artist', (_event, ref: { id?: string; name: string }) =>
    getArtist({ id: ref?.id ? String(ref.id) : undefined, name: String(ref?.name ?? '') })
  );
  ipcMain.handle('music:album', (_event, browseId: string) => getAlbum(String(browseId)));
  ipcMain.handle('music:playlist', (_event, browseId: string) => getPlaylistTracks(String(browseId)));
  ipcMain.handle('music:searchAll', (_event, query: string) => searchAll(String(query ?? '')));
  const KINDS: SearchKind[] = ['songs', 'videos', 'artists', 'albums', 'playlists', 'podcasts', 'episodes'];
  ipcMain.handle('music:searchKind', (_event, kind: SearchKind, query: string, next?: string) => {
    if (!KINDS.includes(kind)) throw new Error('Unknown search category');
    return searchKind(kind, String(query ?? ''), typeof next === 'string' ? next : undefined);
  });
  // Share one in-flight lyrics request between a prefetch and the real request
  const lyricsInflight = new Map<string, ReturnType<typeof fetchLyrics>>();
  const getLyrics = (track: Parameters<typeof fetchLyrics>[0]) => {
    const key = `${track.title}|${track.artist}`.toLowerCase();
    const pending = lyricsInflight.get(key);
    if (pending) return pending;
    const p = fetchLyrics(track, lyricsCacheDir).finally(() => lyricsInflight.delete(key));
    lyricsInflight.set(key, p);
    return p;
  };

  ipcMain.handle('lyrics:get', (_event, track) => getLyrics(track));
  // Warm the lyrics disk cache and the radio cache for the track that will likely play next
  ipcMain.on('music:prefetch', (_event, track) => {
    if (!track?.videoId) return;
    getLyrics(track).catch(() => {});
    getRelatedTracks(track.videoId).catch(() => {});
  });

  ipcMain.handle('player:load', (_event, videoId: string) => ytPlayer?.load(videoId));
  ipcMain.handle('player:play', () => ytPlayer?.play());
  ipcMain.handle('player:pause', () => ytPlayer?.pause());
  ipcMain.handle('player:seek', (_event, seconds: number) => ytPlayer?.seekTo(seconds));
  ipcMain.on('player:volume', (_event, volume: number) => ytPlayer?.setVolume(volume));
  ipcMain.on('player:muted', (_event, muted: boolean) => ytPlayer?.setMuted(muted));
  ipcMain.on('player:effects', (_event, fx) => ytPlayer?.setEffects(fx));

  ipcMain.on('discord:configure', (_event, enabled: boolean, clientId: string) =>
    discordRpc.configure(enabled, clientId)
  );
  ipcMain.on('discord:update', (_event, payload) => discordRpc.update(payload));
  ipcMain.on('discord:clear', () => discordRpc.clear());
  ipcMain.handle('discord:status', () => discordRpc.getStatus());

  updater = new AppUpdater(() => mainWindow);
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:loginItem:get', () => app.getLoginItemSettings().openAtLogin);
  ipcMain.handle('app:loginItem:set', (_event, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle('update:status', () => updater?.getStatus());
  ipcMain.handle('update:check', () => updater?.check());
  ipcMain.on('update:install', () => updater?.installNow());
  ipcMain.on('update:notes', (_event, version: string) => {
    // Only ever open this repository's release pages
    const safe = String(version).replace(/[^0-9A-Za-z.\-]/g, '');
    shell.openExternal(`https://github.com/marginplayer/margin/releases/tag/v${safe}`);
  });

  // Import from Spotify: reads the public page of a playlist (see src/core/spotify.ts)
  const spotify = createSpotify(fetch);
  ipcMain.handle('spotify:read', (_event, link: string) => spotify.read(String(link)));

  // Your own audio files, played offline
  const localFiles = new LocalFiles((lib) => mainWindow?.webContents.send('local:changed', lib));
  const localReady = localFiles.start();
  ipcMain.handle('local:library', async () => {
    await localReady;
    return localFiles.library();
  });
  ipcMain.handle('local:addFolder', async () => {
    await localReady;
    return localFiles.addFolder(mainWindow);
  });
  ipcMain.handle('local:removeFolder', async (_event, folder: string) => {
    await localReady;
    return localFiles.removeFolder(String(folder));
  });
  ipcMain.handle('local:rescan', async () => {
    await localReady;
    return localFiles.rescan();
  });
  // pick up files added or removed while Margin was closed
  localReady.then(() => setTimeout(() => localFiles.rescan().catch(() => {}), 6000));

  // Optional Discord account
  account = new AccountManager((state) => mainWindow?.webContents.send('account:changed', state));
  ipcMain.handle('account:get', () => account?.getState() ?? { signedIn: false });
  ipcMain.handle('account:login', async () => {
    const state = await account!.login();
    // the browser took focus for the Discord page: bring Margin back
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    return state;
  });
  ipcMain.on('account:cancel', () => account?.cancelLogin());
  ipcMain.on('account:logout', () => account?.logout());
  ipcMain.handle('account:library:pull', () => account!.pullLibrary());
  ipcMain.handle('account:library:push', (_event, library: unknown, version: number) =>
    account!.pushLibrary(library, version)
  );
  ipcMain.handle('account:delete', () => account!.deleteAccount());
  ipcMain.on('account:nowPlaying', (_event, payload: unknown) => {
    account?.setNowPlaying(payload).catch(() => {});
  });
  ipcMain.on('account:stopSharing', () => {
    account?.stopSharing().catch(() => {});
  });
  setTimeout(() => account?.refresh(), 4000);

  ipcMain.on('window:minimize', () => mainWindow?.minimize());
  ipcMain.on('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);

  createWindow().then(() => {
    // Boot YouTube Music in the background once the UI is visible, so the first track starts fast
    setTimeout(() => ytPlayer?.warmUp().catch(() => {}), 600);
    updater?.start();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let shuttingDown = false;

/** Stop the music, clear the Discord presence, then quit. */
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  ytPlayer?.destroy();
  ytPlayer = null;
  await discordRpc.shutdown().catch(() => {});
  staticServer?.close();
  app.quit();
}

app.on('window-all-closed', () => {
  void shutdown();
});
