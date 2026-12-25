/**
 * Extracts a vibrant ambient RGB color from an album cover image URL.
 * Falls back gracefully to a deep indigo accent if CORS blocks pixel reads.
 */
export async function extractDominantColor(imageUrl: string): Promise<[number, number, number]> {
  const fallback: [number, number, number] = [99, 102, 241];
  if (!imageUrl) return fallback;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';

    const timer = window.setTimeout(() => resolve(fallback), 3000);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        const size = 24;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(fallback);

        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let bestR = fallback[0];
        let bestG = fallback[1];
        let bestB = fallback[2];
        let bestScore = -1;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r + g + b) / 3 / 255;

          // Avoid near-black and near-white pixels; prefer rich saturated hues
          if (lum < 0.14 || lum > 0.88) continue;
          const score = sat * 1.8 + (1 - Math.abs(lum - 0.48)) * 0.6;
          if (score > bestScore) {
            bestScore = score;
            bestR = r;
            bestG = g;
            bestB = b;
          }
        }

        resolve([bestR, bestG, bestB]);
      } catch {
        resolve(fallback);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(fallback);
    };

    img.src = imageUrl;
  });
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
