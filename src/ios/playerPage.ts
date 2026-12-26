/**
 * Runs inside the hidden YouTube Music page of the iPhone and Android apps
 * (injected by ios/Margin/HiddenPlayer.swift and android/…/HiddenPlayer.kt,
 * bundled to player.js by scripts/build-ios-web.mjs and build-android-web.mjs).
 *
 * Same job as electron/player.ts on the desktop, but the loop lives in the page
 * itself: with the phone locked, only this page (it plays the music) is sure to
 * keep running. Swift drives it through `window.__marginPlayer` and gets the
 * player state through `webkit.messageHandlers.player`.
 *
 *  - tracks are switched in-page with `movie_player.loadVideoById` (fast), with
 *    a full page load as the fallback;
 *  - ads are muted and skipped, "Are you still there?" is dismissed;
 *  - YouTube Music's own autoplay is stopped: Margin owns the queue.
 */
import { applyEffects, needsChain, type AudioFx } from '../core/effects';
import { NEUTRAL_EFFECTS } from '../types';

type Message =
  | { type: 'ready'; url: string }
  | { type: 'state'; videoId: string; currentTime: number; duration: number; isPlaying: boolean; isBuffering: boolean; ended: boolean }
  | { type: 'mediaKey'; key: 'play' | 'pause' | 'next' | 'prev' }
  | { type: 'log'; message: string };

interface PlayerConfig {
  target: string | null;
  userPaused: boolean;
  volume: number;
  muted: boolean;
  fx: AudioFx;
}

type YtPlayer = HTMLElement & {
  loadVideoById?: (id: string) => void;
  getVideoData?: () => { video_id?: string };
};

declare global {
  interface Window {
    __marginPlayer?: unknown;
  }
}

(() => {
  if (window.__marginPlayer) return;

  const post = (m: Message) => {
    try {
      // iPhone: WKScriptMessageHandler; Android: addJavascriptInterface (text only)
      if (window.MarginPlayer) window.MarginPlayer.postMessage(JSON.stringify(m));
      else window.webkit?.messageHandlers?.player?.postMessage(m);
    } catch {
      // the app is going away
    }
  };
  const log = (message: string) => post({ type: 'log', message });

  const idFromUrl = (): string | null => {
    const m = location.search.match(/[?&]v=([^&]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  };

  const s = {
    target: idFromUrl(),
    userPaused: false,
    volume: 1,
    muted: false,
    fx: { ...NEUTRAL_EFFECTS } as AudioFx,
    loadRequestedAt: Date.now(),
    endedSent: false,
    loadToken: 0,
  };

  const video = () => document.querySelector('video');
  const ytPlayer = () => document.getElementById('movie_player') as YtPlayer | null;
  const currentId = (): string | null => {
    const p = ytPlayer();
    try {
      const id = p?.getVideoData?.().video_id;
      if (id) return id;
    } catch {
      // not ready
    }
    return idFromUrl();
  };

  const applyVolume = () => {
    const v = video();
    if (!v) return;
    // iOS ignores the element's volume (the phone's buttons set it), muting still works
    if (Math.abs(v.volume - s.volume) > 0.01) v.volume = s.volume;
    if (v.muted !== s.muted) v.muted = s.muted;
  };

  const navigate = (id: string) => {
    log(`full load: ${id}`);
    location.assign(`https://music.youtube.com/watch?v=${encodeURIComponent(id)}`);
  };

  /** Checks a fast in-page switch really took; falls back to a full page load. */
  const confirmSwitch = async (id: string, token: number) => {
    const deadline = Date.now() + 3500;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      if (token !== s.loadToken) return;
      const v = video();
      if (currentId() === id && v && v.readyState >= 2) return;
    }
    if (token === s.loadToken) {
      s.loadRequestedAt = Date.now();
      navigate(id);
    }
  };

  const api = {
    configure(cfg: PlayerConfig) {
      s.userPaused = cfg.userPaused;
      s.volume = cfg.volume;
      s.muted = cfg.muted;
      s.fx = cfg.fx;
      if (cfg.target && cfg.target !== s.target) {
        api.load(cfg.target);
        return;
      }
      applyVolume();
      applyEffects(s.fx);
      if (!s.userPaused && s.target) video()?.play().catch(() => {});
    },
    load(id: string) {
      const token = ++s.loadToken;
      s.target = id;
      s.userPaused = false;
      s.endedSent = false;
      s.loadRequestedAt = Date.now();
      const p = ytPlayer();
      if (location.hostname === 'music.youtube.com' && p && typeof p.loadVideoById === 'function') {
        try {
          p.loadVideoById(id);
          applyVolume();
          void confirmSwitch(id, token);
          return;
        } catch (err) {
          log(`fast switch failed: ${err}`);
        }
      }
      navigate(id);
    },
    play() {
      s.userPaused = false;
      s.endedSent = false;
      video()?.play().catch(() => {});
    },
    pause() {
      s.userPaused = true;
      video()?.pause();
    },
    seek(seconds: number) {
      const v = video();
      s.endedSent = false;
      if (v) v.currentTime = Math.max(0, Number(seconds) || 0);
    },
    setVolume(volume: number) {
      s.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      applyVolume();
    },
    setMuted(muted: boolean) {
      s.muted = Boolean(muted);
      applyVolume();
    },
    setEffects(fx: AudioFx) {
      s.fx = fx;
      applyEffects(fx);
    },
  };
  window.__marginPlayer = api;

  /** The page's media session (lock screen buttons, AirPods) goes to Margin. */
  const hookMediaSession = () => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    try {
      ms.setActionHandler('play', () => post({ type: 'mediaKey', key: 'play' }));
      ms.setActionHandler('pause', () => post({ type: 'mediaKey', key: 'pause' }));
      ms.setActionHandler('nexttrack', () => post({ type: 'mediaKey', key: 'next' }));
      ms.setActionHandler('previoustrack', () => post({ type: 'mediaKey', key: 'prev' }));
    } catch {
      // not supported
    }
  };

  /** Diagnostics (shake the phone in the app): who paused the music, and when. */
  const watchVideo = (v: HTMLVideoElement & { __mlog?: boolean }) => {
    if (v.__mlog) return;
    v.__mlog = true;
    // (the page always says "visible": see alwaysVisibleScript in HiddenPlayer.swift)
    const describe = () =>
      `at ${Math.round(v.currentTime)}s, ${s.userPaused ? 'paused by the user' : 'not paused by the user'}`;
    v.addEventListener('pause', () => log(`video paused ${describe()}`));
    v.addEventListener('play', () => log(`video play ${describe()}`));
    v.addEventListener('stalled', () => log(`video stalled ${describe()}`));
    v.addEventListener('error', () => log(`video error ${v.error?.code}: ${v.error?.message ?? ''}`));
  };

  const report = (st: Omit<Extract<Message, { type: 'state' }>, 'type' | 'videoId'>) => {
    if (s.target) post({ type: 'state', videoId: s.target, ...st });
  };
  const BUFFERING = { currentTime: 0, duration: 0, isPlaying: false, isBuffering: true, ended: false };

  let tick = 0;
  const poll = () => {
    tick++;
    if (tick % 8 === 0) hookMediaSession();

    if (location.hostname === 'consent.youtube.com') {
      // the SOCS cookie should skip it; refuse if it shows up anyway
      const btn = document.querySelector<HTMLButtonElement>(
        'form button[aria-label*="refus"], form button[aria-label*="Reject"], form button'
      );
      btn?.click();
      return;
    }

    const expected = s.target;
    if (!expected) return;
    const v = video();
    if (!v) {
      report(BUFFERING);
      return;
    }
    watchVideo(v);
    const p = ytPlayer();
    const videoId = currentId();

    const isAd = Boolean(p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')));
    if (isAd) {
      v.muted = true;
      document
        .querySelector<HTMLElement>('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')
        ?.click();
      document.querySelector<HTMLElement>('.ytp-ad-overlay-close-button')?.click();
      if (Number.isFinite(v.duration) && v.duration > 0 && v.duration < 120 && v.currentTime < v.duration - 0.1) {
        v.currentTime = v.duration;
      }
      report(BUFFERING);
      return;
    }

    // "Are you still there?"
    const confirmBtn = document.querySelector<HTMLElement>('ytmusic-you-there-renderer yt-button-renderer button');
    if (confirmBtn) {
      confirmBtn.click();
      if (!s.userPaused) v.play().catch(() => {});
    }

    const onTarget = videoId === expected;

    // keep playing if YouTube briefly pauses while the user didn't pause
    if (onTarget && !s.userPaused && v.paused && !v.ended && v.readyState >= 3 && v.currentTime > 1) {
      v.play().catch(() => {});
    }
    // YouTube Music moved on to its own autoplay track: stop it, Margin owns the queue
    if (!onTarget && videoId && !v.paused) v.pause();

    applyVolume();
    if (v.preservesPitch !== s.fx.keepPitch) v.preservesPitch = s.fx.keepPitch;
    if (Math.abs(v.playbackRate - s.fx.speed) > 0.001) v.playbackRate = s.fx.speed;
    if (needsChain(s.fx) && !(v as { __mfx?: unknown }).__mfx) applyEffects(s.fx);

    if (!onTarget) {
      if (Date.now() - s.loadRequestedAt < 4000) {
        report(BUFFERING);
        return;
      }
      // YouTube Music jumped to another track on its own: ours ended
      if (!s.endedSent) {
        s.endedSent = true;
        report({ currentTime: 0, duration: 0, isPlaying: false, isBuffering: false, ended: true });
      }
      return;
    }

    if (v.ended && s.endedSent) return;
    if (v.ended) s.endedSent = true;
    report({
      currentTime: Number.isFinite(v.currentTime) ? v.currentTime : 0,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      isPlaying: !v.paused && !v.ended && v.readyState >= 2,
      isBuffering: !v.paused && !v.ended && v.readyState < 3,
      ended: v.ended,
    });
  };

  setInterval(poll, 250);
  hookMediaSession();
  post({ type: 'ready', url: location.href });
})();
