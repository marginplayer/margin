export interface Track {
  videoId: string;
  title: string;
  artist: string;
  /** YouTube Music channel (UC…) of the first artist, when known */
  artistId?: string;
  /** a podcast episode: `artist` is the podcast's name, not an artist */
  episode?: boolean;
  album?: string;
  duration: number; // in seconds
  durationText: string;
  thumbnail: string;
  thumbnailHd: string;
}

export interface LyricWord {
  time: number; // seconds
  text: string;
}

export interface LyricLine {
  time: number; // seconds
  text: string;
  words?: LyricWord[];
}

export interface LyricsResult {
  synced: boolean;
  source: string;
  lines: LyricLine[];
  plainLyrics?: string;
  offset?: number;
}

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'dev' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

export type MediaKey = 'playpause' | 'next' | 'prev';
export type RepeatMode = 'off' | 'all' | 'one';
export type AccentTheme = 'rose' | 'flame' | 'violet' | 'sage' | 'mono' | 'ice' | 'sand';

export interface PlayStats {
  [videoId: string]: {
    track: Track;
    count: number;
    lastPlayed: number;
    /** plays per calendar year ("2026": 12), counted since Rewind was added */
    years?: Record<string, number>;
  };
}

/** An album or single on an artist page (src/core/ytmusic.ts) */
export interface AlbumRef {
  browseId: string;
  title: string;
  /** "2025", "Single • 2026"… */
  subtitle: string;
  thumbnail: string;
}

export interface ArtistRef {
  id: string;
  name: string;
  thumbnail: string;
  subtitle?: string;
}

export interface ArtistPage {
  id: string;
  name: string;
  /** "57 M monthly listeners", as YouTube Music says it */
  listeners?: string;
  description?: string;
  /** wide picture for the top of the page */
  banner: string;
  topSongs: Track[];
  /** the full list of top songs (a YouTube Music playlist) */
  topSongsId?: string;
  albums: AlbumRef[];
  singles: AlbumRef[];
  related: ArtistRef[];
}

export interface AlbumPage {
  browseId: string;
  title: string;
  /** "Album • 2025" */
  subtitle: string;
  artist: string;
  artistId?: string;
  thumbnail: string;
  tracks: Track[];
}

/** The categories of the search screen */
export type SearchKind = 'songs' | 'videos' | 'artists' | 'albums' | 'playlists' | 'podcasts' | 'episodes';

/** An artist, album, playlist or podcast found by a search */
export interface SearchItem {
  kind: 'artist' | 'album' | 'playlist' | 'podcast';
  id: string;
  title: string;
  /** "72.2M monthly audience", "Daft Punk • 2013"… */
  subtitle: string;
  thumbnail: string;
}

/** One page of one category; `next` loads the following page */
export interface SearchResults {
  tracks: Track[];
  items: SearchItem[];
  next?: string;
}

/** The first page of every category at once */
export interface SearchOverview {
  query: string;
  /** what the search most likely means: an artist, or a song */
  top?: { item?: SearchItem; track?: Track };
  songs: SearchResults;
  videos: SearchResults;
  artists: SearchResults;
  albums: SearchResults;
  playlists: SearchResults;
  podcasts: SearchResults;
  episodes: SearchResults;
}

/** A song of a Spotify playlist (src/core/spotify.ts) */
export interface SpotifyTrack {
  title: string;
  artists: string[];
  durationMs: number;
}

export interface SpotifyList {
  kind: 'playlist' | 'album' | 'track';
  name: string;
  owner?: string;
  cover: string;
  tracks: SpotifyTrack[];
  /** Spotify's page shows at most 100 songs: the playlist may have more */
  maybeMore: boolean;
}

/** The user's own audio files (electron/localFiles.ts) */
export interface LocalLibrary {
  folders: string[];
  /** videoId `local:<hash>`; thumbnail is a URL of the local file server, or '' */
  tracks: Track[];
  /** the file server: a track plays from `${mediaBase}/track/<hash>` */
  mediaBase: string;
  /** set while a scan is still going */
  scanning?: boolean;
}

export interface PlayerState {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isBuffering: boolean;
  ended: boolean;
}

export interface DiscordPresencePayload {
  title: string;
  artist: string;
  album?: string;
  thumbnail?: string;
  videoId: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
}

/** Discord profile of the signed-in user (optional account). */
export interface AccountProfile {
  id: string;
  username: string;
  /** Display name, falls back to the username */
  name: string;
  avatarUrl: string;
}

export type AccountState = { signedIn: false } | { signedIn: true; profile: AccountProfile };

export interface MarginAPI {
  searchMusic: (query: string) => Promise<Track[]>;
  getStreamUrl: (videoId: string) => Promise<{ url: string; contentType: string }>;
  getLyrics: (track: { videoId?: string; title: string; artist: string; album?: string; duration: number }) => Promise<LyricsResult>;
  getRelatedTracks: (videoId: string) => Promise<Track[]>;
  /** Warm caches (lyrics, related) for a track that is likely to play next. */
  prefetchTrack: (track: { videoId: string; title: string; artist: string; album?: string; duration: number }) => void;
  playerLoad: (videoId: string) => Promise<void>;
  playerPlay: () => Promise<void>;
  playerPause: () => Promise<void>;
  playerSeek: (seconds: number) => Promise<void>;
  playerSetVolume: (volume: number) => void;
  playerSetMuted: (muted: boolean) => void;
  /** Sound effects applied to the playing song (bass, speed, reverb, 8D). */
  playerSetEffects: (fx: AudioEffects) => void;
  onPlayerState: (callback: (state: PlayerState) => void) => () => void;
  /** Hardware media keys (play/pause, next, previous) forwarded from the main process. */
  onMediaKey: (callback: (key: MediaKey) => void) => () => void;
  discordConfigure: (enabled: boolean, clientId: string) => void;
  discordUpdate: (payload: DiscordPresencePayload | null) => void;
  discordClear: () => void;
  discordStatus: () => Promise<{ connected: boolean; enabled: boolean }>;
  getAppVersion: () => Promise<string>;
  /** Start Margin when Windows starts. */
  getLaunchAtLogin: () => Promise<boolean>;
  setLaunchAtLogin: (enabled: boolean) => Promise<boolean>;
  getUpdateStatus: () => Promise<UpdateStatus>;
  checkForUpdates: () => Promise<UpdateStatus>;
  installUpdate: () => void;
  /** Opens the GitHub release page of a version in the default browser. */
  openReleaseNotes: (version: string) => void;
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void;
  getAccount: () => Promise<AccountState>;
  /** Opens Discord in the browser; resolves once signed in, rejects if cancelled or timed out. */
  accountLogin: () => Promise<AccountState>;
  accountCancelLogin: () => void;
  accountLogout: () => void;
  /** Library saved online for the signed-in user (version 0 = none yet). */
  pullLibrary: () => Promise<{ library: unknown; version: number }>;
  /** Saves the library if `version` is still current; `ok: false` means someone else wrote first. */
  pushLibrary: (library: unknown, version: number) => Promise<{ ok: boolean; version: number }>;
  /** Deletes the online library and signs out. Local data stays on this computer. */
  deleteAccount: () => Promise<void>;
  /** Public "Now Playing" card (only when the user turned sharing on). */
  shareNowPlaying: (payload: NowPlayingPayload) => void;
  stopSharingNowPlaying: () => void;
  onAccountChanged: (callback: (state: AccountState) => void) => () => void;
  /** Artist pages (YouTube Music): by channel id, or by name when the id isn't known */
  getArtist?: (ref: { id?: string; name: string }) => Promise<ArtistPage>;
  getAlbum?: (browseId: string) => Promise<AlbumPage>;
  /** songs of a YouTube Music playlist (an artist's full list of top songs) */
  getPlaylistTracks?: (browseId: string) => Promise<Track[]>;
  /** every category of a search, first page of each */
  searchAll?: (query: string) => Promise<SearchOverview>;
  /** one category, a page at a time (`next` from the previous page) */
  searchKind?: (kind: SearchKind, query: string, next?: string) => Promise<SearchResults>;
  /** Reads a public Spotify playlist, album or song link (to import it) */
  spotifyRead?: (link: string) => Promise<SpotifyList>;
  /** Your own audio files */
  /** true on the phones: the native side plays `local:` tracks itself */
  localNative?: boolean;
  localLibrary?: () => Promise<LocalLibrary>;
  localAddFolder?: () => Promise<LocalLibrary>;
  localRemoveFolder?: (folder: string) => Promise<LocalLibrary>;
  localRescan?: () => Promise<LocalLibrary>;
  onLocalLibrary?: (callback: (lib: LocalLibrary) => void) => () => void;
  windowMinimize: () => void;
  windowMaximize: () => void;
  windowClose: () => void;
  windowIsMaximized: () => Promise<boolean>;
  /**
   * iPhone only: the current song and the ones coming after it, so the app can
   * keep the music going (and fill the lock screen) while the phone is locked.
   */
  nativeQueue?: (current: Track | null, upNext: Track[], repeatOne: boolean) => void;
  /** iPhone only: the app moved on to this song by itself while the phone was locked. */
  onNativeAdvance?: (callback: (videoId: string) => void) => () => void;
}

declare global {
  interface Window {
    marginAPI: MarginAPI;
  }
}

/** Sound effects, applied live in the player. */
export interface AudioEffects {
  /** Bass boost, 0 (off) to 100 (ultra) */
  bass: number;
  /** Playback speed, 0.7 to 1.3 (1 = normal) */
  speed: number;
  /** Keep the original pitch when the speed changes (off = slowed / nightcore sound) */
  keepPitch: boolean;
  /** Reverb amount, 0 to 100 */
  reverb: number;
  /** Sound slowly turning around your head */
  eightD: boolean;
}

export const NEUTRAL_EFFECTS: AudioEffects = { bass: 0, speed: 1, keepPitch: false, reverb: 0, eightD: false };

export interface NowPlayingPayload {
  track: { videoId: string; title: string; artist: string; album?: string; thumbnail?: string; duration: number } | null;
  isPlaying: boolean;
  position: number;
}
