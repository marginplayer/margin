/**
 * Plays the user's own audio files next to YouTube Music.
 *
 * Wraps window.marginAPI: for a track whose videoId starts with `local:`, the
 * player calls go to a hidden <video> element in this page (streaming from the
 * local file server, see electron/localFiles.ts) instead of the hidden YouTube
 * Music player. The rest of the app doesn't need to know the difference: it
 * gets the same PlayerState events. Sound effects use the same code as in the
 * YouTube page (src/core/effects.ts, which looks for the page's <video>).
 */
import { applyEffects } from './core/effects';
import type { AudioEffects, MarginAPI, PlayerState } from './types';

export const isLocalId = (videoId: string | null | undefined) => Boolean(videoId?.startsWith('local:'));

export function installLocalPlayback(api: MarginAPI) {
  if (!api.localLibrary) return; // not on this platform

  // radio / "up next" suggestions: nothing to fetch from YouTube for a file
  const related = api.getRelatedTracks;
  const prefetch = api.prefetchTrack;
  api.getRelatedTracks = (videoId) => (isLocalId(videoId) ? Promise.resolve([]) : related(videoId));
  api.prefetchTrack = (track) => {
    if (isLocalId(track.videoId)) api.getLyrics(track).catch(() => {});
    else prefetch(track);
  };
  // the phones play the files natively (lock screen, background)
  if (api.localNative) return;

  let mediaBase = '';
  const refreshBase = () =>
    api.localLibrary!()
      .then((lib) => {
        mediaBase = lib.mediaBase;
      })
      .catch(() => {});
  refreshBase();
  api.onLocalLibrary?.((lib) => {
    mediaBase = lib.mediaBase;
  });

  const el = document.createElement('video');
  el.style.display = 'none';
  el.preload = 'auto';
  el.crossOrigin = 'anonymous'; // Web Audio effects need it (the server sends CORS headers)
  el.setAttribute('playsinline', '');
  document.body.appendChild(el);

  let local = false;
  let fx: AudioEffects | null = null;
  let volume = 1;
  let muted = false;
  const listeners = new Set<(s: PlayerState) => void>();

  const state = (ended = false): PlayerState => ({
    currentTime: el.currentTime || 0,
    duration: Number.isFinite(el.duration) ? el.duration : 0,
    isPlaying: !el.paused && !el.ended,
    isBuffering: el.readyState < 3 && !el.paused,
    ended,
  });
  const emit = (ended = false) => {
    if (!local) return;
    const s = state(ended);
    listeners.forEach((cb) => cb(s));
  };
  for (const ev of ['play', 'pause', 'timeupdate', 'durationchange', 'waiting', 'playing', 'seeked', 'loadedmetadata']) {
    el.addEventListener(ev, () => emit());
  }
  el.addEventListener('ended', () => emit(true));
  el.addEventListener('error', () => {
    if (local) console.warn('[local] cannot play this file', el.error?.message);
  });

  const original = {
    playerLoad: api.playerLoad,
    playerPlay: api.playerPlay,
    playerPause: api.playerPause,
    playerSeek: api.playerSeek,
    playerSetVolume: api.playerSetVolume,
    playerSetMuted: api.playerSetMuted,
    playerSetEffects: api.playerSetEffects,
    onPlayerState: api.onPlayerState,
  };

  api.playerLoad = async (videoId) => {
    if (!isLocalId(videoId)) {
      if (local) {
        el.pause();
        el.removeAttribute('src');
        el.load();
        local = false;
      }
      return original.playerLoad(videoId);
    }
    // stop YouTube, then play the file
    if (!local) original.playerPause().catch(() => {});
    local = true;
    if (!mediaBase) await refreshBase();
    el.src = `${mediaBase}/track/${videoId.slice('local:'.length)}`;
    el.volume = volume;
    el.muted = muted;
    if (fx) applyEffects(fx);
    try {
      await el.play();
    } catch (err) {
      // a file that can't be read (moved, deleted, unsupported format)
      if ((err as Error).name !== 'AbortError') throw new Error('This file can’t be played. Was it moved or deleted?');
    }
    if (fx) applyEffects(fx);
  };
  api.playerPlay = () => (local ? el.play() : original.playerPlay());
  api.playerPause = async () => {
    if (local) el.pause();
    else return original.playerPause();
  };
  api.playerSeek = async (seconds) => {
    if (local) {
      el.currentTime = seconds;
      emit();
    } else return original.playerSeek(seconds);
  };
  api.playerSetVolume = (v) => {
    volume = v;
    el.volume = Math.max(0, Math.min(1, v));
    original.playerSetVolume(v);
  };
  api.playerSetMuted = (m) => {
    muted = m;
    el.muted = m;
    original.playerSetMuted(m);
  };
  api.playerSetEffects = (next) => {
    fx = next;
    if (local) applyEffects(next);
    original.playerSetEffects(next);
  };
  api.onPlayerState = (cb) => {
    listeners.add(cb);
    // YouTube's events only count while a YouTube song is the current one
    const off = original.onPlayerState((s) => {
      if (!local) cb(s);
    });
    return () => {
      listeners.delete(cb);
      off();
    };
  };
}
