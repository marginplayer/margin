import fs from 'node:fs';
import path from 'node:path';
import type { LyricsResult } from '../src/types';
import { fetchLyrics as fetchLyricsShared, type LyricsCache } from '../src/core/lyrics';

export { parseLrc } from '../src/core/lyrics';

/** Lyrics are cached as one JSON file per song in `cacheDir`. */
function fileCache(cacheDir: string): LyricsCache {
  const file = (key: string) => path.join(cacheDir, `${key}.json`);
  return {
    get(key) {
      fs.mkdirSync(cacheDir, { recursive: true });
      const f = file(key);
      if (!fs.existsSync(f)) return null;
      return JSON.parse(fs.readFileSync(f, 'utf-8')) as LyricsResult;
    },
    set(key, value) {
      fs.writeFileSync(file(key), JSON.stringify(value), 'utf-8');
    },
  };
}

export function fetchLyrics(
  track: { videoId?: string; title: string; artist: string; album?: string; duration: number },
  cacheDir: string
): Promise<LyricsResult> {
  return fetchLyricsShared(track, {
    http: fetch,
    cache: fileCache(cacheDir),
    userAgent: 'Margin/0.1.12 (https://github.com/marginplayer/margin)',
  });
}
