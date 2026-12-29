import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Music2, Trash2, X } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { Sidebar, type AppView, type Playlist } from './components/Sidebar';
import { yearsSoFar } from './rewind';
import { RewindView } from './components/RewindView';
import { LocalFolders } from './components/LocalFolders';
import { SpotifyImportView } from './components/SpotifyImportView';
import { AlbumView, ArtistView, type MusicPageProps } from './components/ArtistView';
import { NavProvider, type Nav } from './nav';
import type { ArtistRef, SearchOverview } from './types';
import { isLocalId } from './localPlayback';
import type { LocalLibrary } from './types';
import { HomeView } from './components/HomeView';
import { SearchPanel } from './components/SearchPanel';
import { PlaylistsView } from './components/PlaylistsView';
import { SettingsView, type AppSettings } from './components/SettingsView';
import { LyricsView } from './components/LyricsView';
import { PlayerBar } from './components/PlayerBar';
import { UpdatePrompt } from './components/UpdatePrompt';
import { extractDominantColor } from './utils/color';
import { QueueActionsContext, type QueueActions } from './queueActions';
import type { Library } from './librarySync';
import { useLibrarySync } from './useLibrarySync';
import { useAccount } from './useAccount';
import type { SleepTimer } from './components/SleepTimerMenu';
import { NEUTRAL_EFFECTS, type LyricsResult, type PlayStats, type RepeatMode, type Track } from './types';
import { Artwork } from './components/Artwork';
import { artistKey, loadTaste, recordLike, recordListen, saveTaste, seedTaste } from './taste';
import { newRadioState, noteRadioSignal, refillRadio, startRadio, type RadioState } from './radio';

const KEYS = {
  recent: 'margin_recent_v1',
  liked: 'margin_liked_v1',
  playlists: 'margin_playlists_v1',
  settings: 'margin_settings_v1',
  stats: 'margin_stats_v1',
  artists: 'margin_artists_v1',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  accent: 'rose',
  lyricsSize: 'normal',
  showBackdrop: true,
  autoplayRadio: true,
  discordRpc: true,
  interfaceScale: 'normal',
  reduceMotion: false,
  openLyricsOnPlay: true,
  notifyOnTrack: false,
  privateSession: false,
  discordHideDetails: false,
  homeSuggestions: true,
  audioFx: NEUTRAL_EFFECTS,
  shareNowPlaying: false,
};

const fetchRelated = (videoId: string) => window.marginAPI.getRelatedTracks(videoId);

export function App() {
  const endedHandledRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const [view, setView] = useState<AppView>({ type: 'home' });
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [overview, setOverview] = useState<SearchOverview | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const [recentTracks, setRecentTracks] = useState<Track[]>(() => readStorage(KEYS.recent, []));
  const [likedTracks, setLikedTracks] = useState<Track[]>(() => readStorage(KEYS.liked, []));
  const [playlists, setPlaylists] = useState<Playlist[]>(() => readStorage(KEYS.playlists, []));
  // artists you follow (artist pages)
  const [followedArtists, setFollowedArtists] = useState<ArtistRef[]>(() => readStorage(KEYS.artists, []));
  useEffect(() => {
    try {
      localStorage.setItem(KEYS.artists, JSON.stringify(followedArtists));
    } catch {
      // storage full: kept for this session
    }
  }, [followedArtists]);
  const [playStats, setPlayStats] = useState<PlayStats>(() => readStorage(KEYS.stats, {}));
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = readStorage<Partial<AppSettings>>(KEYS.settings, {});
    // The 2026 redesign moved the default accent from sage to rose: move people
    // who never picked an accent along with it, once.
    try {
      if (!localStorage.getItem('margin_design_v2')) {
        if (saved.accent === 'sage') {
          saved.accent = 'rose';
          localStorage.setItem(KEYS.settings, JSON.stringify({ ...DEFAULT_SETTINGS, ...saved }));
        }
        localStorage.setItem('margin_design_v2', '1');
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS, ...saved, audioFx: { ...NEUTRAL_EFFECTS, ...(saved.audioFx ?? {}) } };
  });

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // What Margin learns about your taste, and the adaptive radio built on it
  const tasteRef = useRef(loadTaste());
  const radioRef = useRef<{ active: boolean; state: RadioState; refilling: boolean; skipStreak: number }>({
    active: false,
    state: newRadioState(),
    refilling: false,
    skipStreak: 0,
  });
  const [radioOn, setRadioOn] = useState(false);
  useEffect(() => {
    seedTaste(tasteRef.current, likedTracks, Object.values(playStats));
    saveTaste(tasteRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const listenRef = useRef<{ track: Track | null; heard: number; duration: number }>({
    track: null,
    heard: 0,
    duration: 0,
  });

  const [queue, setQueue] = useState<Track[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);

  // Your own audio files (desktop): the library and the folder actions
  const hasLocal = Boolean(window.marginAPI.localLibrary);
  const [localLib, setLocalLib] = useState<LocalLibrary | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  useEffect(() => {
    const api = window.marginAPI;
    if (!api.localLibrary) return;
    api.localLibrary().then(setLocalLib).catch(() => {});
    return api.onLocalLibrary?.(setLocalLib);
  }, []);
  const localAction = (run: () => Promise<LocalLibrary> | undefined) => {
    const p = run();
    if (!p) return;
    setLocalBusy(true);
    p.then(setLocalLib)
      .catch(() => {})
      .finally(() => setLocalBusy(false));
  };
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsOffset, setLyricsOffset] = useState(0);
  const [sleepTimer, setSleepTimer] = useState<SleepTimer>(null);
  const sleepTimerRef = useRef<SleepTimer>(null);
  sleepTimerRef.current = sleepTimer;

  const likedIds = useMemo(() => new Set(likedTracks.map((t) => t.videoId)), [likedTracks]);

  // Automatic smart playlist: On Repeat (most played tracks)
  const onRepeatTracks = useMemo(() => {
    return Object.values(playStats)
      .sort((a, b) => b.count - a.count || b.lastPlayed - a.lastPlayed)
      .slice(0, 25)
      .map((entry) => entry.track);
  }, [playStats]);

  // Automatic smart playlist: Your Mix (blend of liked + on repeat + recent, deduplicated)
  const yourMixTracks = useMemo(() => {
    const seen = new Set<string>();
    const combined: Track[] = [];
    for (const t of [...onRepeatTracks.slice(0, 10), ...likedTracks, ...recentTracks]) {
      if (!seen.has(t.videoId)) {
        seen.add(t.videoId);
        combined.push(t);
      }
    }
    return combined.slice(0, 30);
  }, [onRepeatTracks, likedTracks, recentTracks]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2200);
  }, []);

  // Apply theme & accent tokens to root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.setAttribute('data-accent', settings.accent);
    document.documentElement.setAttribute('data-motion', settings.reduceMotion ? 'reduced' : 'full');
    // (on a phone, always normal: zoom breaks the fixed bars of the phone layout)
    const phone = document.documentElement.classList.contains('ios');
    const zoom = phone ? '1' : settings.interfaceScale === 'small' ? '0.9' : settings.interfaceScale === 'large' ? '1.12' : '1';
    (document.getElementById('root') as HTMLElement | null)?.style.setProperty('zoom', zoom);
    try {
      localStorage.setItem(KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(KEYS.liked, JSON.stringify(likedTracks));
    } catch {
      // ignore
    }
  }, [likedTracks]);

  useEffect(() => {
    try {
      localStorage.setItem(KEYS.playlists, JSON.stringify(playlists));
    } catch {
      // ignore
    }
  }, [playlists]);

  useEffect(() => {
    try {
      localStorage.setItem(KEYS.stats, JSON.stringify(playStats));
    } catch {
      // ignore
    }
  }, [playStats]);

  // Sync the library with the optional Discord account
  const { account } = useAccount();
  const library = useMemo<Library>(
    () => ({ v: 1, liked: likedTracks, playlists, recent: recentTracks, stats: playStats }),
    [likedTracks, playlists, recentTracks, playStats]
  );
  const applyLibrary = useCallback((lib: Library) => {
    setLikedTracks(lib.liked);
    setPlaylists(lib.playlists);
    setRecentTracks(lib.recent);
    setPlayStats(lib.stats);
    try {
      localStorage.setItem(KEYS.recent, JSON.stringify(lib.recent));
    } catch {
      // ignore
    }
  }, []);
  useLibrarySync(library, applyLibrary, account.signedIn ? account.profile.id : null);

  // Configure Discord Rich Presence (uses Margin's locked official Client ID)
  useEffect(() => {
    window.marginAPI.discordConfigure(settings.discordRpc, '');
  }, [settings.discordRpc]);

  // Push presence updates on track change, play/pause, duration load, or seek jump
  const lastRpcSyncRef = useRef<{ videoId: string; isPlaying: boolean; sentAt: number; pos: number } | null>(null);
  // loading the next song isn't a pause: don't flash "(Paused)" on Discord
  const rpcPlaying = isPlaying || isBuffering;
  useEffect(() => {
    const isPlaying = rpcPlaying;
    if (!settings.discordRpc || !currentTrack) {
      window.marginAPI.discordClear();
      lastRpcSyncRef.current = null;
      return;
    }

    const now = Date.now();
    const prev = lastRpcSyncRef.current;
    const expectedPos = prev ? prev.pos + (prev.isPlaying ? (now - prev.sentAt) / 1000 : 0) : 0;
    const seekJumped = !prev || Math.abs(currentTime - expectedPos) > 2.5;
    const changed =
      !prev ||
      prev.videoId !== currentTrack.videoId ||
      prev.isPlaying !== isPlaying ||
      seekJumped;

    if (!changed) return;

    lastRpcSyncRef.current = {
      videoId: currentTrack.videoId,
      isPlaying,
      sentAt: now,
      pos: currentTime,
    };

    const hide = settings.discordHideDetails;
    window.marginAPI.discordUpdate({
      title: hide ? 'Listening to music' : currentTrack.title,
      artist: hide ? 'on Margin' : currentTrack.artist,
      album: hide ? undefined : currentTrack.album,
      // a local file's cover is only reachable from this computer
      thumbnail: hide || isLocalId(currentTrack.videoId) ? undefined : currentTrack.thumbnailHd || currentTrack.thumbnail,
      videoId: currentTrack.videoId,
      duration: duration > 0 ? duration : currentTrack.duration,
      currentTime,
      isPlaying,
    });
  }, [settings.discordRpc, settings.discordHideDetails, currentTrack, rpcPlaying, currentTime, duration]);

  // Public Now Playing card: report track changes, play/pause and seeks
  const shareOn = settings.shareNowPlaying && account.signedIn && !settings.privateSession;
  const lastShareRef = useRef<{ key: string; sentAt: number; pos: number; playing: boolean } | null>(null);
  useEffect(() => {
    if (!shareOn) return;
    const now = Date.now();
    const prev = lastShareRef.current;
    const key = `${currentTrack?.videoId ?? ''}|${rpcPlaying}`;
    const expected = prev ? prev.pos + (prev.playing ? (now - prev.sentAt) / 1000 : 0) : 0;
    const changed = !prev || prev.key !== key || Math.abs(currentTime - expected) > 5;
    if (!changed) return;
    lastShareRef.current = { key, sentAt: now, pos: currentTime, playing: rpcPlaying };
    window.marginAPI.shareNowPlaying({
      track: currentTrack
        ? {
            videoId: currentTrack.videoId,
            title: currentTrack.title,
            artist: currentTrack.artist,
            album: currentTrack.album,
            thumbnail: isLocalId(currentTrack.videoId) ? '' : currentTrack.thumbnailHd || currentTrack.thumbnail,
            duration: duration > 0 ? duration : currentTrack.duration,
          }
        : null,
      isPlaying: rpcPlaying,
      position: currentTime,
    });
  }, [shareOn, currentTrack, rpcPlaying, currentTime, duration]);
  // turning sharing off (or private session) removes the card's data from the server
  const sharedBeforeRef = useRef(false);
  useEffect(() => {
    if (shareOn) sharedBeforeRef.current = true;
    else if (sharedBeforeRef.current) {
      sharedBeforeRef.current = false;
      lastShareRef.current = null;
      window.marginAPI.stopSharingNowPlaying();
    }
  }, [shareOn]);

  // Song change notification while Margin is in the background
  useEffect(() => {
    if (!settings.notifyOnTrack || !currentTrack || document.hasFocus()) return;
    try {
      new Notification(currentTrack.title, {
        body: currentTrack.artist,
        icon: currentTrack.thumbnail,
        silent: true,
      });
    } catch {
      // notifications unavailable
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.videoId]);

  useEffect(() => {
    window.marginAPI.playerSetVolume(volume);
    window.marginAPI.playerSetMuted(isMuted);
  }, [volume, isMuted]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Sound effects follow the setting, live
  useEffect(() => {
    window.marginAPI.playerSetEffects(settings.audioFx);
  }, [settings.audioFx]);

  const toggleLike = useCallback(
    (track: Track) => {
      setLikedTracks((prev) => {
        const exists = prev.some((t) => t.videoId === track.videoId);
        showToast(exists ? 'Removed from Liked Songs' : 'Saved to Liked Songs');
        if (!settingsRef.current.privateSession) {
          recordLike(tasteRef.current, track, !exists);
          saveTaste(tasteRef.current);
          if (radioRef.current.active && !exists) noteRadioSignal(radioRef.current.state, track, 'like');
        }
        return exists ? prev.filter((t) => t.videoId !== track.videoId) : [track, ...prev];
      });
    },
    [showToast]
  );

  const createPlaylist = useCallback(
    (name: string) => {
      const id = `pl_${Date.now()}`;
      setPlaylists((prev) => [...prev, { id, name, tracks: [] }]);
      setView({ type: 'playlist', id });
      showToast(`Created "${name}"`);
    },
    [showToast]
  );

  /** Import from Spotify: a new playlist with the songs found */
  const createPlaylistFrom = useCallback(
    (name: string, tracks: Track[]) => {
      const id = `pl_${Date.now()}`;
      const seen = new Set<string>();
      const unique = tracks.filter((t) => !seen.has(t.videoId) && seen.add(t.videoId));
      setPlaylists((prev) => [...prev, { id, name, tracks: unique }]);
      setView({ type: 'playlist', id });
      showToast(`Created "${name}" (${unique.length} songs)`);
    },
    [showToast]
  );

  const createAndAddToPlaylist = useCallback(
    (name: string, track: Track) => {
      const id = `pl_${Date.now()}`;
      setPlaylists((prev) => [...prev, { id, name, tracks: [track] }]);
      showToast(`Added to "${name}"`);
    },
    [showToast]
  );

  const renamePlaylist = useCallback(
    (id: string, name: string) => {
      setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
      showToast(`Renamed to "${name}"`);
    },
    [showToast]
  );

  const deletePlaylist = useCallback(
    (id: string) => {
      setPlaylists((prev) => prev.filter((p) => p.id !== id));
      setView({ type: 'home' });
      showToast('Playlist deleted');
    },
    [showToast]
  );

  const addToPlaylist = useCallback(
    (playlistId: string, track: Track) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) return;
      if (target.tracks.some((t) => t.videoId === track.videoId)) {
        showToast(`Already in "${target.name}"`);
        return;
      }
      setPlaylists((prev) =>
        prev.map((p) => (p.id === playlistId ? { ...p, tracks: [...p.tracks, track] } : p))
      );
      showToast(`Added to "${target.name}"`);
    },
    [playlists, showToast]
  );

  const removeFromPlaylist = useCallback(
    (playlistId: string, videoId: string) => {
      setPlaylists((prev) =>
        prev.map((p) =>
          p.id === playlistId
            ? { ...p, tracks: p.tracks.filter((t) => t.videoId !== videoId) }
            : p
        )
      );
      showToast('Removed from playlist');
    },
    [showToast]
  );

  const recordPlay = useCallback((track: Track) => {
    if (settingsRef.current.privateSession) return;
    setRecentTracks((prev) => {
      const next = [track, ...prev.filter((t) => t.videoId !== track.videoId)].slice(0, 25);
      try {
        localStorage.setItem(KEYS.recent, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setPlayStats((prev) => {
      const existing = prev[track.videoId];
      const year = String(new Date().getFullYear());
      const years = { ...yearsSoFar(existing), [year]: (yearsSoFar(existing)[year] ?? 0) + 1 };
      return {
        ...prev,
        [track.videoId]: {
          track,
          count: (existing?.count ?? 0) + 1,
          lastPlayed: Date.now(),
          years,
        },
      };
    });
  }, []);

  const clearRecent = useCallback(() => {
    setRecentTracks([]);
    try {
      localStorage.removeItem(KEYS.recent);
    } catch {
      // ignore
    }
    showToast('History cleared');
  }, [showToast]);

  const handleSearch = useCallback(async (query: string) => {
    const q = query.trim();
    if (!q) return;
    setSearchQuery(q);
    setView({ type: 'search' });
    setIsSearching(true);
    setHasSearched(true);
    setErrorMsg(null);
    try {
      if (window.marginAPI.searchAll) {
        // every category at once; songs only if that fails
        try {
          const all = await window.marginAPI.searchAll(q);
          setOverview(all);
          setResults(all.songs.tracks);
          return;
        } catch (err) {
          console.warn('Full search failed, searching songs only:', err);
        }
      }
      setOverview(null);
      const tracks = await window.marginAPI.searchMusic(q);
      setResults(tracks);
    } catch (err) {
      console.error(err);
      setErrorMsg('Could not search YouTube Music right now.');
    } finally {
      setIsSearching(false);
    }
  }, []);

  /** Turns how long the last song was heard into a taste signal. */
  const finishListen = useCallback((next: Track) => {
    const { track, heard, duration } = listenRef.current;
    listenRef.current = { track: next, heard: 0, duration: next.duration || 0 };
    if (!track || track.videoId === next.videoId || settingsRef.current.privateSession) return;
    const signal = recordListen(tasteRef.current, track, heard, duration);
    saveTaste(tasteRef.current);
    const radio = radioRef.current;
    if (!radio.active) return;
    noteRadioSignal(radio.state, track, signal);
    if (signal === 'skip') {
      radio.skipStreak += 1;
      // react right away, like a feed: drop what's queued from that artist,
      // and after two skips in a row drop the rest so a fresh batch comes in
      const skipped = artistKey(track);
      setQueue((prev) => {
        const idx = prev.findIndex((t) => t.videoId === next.videoId);
        if (idx < 0) return prev;
        const upcoming = prev.slice(idx + 1).filter((t) => artistKey(t) !== skipped);
        return [...prev.slice(0, idx + 1), ...(radio.skipStreak >= 2 ? upcoming.slice(0, 1) : upcoming)];
      });
    } else if (signal === 'play') {
      radio.skipStreak = 0;
    }
  }, []);

  const stopRadio = useCallback(() => {
    radioRef.current = { active: false, state: newRadioState(), refilling: false, skipStreak: 0 };
    setRadioOn(false);
  }, []);

  const playTrack = useCallback(
    async (track: Track, list?: Track[], opts?: { radio?: boolean }) => {
      finishListen(track);
      if (list && !opts?.radio) stopRadio();
      setErrorMsg(null);
      setCurrentTrack(track);
      if (settingsRef.current.openLyricsOnPlay) setView({ type: 'lyrics' });
      setIsBuffering(true);
      setCurrentTime(0);
      setDuration(track.duration || 0);
      setLyrics(null);
      setLyricsLoading(true);
      setLyricsOffset(0);
      recordPlay(track);

      if (list && list.length > 0) {
        setQueue(list);
      }

      extractDominantColor(track.thumbnailHd || track.thumbnail)
        .then(([r, g, b]) => {
          document.documentElement.style.setProperty('--ambient-rgb', `${r}, ${g}, ${b}`);
        })
        .catch(() => {});

      window.marginAPI
        .getLyrics({
          videoId: track.videoId,
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
        })
        .then(setLyrics)
        .catch(() => setLyrics({ synced: false, source: 'none', lines: [] }))
        .finally(() => setLyricsLoading(false));

      endedHandledRef.current = false;
      window.marginAPI.playerLoad(track.videoId).catch((err) => {
        console.error('Player load error:', err);
        setIsBuffering(false);
        setErrorMsg('Unable to load this track.');
      });

      if (settings.autoplayRadio && list && list.length <= 1 && !opts?.radio) {
        // a single song: keep going with a radio grown from it
        const state = newRadioState();
        state.seen.add(track.videoId);
        state.good.push(track);
        const radio = { active: true, state, refilling: true, skipStreak: 0 };
        radioRef.current = radio;
        setRadioOn(true);
        refillRadio(tasteRef.current, state, track, fetchRelated)
          .then((batch) => {
            if (radioRef.current === radio && batch.length > 0) {
              setQueue((prev) => (prev.length <= 1 ? [track, ...batch] : prev));
            }
          })
          .finally(() => {
            radio.refilling = false;
          });
      }
    },
    [recordPlay, settings.autoplayRadio, finishListen, stopRadio]
  );

  /** Margin Radio: an endless mix that learns from what you play and skip. */
  const startMarginRadio = useCallback(async () => {
    const state = newRadioState();
    const radio = { active: true, state, refilling: true, skipStreak: 0 };
    radioRef.current = radio;
    setRadioOn(true);
    setShuffle(false);
    showToast('Tuning Margin Radio to you…');
    try {
      const fallback = [...likedTracks, ...recentTracks].slice(0, 20);
      let batch = await startRadio(tasteRef.current, state, fallback, fetchRelated);
      if (batch.length === 0) {
        const seeds = await window.marginAPI.searchMusic('top hits this week').catch(() => [] as Track[]);
        batch = await startRadio(tasteRef.current, state, seeds.slice(0, 8), fetchRelated);
      }
      if (radioRef.current !== radio) return;
      if (batch.length > 0) playTrack(batch[0], batch, { radio: true });
      else showToast('Could not start the radio right now.');
    } finally {
      radio.refilling = false;
    }
  }, [likedTracks, recentTracks, playTrack, showToast]);

  // Keep the radio endless: top the queue up before it runs out
  useEffect(() => {
    const radio = radioRef.current;
    if (!radio.active || radio.refilling || !currentTrack) return;
    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    if (idx < 0 || queue.length - idx - 1 > 3) return;
    radio.refilling = true;
    refillRadio(tasteRef.current, radio.state, currentTrack, fetchRelated)
      .then((batch) => {
        if (radioRef.current !== radio || batch.length === 0) return;
        setQueue((prev) => [...prev, ...batch.filter((b) => !prev.some((p) => p.videoId === b.videoId))]);
      })
      .finally(() => {
        radio.refilling = false;
      });
  }, [currentTrack, queue]);

  const queueActions = useMemo<QueueActions>(
    () => ({
      playNext: (track) => {
        if (!currentTrack) {
          playTrack(track, [track]);
          return;
        }
        if (track.videoId === currentTrack.videoId) return;
        setQueue((prev) => {
          const base = prev.length > 0 ? prev : [currentTrack];
          const without = base.filter((t) => t.videoId !== track.videoId);
          const idx = without.findIndex((t) => t.videoId === currentTrack.videoId);
          const next = [...without];
          next.splice(idx + 1, 0, track);
          return next;
        });
        showToast(`"${track.title}" will play next`);
      },
      addToQueue: (track) => {
        if (!currentTrack) {
          playTrack(track, [track]);
          return;
        }
        setQueue((prev) => {
          const base = prev.length > 0 ? prev : [currentTrack];
          if (base.some((t) => t.videoId === track.videoId)) return base;
          return [...base, track];
        });
        showToast(`Added "${track.title}" to queue`);
      },
    }),
    [currentTrack, playTrack, showToast]
  );

  const handleShufflePlay = useCallback(
    (list: Track[]) => {
      if (list.length === 0) return;
      const mixed = shuffleArray(list);
      setShuffle(true);
      playTrack(mixed[0], mixed);
    },
    [playTrack]
  );

  const togglePlay = useCallback(() => {
    if (!currentTrack) return;
    if (isPlaying) window.marginAPI.playerPause();
    else window.marginAPI.playerPlay();
  }, [currentTrack, isPlaying]);

  const handleSeek = useCallback((time: number) => {
    window.marginAPI.playerSeek(time);
    setCurrentTime(time);
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((prev) => {
      showToast(!prev ? 'Shuffle on' : 'Shuffle off');
      return !prev;
    });
  }, [showToast]);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      const next: RepeatMode = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      showToast(
        next === 'off' ? 'Repeat off' : next === 'all' ? 'Repeat all' : 'Repeat one'
      );
      return next;
    });
  }, [showToast]);

  const playNext = useCallback(() => {
    if (!currentTrack || queue.length === 0) return;

    if (repeatMode === 'one') {
      handleSeek(0);
      window.marginAPI.playerPlay();
      return;
    }

    if (shuffle && queue.length > 1) {
      const candidates = queue.filter((t) => t.videoId !== currentTrack.videoId);
      const next = candidates[Math.floor(Math.random() * candidates.length)];
      playTrack(next);
      return;
    }

    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    if (idx === queue.length - 1 && repeatMode === 'off') {
      if (radioRef.current.active || settings.autoplayRadio) {
        // end of the list: carry on with the radio (or start one from here)
        if (!radioRef.current.active) {
          const state = newRadioState();
          queue.forEach((t) => state.seen.add(t.videoId));
          state.good.push(currentTrack);
          radioRef.current = { active: true, state, refilling: false, skipStreak: 0 };
          setRadioOn(true);
        }
        const radio = radioRef.current;
        refillRadio(tasteRef.current, radio.state, currentTrack, fetchRelated)
          .then((batch) => {
            if (radioRef.current !== radio || batch.length === 0) return;
            setQueue((prev) => [...prev, ...batch]);
            playTrack(batch[0]);
          })
          .catch(() => {});
      }
      return;
    }
    const nextIdx = (idx + 1) % queue.length;
    playTrack(queue[nextIdx]);
  }, [currentTrack, queue, repeatMode, shuffle, settings.autoplayRadio, handleSeek, playTrack]);

  useEffect(() => {
    return window.marginAPI.onPlayerState((state) => {
      const listen = listenRef.current;
      if (listen.track && state.currentTime < listen.heard + 5) {
        // ignore jumps forward (seeking) so they don't count as listening
        listen.heard = Math.max(listen.heard, state.currentTime);
      }
      if (state.duration > 0) listen.duration = state.duration;
      if (state.ended && listen.duration > 0) listen.heard = listen.duration;
      setCurrentTime(state.currentTime);
      if (state.duration > 0) setDuration(state.duration);
      setIsPlaying(state.isPlaying);
      setIsBuffering(state.isBuffering);
      if (state.ended && !endedHandledRef.current) {
        endedHandledRef.current = true;
        if (sleepTimerRef.current?.kind === 'track-end') {
          setSleepTimer(null);
          return;
        }
        playNext();
      } else if (!state.ended) {
        endedHandledRef.current = false;
      }
    });
  }, [playNext]);

  const playPrev = useCallback(() => {
    if (!currentTrack) return;
    if (currentTime > 3) {
      handleSeek(0);
      return;
    }
    if (queue.length === 0) return;
    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    const prevIdx = (idx - 1 + queue.length) % queue.length;
    playTrack(queue[prevIdx]);
  }, [currentTrack, currentTime, queue, handleSeek, playTrack]);

  // Hardware media keys & the Windows media overlay
  const mediaHandlersRef = useRef({ togglePlay, playNext, playPrev });
  mediaHandlersRef.current = { togglePlay, playNext, playPrev };
  useEffect(() => {
    return window.marginAPI.onMediaKey((key) => {
      const h = mediaHandlersRef.current;
      if (key === 'playpause') h.togglePlay();
      else if (key === 'next') h.playNext();
      else if (key === 'prev') h.playPrev();
    });
  }, []);

  // Sleep timer: pause playback when the chosen time is reached
  useEffect(() => {
    if (sleepTimer?.kind !== 'at') return;
    const remaining = sleepTimer.at - Date.now();
    const id = window.setTimeout(() => {
      window.marginAPI.playerPause();
      setSleepTimer(null);
      showToast('Sleep timer: playback paused');
    }, Math.max(0, remaining));
    return () => window.clearTimeout(id);
  }, [sleepTimer, showToast]);

  // Prefetch the next track: lyrics + radio warmed in main, artwork in the image cache
  useEffect(() => {
    if (!currentTrack || queue.length < 2) return;
    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    const next = queue[(idx + 1) % queue.length];
    if (!next || next.videoId === currentTrack.videoId) return;
    const id = window.setTimeout(() => {
      window.marginAPI.prefetchTrack({
        videoId: next.videoId,
        title: next.title,
        artist: next.artist,
        album: next.album,
        duration: next.duration,
      });
      const img = new Image();
      img.src = next.thumbnailHd || next.thumbnail;
    }, 1500);
    return () => window.clearTimeout(id);
  }, [currentTrack, queue]);

  // iPhone: the app gets the songs coming next, so the music keeps going while
  // the phone is locked (the interface is asleep then)
  useEffect(() => {
    const api = window.marginAPI;
    if (!api.nativeQueue) return;
    if (!currentTrack) {
      api.nativeQueue(null, [], false);
      return;
    }
    const idx = queue.findIndex((t) => t.videoId === currentTrack.videoId);
    let upNext: Track[] = [];
    if (shuffle && queue.length > 1) {
      upNext = queue.filter((t) => t.videoId !== currentTrack.videoId);
      for (let i = upNext.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [upNext[i], upNext[j]] = [upNext[j], upNext[i]];
      }
    } else if (idx >= 0) {
      upNext = queue.slice(idx + 1);
      if (repeatMode === 'all') upNext = upNext.concat(queue.slice(0, idx + 1));
    }
    api.nativeQueue(currentTrack, upNext.slice(0, 30), repeatMode === 'one');
  }, [currentTrack, queue, shuffle, repeatMode]);

  // iPhone: catch up with the song the app moved on to while the phone was locked
  const nativeAdvanceRef = useRef((_videoId: string) => {});
  nativeAdvanceRef.current = (videoId: string) => {
    const track = queue.find((t) => t.videoId === videoId);
    if (track && track.videoId !== currentTrack?.videoId) playTrack(track);
  };
  useEffect(() => {
    return window.marginAPI.onNativeAdvance?.((videoId) => nativeAdvanceRef.current(videoId));
  }, []);

  // Rich global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const key = e.key.toLowerCase();
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight') {
        handleSeek(Math.min(duration || 9999, currentTime + 5));
      } else if (e.code === 'ArrowLeft') {
        handleSeek(Math.max(0, currentTime - 5));
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setVolume((v) => Math.min(1, Number((v + 0.08).toFixed(2))));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => Math.max(0, Number((v - 0.08).toFixed(2))));
      } else if (key === 'm') {
        setIsMuted((m) => !m);
      } else if (key === 'l' && currentTrack) {
        toggleLike(currentTrack);
      } else if (key === 's') {
        toggleShuffle();
      } else if (key === 'r') {
        cycleRepeat();
      } else if (key === 'n' && e.shiftKey) {
        mediaHandlersRef.current.playNext();
      } else if (key === 'p' && e.shiftKey) {
        mediaHandlersRef.current.playPrev();
      } else if (key === 'q') {
        setQueueOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, handleSeek, currentTime, duration, currentTrack, toggleLike, toggleShuffle, cycleRepeat]);

  // Phone "back" button (Android app): close the queue, else go back to the
  // previous screen. Returns false when there's nowhere to go back to.
  const viewHistoryRef = useRef<AppView[]>([]);
  const lastViewRef = useRef<AppView>(view);
  const goingBackRef = useRef(false);
  useEffect(() => {
    const previous = lastViewRef.current;
    lastViewRef.current = view;
    if (goingBackRef.current) {
      goingBackRef.current = false;
      return;
    }
    if (JSON.stringify(previous) !== JSON.stringify(view)) {
      viewHistoryRef.current.push(previous);
      if (viewHistoryRef.current.length > 30) viewHistoryRef.current.shift();
    }
  }, [view]);
  useEffect(() => {
    window.__marginBack = () => {
      if (queueOpen) {
        setQueueOpen(false);
        return true;
      }
      const previous = viewHistoryRef.current.pop();
      if (!previous) return false;
      goingBackRef.current = true;
      setView(previous);
      return true;
    };
    return () => {
      delete window.__marginBack;
    };
  }, [queueOpen]);

  /** Back to the previous screen (artist and album pages have a back button) */
  const goBack = useCallback(() => {
    const previous = viewHistoryRef.current.pop();
    goingBackRef.current = true;
    setView(previous ?? { type: 'home' });
  }, []);

  // the mouse's "back" button
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 || viewHistoryRef.current.length === 0) return;
      e.preventDefault();
      goBack();
    };
    window.addEventListener('mouseup', onMouse);
    return () => window.removeEventListener('mouseup', onMouse);
  }, [goBack]);

  const nav = useMemo<Nav>(
    () => ({
      openArtist: (ref) => setView({ type: 'artist', id: ref.id, name: ref.name }),
      openAlbum: (id) => setView({ type: 'album', id }),
    }),
    []
  );

  const toggleFollow = useCallback(
    (a: ArtistRef) => {
      setFollowedArtists((prev) =>
        prev.some((x) => x.id === a.id) ? prev.filter((x) => x.id !== a.id) : [{ id: a.id, name: a.name, thumbnail: a.thumbnail }, ...prev]
      );
    },
    []
  );

  // Plays a mix built from a search (an artist's name, a mood)
  const playMix = async (q: string) => {
    setIsSearching(true);
    try {
      const list = await window.marginAPI.searchMusic(q);
      if (list.length > 0) {
        setResults(list);
        playTrack(list[0], list);
      } else {
        handleSearch(q);
      }
    } finally {
      setIsSearching(false);
    }
  };

  const activePlaylist =
    view.type === 'playlist' ? playlists.find((p) => p.id === view.id) : undefined;
  const backdropSrc = currentTrack?.thumbnailHd || currentTrack?.thumbnail || '';
  const showArtworkBackdrop = view.type === 'lyrics' && settings.showBackdrop && Boolean(backdropSrc);

  return (
    <QueueActionsContext.Provider value={queueActions}>
    <NavProvider value={nav}>
    <div className="app-shell" data-view={view.type}>
      <div className="backdrop-layer" aria-hidden="true">
        {backdropSrc && (
          <img
            src={backdropSrc}
            alt=""
            referrerPolicy="no-referrer"
            onError={(e) => (e.currentTarget.style.display = 'none')}
            onLoad={(e) => (e.currentTarget.style.display = '')}
            className={`backdrop-artwork ${showArtworkBackdrop ? 'visible' : settings.showBackdrop ? 'ambient' : ''}`}
          />
        )}
        <div className="backdrop-vignette" />
      </div>

      <TitleBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSearchSubmit={handleSearch}
        onFocusSearch={() => setView({ type: 'search' })}
        onGoHome={() => setView({ type: 'home' })}
        theme={settings.theme}
        onToggleTheme={() =>
          updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
        }
        isPlaying={isPlaying}
      />

      {errorMsg && (
        <div className="toast-error">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} aria-label="Dismiss">
            <X size={13} />
          </button>
        </div>
      )}

      {toastMsg && <div className="toast-info">{toastMsg}</div>}

      <UpdatePrompt />

      <div className="app-body">
        <Sidebar
          view={view}
          onNavigate={setView}
          likedCount={likedTracks.length}
          recentCount={recentTracks.length}
          followedArtists={followedArtists}
          localCount={hasLocal ? (localLib?.tracks.length ?? 0) : null}
          repeatCount={onRepeatTracks.length}
          mixCount={yourMixTracks.length}
          playlists={playlists}
          onCreatePlaylist={createPlaylist}
          hasCurrentTrack={Boolean(currentTrack)}
          isPlaying={isPlaying}
        />

        <main className="main-content">
          {view.type === 'home' && (
            <HomeView
              recentTracks={recentTracks}
              likedTracks={likedTracks}
              playlists={playlists}
              showSuggestions={settings.homeSuggestions}
              playStats={playStats}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={duration}
              onSelectTrack={playTrack}
              onTogglePlay={togglePlay}
              onStartWave={startMarginRadio}
              radioOn={radioOn}
              onPlayMix={playMix}
              onNavigate={setView}
              followedArtists={followedArtists}
            />
          )}

          {(view.type === 'artist' || view.type === 'album') &&
            (() => {
              const pageProps: MusicPageProps = {
                currentTrack,
                isPlaying,
                likedIds,
                playlists,
                onSelectTrack: playTrack,
                onShufflePlay: handleShufflePlay,
                onTogglePlay: togglePlay,
                onToggleLike: toggleLike,
                onAddToPlaylist: addToPlaylist,
                onCreateAndAdd: createAndAddToPlaylist,
                onBack: goBack,
              };
              return view.type === 'artist' ? (
                <ArtistView
                  key={view.id ?? view.name}
                  {...pageProps}
                  artist={{ id: view.id, name: view.name }}
                  following={followedArtists.some((a) => a.id === view.id || a.name.toLowerCase() === view.name.toLowerCase())}
                  onToggleFollow={toggleFollow}
                  onPlayRadio={(name) => playMix(`${name} mix`)}
                />
              ) : (
                <AlbumView key={view.id} {...pageProps} browseId={view.id} />
              );
            })()}

          {view.type === 'spotify' && (
            <SpotifyImportView onCreate={createPlaylistFrom} onSearchSong={(q) => handleSearch(q)} />
          )}

          {view.type === 'local' && (
            <PlaylistsView
              title="Your Files"
              subtitle={document.documentElement.classList.contains('ios') ? 'On this phone' : 'On this computer'}
              tracks={localLib?.tracks ?? []}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onShufflePlay={handleShufflePlay}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              emptyMessage={localLib?.folders.length ? 'No audio files found in these folders.' : ''}
              headerExtra={
                <LocalFolders
                  lib={localLib}
                  busy={localBusy}
                  onAdd={() => localAction(() => window.marginAPI.localAddFolder?.())}
                  onRemove={(f) => localAction(() => window.marginAPI.localRemoveFolder?.(f))}
                  onRescan={() => localAction(() => window.marginAPI.localRescan?.())}
                />
              }
            />
          )}

          {view.type === 'rewind' && (
            <RewindView
              year={view.year}
              playStats={playStats}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              onSelectTrack={playTrack}
              onTogglePlay={togglePlay}
              onPlayMix={playMix}
            />
          )}

          {view.type === 'search' && (
            <SearchPanel
              results={results}
              overview={overview}
              onTogglePlay={togglePlay}
              onShufflePlay={handleShufflePlay}
              isSearching={isSearching}
              hasSearched={hasSearched}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
            />
          )}

          {view.type === 'liked' && (
            <PlaylistsView
              title="Liked Songs"
              subtitle="Saved library"
              tracks={likedTracks}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onShufflePlay={handleShufflePlay}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              emptyMessage="Like any song and it will appear here."
            />
          )}

          {view.type === 'mix' && (
            <PlaylistsView
              title="Your Mix"
              subtitle="Auto-generated from your taste"
              tracks={yourMixTracks}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onShufflePlay={handleShufflePlay}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              emptyMessage="Play or like a few songs to build your automatic mix."
            />
          )}

          {view.type === 'repeat' && (
            <PlaylistsView
              title="On Repeat"
              subtitle="Most played tracks"
              tracks={onRepeatTracks}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onShufflePlay={handleShufflePlay}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              emptyMessage="Tracks you listen to often will appear here automatically."
            />
          )}

          {view.type === 'recent' && (
            <PlaylistsView
              title="Recently Played"
              subtitle="History"
              tracks={recentTracks}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onShufflePlay={handleShufflePlay}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              emptyMessage="Your listening history is empty."
            />
          )}

          {view.type === 'playlist' && activePlaylist && (
            <PlaylistsView
              title={activePlaylist.name}
              subtitle="Playlist"
              tracks={activePlaylist.tracks}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              likedIds={likedIds}
              playlists={playlists}
              onSelectTrack={playTrack}
              onShufflePlay={handleShufflePlay}
              onToggleLike={toggleLike}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              onRemoveTrack={(vid) => removeFromPlaylist(activePlaylist.id, vid)}
              onRenamePlaylist={(name) => renamePlaylist(activePlaylist.id, name)}
              onDeletePlaylist={() => deletePlaylist(activePlaylist.id)}
            />
          )}

          {view.type === 'lyrics' && currentTrack && (
            <LyricsView
              track={currentTrack}
              lyrics={lyrics}
              isLoading={lyricsLoading}
              currentTime={currentTime}
              isPlaying={isPlaying}
              isLiked={likedIds.has(currentTrack.videoId)}
              lyricsSize={settings.lyricsSize}
              playlists={playlists}
              onToggleLike={() => toggleLike(currentTrack)}
              onAddToPlaylist={addToPlaylist}
              onCreateAndAdd={createAndAddToPlaylist}
              onSeek={handleSeek}
              offset={lyricsOffset}
              onOffsetChange={setLyricsOffset}
            />
          )}

          {view.type === 'settings' && (
            <SettingsView
              settings={settings}
              onUpdate={updateSettings}
              onClearRecent={clearRecent}
              onImportSpotify={window.marginAPI.spotifyRead ? () => setView({ type: 'spotify' }) : undefined}
              recentCount={recentTracks.length}
              onExportLibrary={() => {
                const data = {
                  app: 'margin',
                  version: 1,
                  exportedAt: new Date().toISOString(),
                  liked: likedTracks,
                  playlists,
                  recent: recentTracks,
                  stats: playStats,
                };
                const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `margin-library-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 2000);
                showToast('Library exported');
              }}
              onImportLibrary={(raw) => {
                try {
                  const data = JSON.parse(raw);
                  if (data?.app !== 'margin') throw new Error('not a margin export');
                  const isTrack = (t: any): t is Track =>
                    t && typeof t.videoId === 'string' && typeof t.title === 'string';
                  const liked: Track[] = Array.isArray(data.liked) ? data.liked.filter(isTrack) : [];
                  const lists: Playlist[] = Array.isArray(data.playlists)
                    ? data.playlists
                        .filter((p: any) => p && typeof p.name === 'string' && Array.isArray(p.tracks))
                        .map((p: any) => ({ id: String(p.id || `pl_${Date.now()}`), name: p.name, tracks: p.tracks.filter(isTrack) }))
                    : [];
                  setLikedTracks((prev) => {
                    const seen = new Set(prev.map((t) => t.videoId));
                    return [...prev, ...liked.filter((t) => !seen.has(t.videoId))];
                  });
                  setPlaylists((prev) => {
                    const ids = new Set(prev.map((p) => p.id));
                    return [...prev, ...lists.filter((p) => !ids.has(p.id))];
                  });
                  if (data.stats && typeof data.stats === 'object') {
                    setPlayStats((prev) => ({ ...data.stats, ...prev }));
                  }
                  showToast(`Imported ${liked.length} liked songs and ${lists.length} playlists`);
                } catch {
                  setErrorMsg('This file is not a valid Margin library export.');
                }
              }}
            />
          )}

          {queueOpen && (
            <aside className="queue-drawer">
              <div className="queue-header">
                <div className="queue-header-meta">
                  <h3>Up Next</h3>
                  {queue.length > 0 && <span className="queue-count">{queue.length}</span>}
                </div>
                <div className="queue-header-actions">
                  {queue.length > 0 && (
                    <button
                      type="button"
                      className="row-icon-btn"
                      onClick={() => {
                        setQueue(currentTrack ? [currentTrack] : []);
                        showToast('Queue cleared');
                      }}
                      title="Clear queue"
                      aria-label="Clear queue"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="row-icon-btn"
                    onClick={() => setQueueOpen(false)}
                    aria-label="Close queue"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div className="queue-list">
                {queue.length === 0 ? (
                  <p className="queue-empty">Your queue is empty.</p>
                ) : (
                  queue.map((t) => {
                    const active = currentTrack?.videoId === t.videoId;
                    return (
                      <div key={t.videoId} className={`queue-item-wrap ${active ? 'active' : ''}`}>
                        <button type="button" className="queue-item" onClick={() => playTrack(t)}>
                          <div className="queue-thumb">
                            <Artwork track={t} small iconSize={14} />
                          </div>
                          <div className="queue-meta">
                            <div className="queue-title">{t.title}</div>
                            <div className="queue-artist">{t.artist}</div>
                          </div>
                          <span className="queue-duration">{t.durationText}</span>
                        </button>
                        {!active && (
                          <button
                            type="button"
                            className="queue-remove-btn"
                            onClick={() =>
                              setQueue((prev) => prev.filter((item) => item.videoId !== t.videoId))
                            }
                            title="Remove from queue"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          )}
        </main>
      </div>

      <PlayerBar
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        isLiked={currentTrack ? likedIds.has(currentTrack.videoId) : false}
        shuffle={shuffle}
        repeatMode={repeatMode}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        isLyricsActive={view.type === 'lyrics'}
        queueOpen={queueOpen}
        onTogglePlay={togglePlay}
        onToggleLike={() => currentTrack && toggleLike(currentTrack)}
        onToggleShuffle={toggleShuffle}
        onCycleRepeat={cycleRepeat}
        onPrev={playPrev}
        onNext={playNext}
        onSeek={handleSeek}
        onVolumeChange={(v) => {
          setVolume(v);
          if (v > 0 && isMuted) setIsMuted(false);
        }}
        onToggleMute={() => setIsMuted((m) => !m)}
        onToggleLyricsView={() =>
          setView((v) => (v.type === 'lyrics' ? { type: 'home' } : { type: 'lyrics' }))
        }
        onToggleQueue={() => setQueueOpen((o) => !o)}
        sleepTimer={sleepTimer}
        effects={settings.audioFx}
        onEffectsChange={(audioFx) => updateSettings({ audioFx })}
        onSleepTimerChange={(t) => {
          setSleepTimer(t);
          showToast(
            !t
              ? 'Sleep timer off'
              : t.kind === 'track-end'
                ? 'Playback will stop after this track'
                : `Sleep timer set for ${Math.round((t.at - Date.now()) / 60000)} min`
          );
        }}
      />
    </div>
    </NavProvider>
    </QueueActionsContext.Provider>
  );
}

export default App;
