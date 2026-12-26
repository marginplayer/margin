/**
 * Lyrics lookup, shared by the desktop app and the iPhone app. Each app passes
 * its own `http` function and cache (files on the desktop).
 */
import type { LyricLine, LyricWord, LyricsResult } from '../types';
import type { HttpFetch } from './http';

export interface LyricsCache {
  get(key: string): LyricsResult | null | Promise<LyricsResult | null>;
  set(key: string, value: LyricsResult): void;
}

export interface LyricsDeps {
  http: HttpFetch;
  cache: LyricsCache;
  /** Sent to the lyrics services, e.g. "Margin/0.1.12 (...)" */
  userAgent: string;
}

const LINE_TIME_RE = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const WORD_TIME_RE = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)/g;

function toSeconds(min: string, sec: string, frac?: string): number {
  const m = Number.parseInt(min, 10) || 0;
  const s = Number.parseInt(sec, 10) || 0;
  let f = 0;
  if (frac) {
    const padded = frac.padEnd(3, '0').slice(0, 3);
    f = (Number.parseInt(padded, 10) || 0) / 1000;
  }
  return m * 60 + s + f;
}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];

  for (const rawLine of lrc.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Ignore metadata tags like [ar:...], [ti:...], [offset:...]
    if (/^\[[a-zA-Z]+:.*\]$/.test(trimmed)) continue;

    const times: number[] = [];
    LINE_TIME_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LINE_TIME_RE.exec(trimmed)) !== null) {
      times.push(toSeconds(match[1], match[2], match[3]));
    }

    if (times.length === 0) continue;

    const textPart = trimmed.replace(LINE_TIME_RE, '').trim();

    // Parse enhanced word-level timestamps (<mm:ss.xx>word) if present
    let words: LyricWord[] | undefined;
    WORD_TIME_RE.lastIndex = 0;
    const parsedWords: LyricWord[] = [];
    let wMatch: RegExpExecArray | null;
    while ((wMatch = WORD_TIME_RE.exec(textPart)) !== null) {
      parsedWords.push({
        time: toSeconds(wMatch[1], wMatch[2], wMatch[3]),
        text: wMatch[4],
      });
    }

    const cleanText =
      parsedWords.length > 0
        ? parsedWords.map((w) => w.text).join('').trim()
        : textPart;

    if (parsedWords.length > 0) words = parsedWords;

    for (const time of times) {
      lines.push({ time, text: cleanText || '♪', words });
    }
  }

  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function cleanQuery(str: string): string {
  return str
    .replace(/\(.*?(official|video|audio|lyrics|visualizer|hd|4k|clip|remaster|feat\.|ft\.|slowed|reverb|sped up).*?\)/gi, '')
    .replace(/\[.*?(official|video|audio|lyrics|visualizer|hd|4k|clip|remaster).*?\]/gi, '')
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\s*vevo$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cache key of a song's lyrics (also the desktop cache's file name). */
export function lyricsCacheKey(title: string, artist: string): string {
  return `v3_${artist}__${title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 120);
}

export async function fetchLyrics(
  track: { videoId?: string; title: string; artist: string; album?: string; duration: number },
  { http, cache, userAgent }: LyricsDeps
): Promise<LyricsResult> {
  const cacheKey = lyricsCacheKey(track.title, track.artist);
  try {
    const cached = await cache.get(cacheKey);
    if (cached && cached.lines && cached.lines.length > 0) {
      return cached;
    }
  } catch {
    // ignore cache read errors
  }

  const titleClean = cleanQuery(track.title);
  const artistClean = cleanQuery(track.artist.split(',')[0].trim());

  const headers = {
    'User-Agent': userAgent,
  };

  let result: LyricsResult | null = null;

  const parseApiPayload = (data: any, source: string): LyricsResult | null => {
    if (!data) return null;
    if (typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim().length > 0) {
      const lines = parseLrc(data.syncedLyrics);
      if (lines.length > 0) {
        return { synced: true, source, lines };
      }
    }
    if (typeof data.plainLyrics === 'string' && data.plainLyrics.trim().length > 0) {
      const lines = data.plainLyrics
        .split(/\r?\n/)
        .map((t: string) => ({ time: -1, text: t.trim() }))
        .filter((l: LyricLine) => l.text.length > 0);
      if (lines.length > 0) {
        return { synced: false, source, lines, plainLyrics: data.plainLyrics };
      }
    }
    return null;
  };

  // 1. Primary: LastWave Lyrics API (clashgram.org) — try YouTube ID first, then title/artist/duration
  const clashSource = 'LastWave • clashgram.org';
  if (track.videoId) {
    try {
      const res = await http(
        `https://clashgram.org/api/get?yt_id=${encodeURIComponent(track.videoId)}`,
        { headers }
      );
      if (res.ok) {
        const parsed = parseApiPayload(await res.json(), clashSource);
        if (parsed) result = parsed;
      }
    } catch (err) {
      console.warn('clashgram yt_id lookup error:', err);
    }
  }

  if (!result || !result.synced) {
    try {
      const params = new URLSearchParams({
        track_name: titleClean,
        artist_name: artistClean,
      });
      if (track.duration > 0) params.set('duration', String(Math.round(track.duration)));
      const res = await http(`https://clashgram.org/api/get?${params.toString()}`, { headers });
      if (res.ok) {
        const parsed = parseApiPayload(await res.json(), clashSource);
        if (parsed && (parsed.synced || !result)) {
          result = parsed;
        }
      }
    } catch (err) {
      console.warn('clashgram get error:', err);
    }
  }

  // Score synced LRC candidates: prefer closest duration and well-spread timestamps
  const scoreSyncedCandidate = (c: any): number => {
    const lines = parseLrc(c.syncedLyrics);
    if (lines.length < 3) return -1000;
    let score = Math.min(lines.length, 60);
    if (track.duration > 0 && typeof c.duration === 'number') {
      const diff = Math.abs(c.duration - track.duration);
      score -= diff * 2;
    }
    // Penalize broken LRCs whose first line jumps way too late or lines are crammed together
    const span = lines[lines.length - 1].time - lines[0].time;
    if (track.duration > 60 && lines[0].time > track.duration * 0.35) score -= 80;
    if (track.duration > 60 && span < track.duration * 0.3) score -= 80;
    // Slight bonus if track title matches closely
    if (typeof c.trackName === 'string' && c.trackName.toLowerCase().includes(titleClean.toLowerCase())) {
      score += 20;
    }
    return score;
  };

  // 2. Fallback: Search LRCLIB so we can pick the highest quality synced LRC
  if (!result || !result.synced) {
    try {
      const q = encodeURIComponent(`${titleClean} ${artistClean}`);
      const res = await http(`https://lrclib.net/api/search?q=${q}`, { headers });
      if (res.ok) {
        const candidates: any[] = await res.json();
        if (Array.isArray(candidates) && candidates.length > 0) {
          const synced = candidates
            .filter((c) => typeof c.syncedLyrics === 'string' && c.syncedLyrics.trim().length > 0)
            .map((c) => ({ c, score: scoreSyncedCandidate(c) }))
            .sort((a, b) => b.score - a.score);

          if (synced.length > 0) {
            const lines = parseLrc(synced[0].c.syncedLyrics);
            if (lines.length > 0) {
              result = { synced: true, source: 'LRCLIB', lines };
            }
          } else if (!result && candidates[0]?.plainLyrics) {
            result = parseApiPayload(candidates[0], 'LRCLIB');
          }
        }
      }
    } catch (err) {
      console.warn('LRCLIB search error:', err);
    }
  }

  // 2. Fallback: exact /api/get without strict album_name
  if (!result || !result.synced) {
    try {
      const params = new URLSearchParams({
        track_name: titleClean,
        artist_name: artistClean,
      });
      if (track.duration > 0) params.set('duration', String(Math.round(track.duration)));
      const res = await http(`https://lrclib.net/api/get?${params.toString()}`, { headers });
      if (res.ok) {
        const data: any = await res.json();
        if (data?.syncedLyrics) {
          const lines = parseLrc(data.syncedLyrics);
          if (lines.length > 0) {
            result = { synced: true, source: 'LRCLIB', lines };
          }
        } else if (!result && data?.plainLyrics) {
          result = {
            synced: false,
            source: 'LRCLIB',
            lines: data.plainLyrics
              .split(/\r?\n/)
              .map((t: string) => ({ time: -1, text: t.trim() }))
              .filter((l: LyricLine) => l.text.length > 0),
            plainLyrics: data.plainLyrics,
          };
        }
      }
    } catch (err) {
      console.warn('LRCLIB exact get error:', err);
    }
  }

  // 3. Fallback: lyrics.ovh (plain lyrics)
  if (!result) {
    try {
      const res = await http(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(artistClean)}/${encodeURIComponent(titleClean)}`,
        { headers }
      );
      if (res.ok) {
        const data: any = await res.json();
        if (typeof data?.lyrics === 'string' && data.lyrics.trim().length > 0) {
          result = {
            synced: false,
            source: 'lyrics.ovh',
            lines: data.lyrics
              .split(/\r?\n/)
              .map((t: string) => ({ time: -1, text: t.trim() }))
              .filter((l: LyricLine) => l.text.length > 0),
            plainLyrics: data.lyrics,
          };
        }
      }
    } catch (err) {
      console.warn('lyrics.ovh error:', err);
    }
  }

  console.log(
    `[lyrics] "${titleClean}" - "${artistClean}" -> ${result ? `${result.source} synced=${result.synced} lines=${result.lines.length}` : 'NOT FOUND'}`
  );

  if (result && result.lines.length > 0) {
    try {
      cache.set(cacheKey, result);
    } catch {
      // ignore cache write errors
    }
    return result;
  }

  return {
    synced: false,
    source: 'none',
    lines: [],
  };
}
