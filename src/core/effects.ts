/**
 * Sound effects (bass boost, speed, reverb, 8D), shared by the desktop app and
 * the iPhone app. `applyEffects` runs inside the YouTube Music page.
 */
import type { AudioEffects } from '../types';

export type AudioFx = AudioEffects;

/** The Web Audio chain is only built once an effect that needs it is turned on. */
export function needsChain(fx: AudioFx): boolean {
  return fx.bass > 0 || fx.reverb > 0 || fx.eightD;
}

/**
 * Runs inside the YouTube Music page. Routes the <video> through Web Audio.
 * It must stay self-contained (no outside helpers): the desktop app sends its
 * source text to the page.
 *
 * The bass is handled on its own band, so boosting it never pushes the rest
 * of the song down:
 *   video ─┬─ low band (< 150 Hz): boost → sub peak → soft ceiling ─┐
 *          └─ everything else, untouched ─────────────────────────────┴─ mix
 *   mix → dry / reverb → 8D panner → peak limiter → speakers
 * The two bands are split with a Linkwitz-Riley crossover, so at 0 % they sum
 * back to the original sound. Speed uses the element's own playbackRate.
 */
export function applyEffects(fx: AudioFx): boolean {
  const v = document.querySelector('video') as (HTMLVideoElement & { __mfx?: any }) | null;
  if (!v) return false;
  v.preservesPitch = fx.keepPitch;
  if (Math.abs(v.playbackRate - fx.speed) > 0.001) v.playbackRate = fx.speed;

  const wanted = fx.bass > 0 || fx.reverb > 0 || fx.eightD;
  if (!v.__mfx && !wanted) return true;

  if (!v.__mfx) {
    const w = window as unknown as { __mfxCtx?: AudioContext };
    const ctx = w.__mfxCtx || (w.__mfxCtx = new AudioContext({ latencyHint: 'playback' }));
    const src = ctx.createMediaElementSource(v);
    const XO = 150;
    const filt = (type: BiquadFilterType, freq: number, q: number) => {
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
  const db = (x: number) => Math.pow(10, x / 20);
  // bass: up to +18 dB on the low band, plus a sub peak; the soft ceiling keeps it clean
  g.lowGain.gain.setTargetAtTime(db(16 * b), t, 0.06);
  g.sub.gain.setTargetAtTime(4 * b, t, 0.06);
  g.wet.gain.setTargetAtTime(0.9 * r, t, 0.08);
  g.dry.gain.setTargetAtTime(1 - 0.35 * r, t, 0.08);
  g.lfoDepth.gain.setTargetAtTime(fx.eightD ? 0.9 : 0, t, 0.3);
  if (g.ctx.state === 'suspended') g.ctx.resume().catch(() => {});
  return true;
}

/** The effects as a script for `executeJavaScript` (desktop). */
export function effectsScript(fx: AudioFx): string {
  return `(${applyEffects.toString()})(${JSON.stringify(fx)});`;
}
