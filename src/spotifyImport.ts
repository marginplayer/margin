/**
 * Import from Spotify: finds each song of a Spotify list on YouTube Music.
 *
 * For every song, Margin searches YouTube Music for "title artist" and keeps
 * the result that best matches the title, the artist and the length. Songs with
 * no good match are left out and listed, so the user can look for them.
 */
import type { SpotifyTrack, Track } from './types';

/** "Song (feat. X) - Remastered 2011" → "song" */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[([][^)\]]*(feat\.?|ft\.?|with|remaster|version|edit|mix|live|mono|stereo|deluxe)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo|from|single).*$/i, '')
    .trim();
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/g, ' ')
    .trim();

const words = (s: string) => new Set(norm(s).split(' ').filter(Boolean));

/** share of the words of `a` found in `b` */
function overlap(a: string, b: string): number {
  const wa = words(a);
  if (wa.size === 0) return 0;
  const wb = words(b);
  let n = 0;
  wa.forEach((w) => wb.has(w) && n++);
  return n / wa.size;
}

/** 0 (no match) to about 1 (same song) */
export function matchScore(want: SpotifyTrack, got: Track): number {
  const title = cleanTitle(want.title);
  const t = Math.max(overlap(title, got.title), norm(got.title).includes(norm(title)) ? 1 : 0);
  const artistText = `${got.artist} ${got.title}`;
  const a = want.artists.length ? Math.max(...want.artists.map((x) => overlap(x, artistText))) : 0.5;
  let d = 0.5;
  if (want.durationMs > 0 && got.duration > 0) {
    const diff = Math.abs(want.durationMs / 1000 - got.duration);
    d = diff <= 3 ? 1 : diff <= 10 ? 0.8 : diff <= 30 ? 0.4 : 0;
  }
  // covers, karaoke and the like, unless the Spotify title asks for them
  const extra = /karaoke|instrumental|cover|8d audio|slowed|sped up|nightcore|reverb/i;
  const penalty = extra.test(got.title) && !extra.test(want.title) ? 0.35 : 0;
  return t * 0.5 + a * 0.3 + d * 0.2 - penalty;
}

export const MATCH_MIN = 0.55;

export interface ImportProgress {
  done: number;
  total: number;
  found: Track[];
  missing: SpotifyTrack[];
}

/** Searches YouTube Music for every song, a few at a time, in the list's order. */
export async function findOnYouTube(
  list: SpotifyTrack[],
  search: (query: string) => Promise<Track[]>,
  onProgress: (p: ImportProgress) => void,
  cancelled: () => boolean
): Promise<ImportProgress> {
  const results: Array<Track | null> = new Array(list.length).fill(undefined);
  let next = 0;
  let done = 0;
  const snapshot = (): ImportProgress => ({
    done,
    total: list.length,
    found: results.filter((r): r is Track => Boolean(r)),
    missing: list.filter((_, i) => results[i] === null),
  });

  const worker = async () => {
    while (next < list.length && !cancelled()) {
      const i = next++;
      const want = list[i];
      let best: Track | null = null;
      try {
        const query = `${cleanTitle(want.title)} ${want.artists[0] ?? ''}`.trim();
        let score = 0;
        for (const r of (await search(query)).slice(0, 8)) {
          const s = matchScore(want, r);
          if (s > score) {
            score = s;
            best = r;
          }
        }
        if (score < MATCH_MIN) best = null;
      } catch {
        best = null;
      }
      results[i] = best;
      done++;
      onProgress(snapshot());
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return snapshot();
}

/**
 * A pasted list: Spotify song links (copied from the Spotify app with
 * Ctrl+A, Ctrl+C), or lines like "Artist - Title".
 */
export function parsePastedList(text: string): Array<{ link: string } | SpotifyTrack> {
  const out: Array<{ link: string } | SpotifyTrack> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/open\.spotify\.com\/(intl-[a-z-]+\/)?track\/|^spotify:track:/i.test(line)) {
      out.push({ link: line });
      continue;
    }
    // "1. Artist - Title", "Artist – Title", "Title"
    const clean = line.replace(/^\d+[.)]\s+/, '');
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clean);
    out.push(m ? { title: m[2], artists: [m[1]], durationMs: 0 } : { title: clean, artists: [], durationMs: 0 });
  }
  return out;
}
