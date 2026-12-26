import { BrowserWindow, session } from 'electron';

export interface PlayerState {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isBuffering: boolean;
  ended: boolean;
}

export type MediaKey = 'playpause' | 'next' | 'prev';

const YTM_HOME = 'https://music.youtube.com/';
const MEDIA_KEY_PREFIX = '__MARGIN_MEDIA__:';

/**
 * Hidden BrowserWindow running the official YouTube Music web player.
 *
 * Speed strategy:
 *  1. The window is warmed up at app start (YouTube Music home is loaded in
 *     the background), so the first track does not pay the page boot cost.
 *  2. Once the YouTube Music app is loaded, tracks are switched in-page with
 *     the player API (`movie_player.loadVideoById`) instead of a full page
 *     navigation. Switching tracks drops from a few seconds to well under one.
 *  3. If the fast path fails for any reason, it falls back to a classic
 *     navigation to the watch URL, so playback always works.
 */
export class HiddenYTMusicPlayer {
  private win: BrowserWindow | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private onState: (state: PlayerState) => void;
  private onMediaKey: (key: MediaKey) => void;
  private lastVideoId: string | null = null;
  private desiredVolume = 0.85;
  private desiredMuted = false;
  private userPaused = false;
  private isNavigating = false;
  private loadToken = 0;
  private loadRequestedAt = 0;
  private endedSent = false;
  private lastMediaHookAt = 0;
  private warmPromise: Promise<void> | null = null;
  private fx: AudioFx = { bass: 0, speed: 1, keepPitch: false, reverb: 0, eightD: false };

  constructor(onState: (state: PlayerState) => void, onMediaKey: (key: MediaKey) => void) {
    this.onState = onState;
    this.onMediaKey = onMediaKey;
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;

    this.win = new BrowserWindow({
      width: 480,
      height: 360,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    // Prevent MaxListenersExceededWarning during rapid track switching
    this.win.webContents.setMaxListeners(50);
    this.win.webContents.setAudioMuted(false);

    // Keep Electron's native User-Agent untouched. Rewriting it (e.g. stripping
    // "Electron/...") makes it disagree with what YouTube's BotGuard sees in the
    // page; YouTube then flags the session and stops serving audio after 60 s.

    // Media keys / Windows media overlay: the hidden page owns the media session,
    // so its handlers are redirected to Margin through console messages.
    this.win.webContents.on('console-message', (_event, _level, message) => {
      if (typeof message === 'string' && message.startsWith(MEDIA_KEY_PREFIX)) {
        const key = message.slice(MEDIA_KEY_PREFIX.length) as MediaKey;
        if (key === 'playpause' || key === 'next' || key === 'prev') this.onMediaKey(key);
      }
    });

    this.win.webContents.on('did-finish-load', async () => {
      const currentUrl = this.win?.webContents.getURL() ?? '';
      console.log('[ytm-player] loaded:', currentUrl);
      if (currentUrl.includes('consent.youtube.com')) {
        // Fallback: auto-dismiss EU consent form if ever shown
        await this.win?.webContents
          .executeJavaScript(`
            (() => {
              const btn = document.querySelector('form button[aria-label*="refus"], form button[aria-label*="Reject"], form button');
              if (btn) btn.click();
            })();
          `)
          .catch(() => {});
        return;
      }
      this.lastMediaHookAt = 0;
      if (currentUrl.includes('/watch')) {
        this.applyVolumeAndPlay();
        this.applyEffects();
      }
    });

    this.win.on('closed', () => {
      this.win = null;
      this.warmPromise = null;
      this.stopPolling();
    });

    this.startPolling();
    return this.win;
  }

  /** Loads YouTube Music in the background so the first track starts fast. */
  warmUp(): Promise<void> {
    if (this.warmPromise) return this.warmPromise;
    this.warmPromise = (async () => {
      await this.ensureConsentCookie();
      const win = this.ensureWindow();
      if (win.webContents.getURL().startsWith('https://music.youtube.com')) return;
      this.isNavigating = true;
      try {
        await win.loadURL(YTM_HOME);
      } catch (err) {
        console.warn('[ytm-player] warm-up failed:', err);
        this.warmPromise = null;
      } finally {
        this.isNavigating = false;
      }
    })();
    return this.warmPromise;
  }

  private async applyVolumeAndPlay() {
    if (!this.win || this.win.isDestroyed()) return;
    try {
      await this.win.webContents.executeJavaScript(`
        (() => {
          const v = document.querySelector('video');
          if (v) {
            v.volume = ${this.desiredVolume};
            v.muted = ${this.desiredMuted};
            ${this.userPaused ? '' : 'v.play().catch(() => {});'}
          }
        })();
      `);
    } catch {
      // ignore while navigating
    }
  }

  private startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => this.poll(), 150);
  }

  private async poll() {
    if (!this.win || this.win.isDestroyed() || this.isNavigating) return;
    const expectedId = this.lastVideoId;
    if (!expectedId) return;

    const now = Date.now();
    const hookMedia = now - this.lastMediaHookAt > 2000;
    if (hookMedia) this.lastMediaHookAt = now;

    try {
      const state = (await this.win.webContents.executeJavaScript(`
        (() => {
          ${hookMedia ? mediaSessionHookScript() : ''}
          const v = document.querySelector('video');
          if (!v) return null;
          const player = document.getElementById('movie_player');
          let videoId = null;
          try { videoId = player && player.getVideoData ? player.getVideoData().video_id : null; } catch (e) {}
          if (!videoId) {
            const m = location.search.match(/[?&]v=([^&]+)/);
            videoId = m ? decodeURIComponent(m[1]) : null;
          }

          const isAd = Boolean(
            player &&
              (player.classList.contains('ad-showing') ||
                player.classList.contains('ad-interrupting'))
          );

          if (isAd) {
            // Silence and skip any active ad (only when player class confirms ad-showing)
            v.muted = true;
            const skipBtn = document.querySelector(
              '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern'
            );
            if (skipBtn) skipBtn.click();
            const closeBtn = document.querySelector('.ytp-ad-overlay-close-button');
            if (closeBtn) closeBtn.click();
            if (Number.isFinite(v.duration) && v.duration > 0 && v.duration < 120 && v.currentTime < v.duration - 0.1) {
              v.currentTime = v.duration;
            }
            return { ad: true, videoId };
          }

          // Dismiss any non-playback popups (e.g. "Continue watching?")
          const confirmBtn = document.querySelector('ytmusic-you-there-renderer yt-button-renderer button');
          if (confirmBtn) {
            confirmBtn.click();
            if (!${this.userPaused}) v.play().catch(() => {});
          }

          const onTarget = videoId === ${JSON.stringify(expectedId)};

          // Keep playing if YouTube briefly pauses while user didn't pause
          if (onTarget && !${this.userPaused} && v.paused && !v.ended && v.readyState >= 3 && v.currentTime > 1) {
            v.play().catch(() => {});
          }

          // YouTube Music moved on to its own autoplay track: stop it, Margin owns the queue
          if (!onTarget && videoId && !v.paused) v.pause();

          // Sync user volume & mute state
          if (Math.abs(v.volume - ${this.desiredVolume}) > 0.01) v.volume = ${this.desiredVolume};
          if (v.muted !== ${this.desiredMuted}) v.muted = ${this.desiredMuted};

          // Sound effects: speed is re-applied (YouTube resets it on each track),
          // and the effect chain is reported missing when the page swapped its <video>
          if (v.preservesPitch !== ${this.fx.keepPitch}) v.preservesPitch = ${this.fx.keepPitch};
          if (Math.abs(v.playbackRate - ${this.fx.speed}) > 0.001) v.playbackRate = ${this.fx.speed};
          const fxMissing = ${needsChain(this.fx)} && !v.__mfx;

          return {
            fxMissing,
            videoId,
            currentTime: Number.isFinite(v.currentTime) ? v.currentTime : 0,
            duration: Number.isFinite(v.duration) ? v.duration : 0,
            isPlaying: !v.paused && !v.ended && v.readyState >= 2,
            isBuffering: !v.paused && !v.ended && v.readyState < 3,
            ended: v.ended,
            err: v.error ? v.error.code + ':' + v.error.message : null,
          };
        })();
      `)) as
        | ({ ad?: boolean; videoId: string | null; err?: string | null; fxMissing?: boolean } & Partial<PlayerState>)
        | null;

      // A newer load started while this poll was in flight
      if (!state || expectedId !== this.lastVideoId) return;

      if (state.ad) {
        this.onState({ currentTime: 0, duration: 0, isPlaying: false, isBuffering: true, ended: false });
        return;
      }

      if (state.err) console.log('[ytm-player] video error:', state.err);
      if (state.fxMissing) this.applyEffects();

      const onTarget = state.videoId === expectedId;
      const inGrace = Date.now() - this.loadRequestedAt < 4000;

      if (!onTarget) {
        if (inGrace) {
          // Still switching: report buffering at 0 so the UI doesn't show stale progress
          this.onState({ currentTime: 0, duration: 0, isPlaying: false, isBuffering: true, ended: false });
          return;
        }
        // YouTube Music jumped to another track on its own (its autoplay): our track ended.
        if (!this.endedSent) {
          this.endedSent = true;
          this.onState({ currentTime: 0, duration: 0, isPlaying: false, isBuffering: false, ended: true });
        }
        return;
      }

      const ended = Boolean(state.ended);
      if (ended && this.endedSent) return;
      if (ended) this.endedSent = true;

      this.onState({
        currentTime: state.currentTime ?? 0,
        duration: state.duration ?? 0,
        isPlaying: Boolean(state.isPlaying),
        isBuffering: Boolean(state.isBuffering),
        ended,
      });
    } catch {
      // ignore transient navigation errors
    }
  }

  private stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private consentCookieSet = false;

  private async ensureConsentCookie() {
    if (this.consentCookieSet) return;
    try {
      await session.defaultSession.cookies.set({
        url: 'https://www.youtube.com',
        domain: '.youtube.com',
        name: 'SOCS',
        value: 'CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJmciACGgYIgLC_pwY',
        path: '/',
        secure: true,
        sameSite: 'lax',
        expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365,
      });
      this.consentCookieSet = true;
    } catch (err) {
      console.warn('[ytm-player] failed to set SOCS cookie:', err);
    }
  }

  /** Fast path: switch track inside the already-loaded YouTube Music app. */
  private async tryInPageLoad(videoId: string): Promise<boolean> {
    if (!this.win || this.win.isDestroyed()) return false;
    if (!this.win.webContents.getURL().startsWith('https://music.youtube.com')) return false;
    try {
      return Boolean(
        await this.win.webContents.executeJavaScript(`
          (() => {
            const p = document.getElementById('movie_player');
            if (!p || typeof p.loadVideoById !== 'function') return false;
            p.loadVideoById(${JSON.stringify(videoId)});
            const v = document.querySelector('video');
            if (v) { v.volume = ${this.desiredVolume}; v.muted = ${this.desiredMuted}; }
            return true;
          })();
        `)
      );
    } catch {
      return false;
    }
  }

  /** Checks a fast-path switch really took; resolves false if it should fall back. */
  private async confirmInPageLoad(videoId: string, token: number): Promise<boolean> {
    const deadline = Date.now() + 3500;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      if (token !== this.loadToken || !this.win || this.win.isDestroyed()) return true;
      try {
        const ok = await this.win.webContents.executeJavaScript(`
          (() => {
            const p = document.getElementById('movie_player');
            const v = document.querySelector('video');
            let id = null;
            try { id = p && p.getVideoData ? p.getVideoData().video_id : null; } catch (e) {}
            return id === ${JSON.stringify(videoId)} && !!v && v.readyState >= 2;
          })();
        `);
        if (ok) return true;
      } catch {
        // keep waiting
      }
    }
    return false;
  }

  private async navigateTo(videoId: string, token: number) {
    const win = this.ensureWindow();
    const url = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    console.log('[ytm-player] loading:', url);
    this.isNavigating = true;
    try {
      await win.loadURL(url);
    } finally {
      if (token === this.loadToken) this.isNavigating = false;
    }
  }

  async load(videoId: string) {
    const token = ++this.loadToken;
    this.lastVideoId = videoId;
    this.userPaused = false;
    this.endedSent = false;
    this.loadRequestedAt = Date.now();

    // If the warm-up is still running, let it finish: the page is almost ready
    if (this.warmPromise) await this.warmPromise.catch(() => {});
    if (token !== this.loadToken) return;

    await this.ensureConsentCookie();
    this.ensureWindow();

    if (await this.tryInPageLoad(videoId)) {
      console.log('[ytm-player] fast switch:', videoId);
      const ok = await this.confirmInPageLoad(videoId, token);
      if (ok || token !== this.loadToken) return;
      console.log('[ytm-player] fast switch did not start, falling back to navigation');
    }

    if (token !== this.loadToken) return;
    this.loadRequestedAt = Date.now();
    await this.navigateTo(videoId, token);
  }

  async play() {
    this.userPaused = false;
    this.endedSent = false;
    if (!this.win || this.win.isDestroyed()) {
      if (this.lastVideoId) await this.load(this.lastVideoId);
      return;
    }
    await this.win.webContents
      .executeJavaScript(`document.querySelector('video')?.play().catch(() => {});`)
      .catch(() => {});
  }

  async pause() {
    this.userPaused = true;
    if (!this.win || this.win.isDestroyed()) return;
    await this.win.webContents
      .executeJavaScript(`document.querySelector('video')?.pause();`)
      .catch(() => {});
  }

  async seekTo(seconds: number) {
    if (!this.win || this.win.isDestroyed()) return;
    const safe = Math.max(0, Number(seconds) || 0);
    this.endedSent = false;
    await this.win.webContents
      .executeJavaScript(`(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${safe}; })();`)
      .catch(() => {});
  }

  setVolume(volume: number) {
    this.desiredVolume = Math.max(0, Math.min(1, Number(volume) || 0));
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents
      .executeJavaScript(`(() => { const v = document.querySelector('video'); if (v) v.volume = ${this.desiredVolume}; })();`)
      .catch(() => {});
  }

  setMuted(muted: boolean) {
    this.desiredMuted = Boolean(muted);
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents
      .executeJavaScript(`(() => { const v = document.querySelector('video'); if (v) v.muted = ${this.desiredMuted}; })();`)
      .catch(() => {});
  }

  /** Bass boost, speed, reverb and 8D, applied live to the playing song. */
  setEffects(fx: Partial<AudioFx>) {
    const n = (x: unknown, min: number, max: number, d: number) => {
      const v = Number(x);
      return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d;
    };
    this.fx = {
      bass: n(fx?.bass, 0, 100, 0),
      speed: n(fx?.speed, 0.5, 1.5, 1),
      keepPitch: Boolean(fx?.keepPitch),
      reverb: n(fx?.reverb, 0, 100, 0),
      eightD: Boolean(fx?.eightD),
    };
    this.applyEffects();
  }

  private applyEffects() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.executeJavaScript(effectsScript(this.fx)).catch(() => {});
  }

  destroy() {
    this.stopPolling();
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
  }
}

/**
 * Re-points the page's media session (hardware media keys, Windows media
 * overlay) to Margin. YouTube Music re-registers its own handlers when tracks
 * change, so this runs every couple of seconds.
 */
function mediaSessionHookScript(): string {
  const p = JSON.stringify(MEDIA_KEY_PREFIX);
  return `
    try {
      if (navigator.mediaSession) {
        const ms = navigator.mediaSession;
        ms.setActionHandler('play', () => console.log(${p} + 'playpause'));
        ms.setActionHandler('pause', () => console.log(${p} + 'playpause'));
        ms.setActionHandler('nexttrack', () => console.log(${p} + 'next'));
        ms.setActionHandler('previoustrack', () => console.log(${p} + 'prev'));
      }
    } catch (e) {}
  `;
}

export interface AudioFx {
  bass: number;
  speed: number;
  keepPitch: boolean;
  reverb: number;
  eightD: boolean;
}

/** The Web Audio chain is only built once an effect that needs it is turned on. */
function needsChain(fx: AudioFx): boolean {
  return fx.bass > 0 || fx.reverb > 0 || fx.eightD;
}

/**
 * Runs inside the YouTube Music page. Routes the <video> through Web Audio.
 *
 * The bass is handled on its own band, so boosting it never pushes the rest
 * of the song down:
 *   video ─┬─ low band (< 150 Hz): boost → sub peak → soft ceiling ─┐
 *          └─ everything else, untouched ─────────────────────────────┴─ mix
 *   mix → dry / reverb → 8D panner → peak limiter → speakers
 * The two bands are split with a Linkwitz-Riley crossover, so at 0 % they sum
 * back to the original sound. Speed uses the element's own playbackRate.
 */
export function effectsScript(fx: AudioFx): string {
  return `
    (() => {
      const fx = ${JSON.stringify(fx)};
      const v = document.querySelector('video');
      if (!v) return false;
      v.preservesPitch = fx.keepPitch;
      if (Math.abs(v.playbackRate - fx.speed) > 0.001) v.playbackRate = fx.speed;

      const wanted = ${needsChain(fx)};
      if (!v.__mfx && !wanted) return true;

      if (!v.__mfx) {
        const ctx = window.__mfxCtx || (window.__mfxCtx = new AudioContext({ latencyHint: 'playback' }));
        const src = ctx.createMediaElementSource(v);
        const XO = 150;
        const filt = (type, freq, q) => {
          const f = ctx.createBiquadFilter();
          f.type = type;
          f.frequency.value = freq;
          f.Q.value = q;
          return f;
        };
        // crossover: two Butterworth stages per side = Linkwitz-Riley 4th order
        const lp1 = filt('lowpass', XO, Math.SQRT1_2), lp2 = filt('lowpass', XO, Math.SQRT1_2);
        const hp1 = filt('highpass', XO, Math.SQRT1_2), hp2 = filt('highpass', XO, Math.SQRT1_2);
        const lowGain = ctx.createGain();
        const sub = filt('peaking', 50, 0.9);
        // soft ceiling for the bass band: unchanged when quiet, rounds off near full level
        // (adds warm harmonics, so the bass is heard even on small speakers)
        const L = 4;
        const warmIn = ctx.createGain();
        warmIn.gain.value = 1 / L;
        const warmth = ctx.createWaveShaper();
        warmth.oversample = '4x';
        const curve = new Float32Array(4096);
        for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(L * ((i / (curve.length - 1)) * 2 - 1));
        warmth.curve = curve;
        const lowOut = ctx.createGain();
        const mix = ctx.createGain();
        src.connect(lp1).connect(lp2).connect(lowGain).connect(sub).connect(warmIn).connect(warmth).connect(lowOut).connect(mix);
        src.connect(hp1).connect(hp2).connect(mix);

        const dry = ctx.createGain();
        const wet = ctx.createGain();
        const conv = ctx.createConvolver();
        // generated "room": stereo noise fading out over 3 s
        const len = Math.floor(ctx.sampleRate * 3);
        const ir = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
          const d = ir.getChannelData(c);
          for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
        }
        conv.buffer = ir;
        const pan = ctx.createStereoPanner();
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.11;
        const lfoDepth = ctx.createGain();
        lfoDepth.gain.value = 0;
        lfo.connect(lfoDepth).connect(pan.pan);
        lfo.start();
        // only catches peaks, so the song keeps its loudness
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -1.5;
        limiter.knee.value = 1;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.12;
        mix.connect(dry).connect(pan);
        mix.connect(conv).connect(wet).connect(pan);
        pan.connect(limiter).connect(ctx.destination);
        v.__mfx = { ctx, lowGain, sub, dry, wet, lfoDepth };
      }

      const g = v.__mfx;
      const t = g.ctx.currentTime;
      const b = fx.bass / 100;
      const r = fx.reverb / 100;
      const db = (x) => Math.pow(10, x / 20);
      // bass: up to +18 dB on the low band, plus a sub peak; the soft ceiling keeps it clean
      g.lowGain.gain.setTargetAtTime(db(16 * b), t, 0.06);
      g.sub.gain.setTargetAtTime(4 * b, t, 0.06);
      g.wet.gain.setTargetAtTime(0.9 * r, t, 0.08);
      g.dry.gain.setTargetAtTime(1 - 0.35 * r, t, 0.08);
      g.lfoDepth.gain.setTargetAtTime(fx.eightD ? 0.9 : 0, t, 0.3);
      if (g.ctx.state === 'suspended') g.ctx.resume().catch(() => {});
      return true;
    })();
  `;
}
