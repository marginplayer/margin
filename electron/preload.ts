import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountState,
  DiscordPresencePayload,
  LocalLibrary,
  MarginAPI,
  MediaKey,
  PlayerState,
  UpdateStatus,
} from '../src/types';

const api: MarginAPI = {
  searchMusic: (query) => ipcRenderer.invoke('music:search', query),
  getStreamUrl: (videoId) => ipcRenderer.invoke('music:stream', videoId),
  getLyrics: (track) => ipcRenderer.invoke('lyrics:get', track),
  getRelatedTracks: (videoId) => ipcRenderer.invoke('music:related', videoId),
  getArtist: (ref) => ipcRenderer.invoke('music:artist', ref),
  getAlbum: (browseId) => ipcRenderer.invoke('music:album', browseId),
  getPlaylistTracks: (browseId) => ipcRenderer.invoke('music:playlist', browseId),
  searchAll: (query) => ipcRenderer.invoke('music:searchAll', query),
  searchKind: (kind, query, next) => ipcRenderer.invoke('music:searchKind', kind, query, next),
  prefetchTrack: (track) => ipcRenderer.send('music:prefetch', track),
  playerLoad: (videoId) => ipcRenderer.invoke('player:load', videoId),
  spotifyRead: (link) => ipcRenderer.invoke('spotify:read', link),
  localLibrary: () => ipcRenderer.invoke('local:library'),
  localAddFolder: () => ipcRenderer.invoke('local:addFolder'),
  localRemoveFolder: (folder) => ipcRenderer.invoke('local:removeFolder', folder),
  localRescan: () => ipcRenderer.invoke('local:rescan'),
  onLocalLibrary: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, lib: LocalLibrary) => callback(lib);
    ipcRenderer.on('local:changed', listener);
    return () => ipcRenderer.removeListener('local:changed', listener);
  },
  playerPlay: () => ipcRenderer.invoke('player:play'),
  playerPause: () => ipcRenderer.invoke('player:pause'),
  playerSeek: (seconds) => ipcRenderer.invoke('player:seek', seconds),
  playerSetVolume: (volume) => ipcRenderer.send('player:volume', volume),
  playerSetMuted: (muted) => ipcRenderer.send('player:muted', muted),
  playerSetEffects: (fx) => ipcRenderer.send('player:effects', fx),
  onPlayerState: (callback: (state: PlayerState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: PlayerState) => callback(state);
    ipcRenderer.on('player:state', listener);
    return () => ipcRenderer.removeListener('player:state', listener);
  },
  onMediaKey: (callback: (key: MediaKey) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, key: MediaKey) => callback(key);
    ipcRenderer.on('media:key', listener);
    return () => ipcRenderer.removeListener('media:key', listener);
  },
  discordConfigure: (enabled: boolean, clientId: string) =>
    ipcRenderer.send('discord:configure', enabled, clientId),
  discordUpdate: (payload: DiscordPresencePayload | null) =>
    ipcRenderer.send('discord:update', payload),
  discordClear: () => ipcRenderer.send('discord:clear'),
  discordStatus: () => ipcRenderer.invoke('discord:status'),
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  getLaunchAtLogin: () => ipcRenderer.invoke('app:loginItem:get'),
  setLaunchAtLogin: (enabled) => ipcRenderer.invoke('app:loginItem:set', enabled),
  getUpdateStatus: () => ipcRenderer.invoke('update:status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  openReleaseNotes: (version) => ipcRenderer.send('update:notes', version),
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => callback(status);
    ipcRenderer.on('update:status', listener);
    return () => ipcRenderer.removeListener('update:status', listener);
  },
  getAccount: () => ipcRenderer.invoke('account:get'),
  accountLogin: () => ipcRenderer.invoke('account:login'),
  accountCancelLogin: () => ipcRenderer.send('account:cancel'),
  accountLogout: () => ipcRenderer.send('account:logout'),
  pullLibrary: () => ipcRenderer.invoke('account:library:pull'),
  pushLibrary: (library, version) => ipcRenderer.invoke('account:library:push', library, version),
  deleteAccount: () => ipcRenderer.invoke('account:delete'),
  shareNowPlaying: (payload) => ipcRenderer.send('account:nowPlaying', payload),
  stopSharingNowPlaying: () => ipcRenderer.send('account:stopSharing'),
  onAccountChanged: (callback: (state: AccountState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: AccountState) => callback(state);
    ipcRenderer.on('account:changed', listener);
    return () => ipcRenderer.removeListener('account:changed', listener);
  },
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximize: () => ipcRenderer.send('window:maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized'),
};

// The page copies it to window.marginAPI (src/main.tsx), which it can then
// extend (local files: src/localPlayback.ts); exposed objects are read-only.
contextBridge.exposeInMainWorld('__marginElectron', api);
