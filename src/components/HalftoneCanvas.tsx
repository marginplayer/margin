import { useEffect, useRef } from 'react';

interface WaveOrbProps {
  isPlaying: boolean;
  theme: 'dark' | 'light';
}

/**
 * Animated halftone dot-matrix ring for the "My Wave" hero banner.
 */
export function WaveOrbCanvas({ isPlaying, theme }: WaveOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(isPlaying);
  const themeRef = useRef(theme);
  playingRef.current = isPlaying;
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = 420;
    const height = 240;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const draw = () => {
      phase += playingRef.current ? 0.032 : 0.012;
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.56;
      const cy = height * 0.5;
      const spacing = 8;
      const dotColor = themeRef.current === 'dark' ? '217, 242, 184' : '17, 17, 20';

      for (let y = spacing / 2; y < height; y += spacing) {
        for (let x = spacing / 2; x < width; x += spacing) {
          const dx = (x - cx) / 1.45;
          const dy = y - cy;
          const dist = Math.hypot(dx, dy);
          const angle = Math.atan2(dy, dx);

          // Organic breathing double-ring wave shape
          const wave =
            Math.sin(angle * 2 + phase * 1.4) * 10 +
            Math.cos(angle * 3 - phase * 0.9) * 6;
          const ringRadius = 56 + wave * (playingRef.current ? 1.35 : 0.85);
          const band = Math.exp(-Math.pow((dist - ringRadius) / 28, 2));

          // Inner diagonal ribbon sheen like an abstract eye
          const ribbonDist = Math.abs(Math.sin(angle + 0.65) * dist - Math.sin(phase) * 5);
          const innerMask = dist < 44 ? Math.exp(-Math.pow(ribbonDist / 16, 2)) * 0.48 : 0;

          // Outer halftone fade
          const outerFade = Math.max(0, 1 - Math.max(0, dist - 78) / 48);
          const intensity = Math.min(1, (band * 0.96 + innerMask) * outerFade);

          if (intensity < 0.08) continue;

          const r = 1.0 + intensity * 2.55;
          const alpha = 0.14 + intensity * (themeRef.current === 'dark' ? 0.82 : 0.52);

          ctx.fillStyle = `rgba(${dotColor}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return <canvas ref={canvasRef} className="wave-orb-canvas" aria-hidden="true" />;
}

interface MixCoverProps {
  seed: number;
  baseBg: string;
  dotRgb: string;
  accentRgb: string;
}

/**
 * Procedural halftone dot-matrix artwork for Daily Mix cards.
 */
export function MixCoverCanvas({ seed, baseBg, dotRgb, accentRgb }: MixCoverProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 220;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    // Base matte gradient
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, baseBg);
    grad.addColorStop(1, '#0b0b0e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Deterministic pseudo-random helper
    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
      return n - Math.floor(n);
    };

    const step = 7;
    for (let y = step / 2; y < size; y += step) {
      for (let x = step / 2; x < size; x += step) {
        const nx = x / size - 0.5;
        const ny = y / size - 0.44;
        const d = Math.hypot(nx, ny);

        let shape = 0;
        if (seed % 5 === 0) {
          // Silhouette swirl
          shape = Math.sin(nx * 9 + seed) * Math.cos(ny * 8 - seed) * 0.5 + 0.5;
          shape *= Math.max(0, 1 - d * 1.4);
        } else if (seed % 5 === 1) {
          // Scattered diagonal constellations
          shape = hash(Math.floor(x / step), Math.floor(y / step)) > 0.68 ? 0.92 : 0.14;
          shape *= Math.max(0.2, 1 - ny * 0.7);
        } else if (seed % 5 === 2) {
          // Geometric Roman pillars
          const col = Math.abs(Math.sin(nx * 14));
          shape = col > 0.55 && ny > -0.35 && ny < 0.25 ? 0.95 : 0.22;
        } else if (seed % 5 === 3) {
          // Organic cloud blobs
          const b1 = Math.exp(-Math.pow(Math.hypot(nx + 0.15, ny + 0.08) / 0.28, 2));
          const b2 = Math.exp(-Math.pow(Math.hypot(nx - 0.18, ny - 0.04) / 0.22, 2));
          shape = Math.min(1, b1 + b2 * 0.9);
        } else {
          // Twin rounded emblem
          const l = Math.exp(-Math.pow(Math.hypot(nx + 0.18, ny + 0.04) / 0.18, 2));
          const r = Math.exp(-Math.pow(Math.hypot(nx - 0.18, ny + 0.04) / 0.18, 2));
          shape = Math.max(l, r);
        }

        const noise = hash(x, y) * 0.16;
        const val = Math.min(1, Math.max(0, shape + noise));
        const rad = 0.75 + val * 2.15;
        const useAccent = val > 0.66;
        ctx.fillStyle = `rgba(${useAccent ? accentRgb : dotRgb}, ${(0.18 + val * 0.68).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Bottom scrim for crisp "MIX N" legibility
    const scrim = ctx.createLinearGradient(0, size * 0.58, 0, size);
    scrim.addColorStop(0, 'rgba(0,0,0,0)');
    scrim.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, size * 0.58, size, size * 0.42);
  }, [seed, baseBg, dotRgb, accentRgb]);

  return <canvas ref={canvasRef} className="mix-cover-canvas" aria-hidden="true" />;
}
