import type { Track } from './types';

/**
 * What Margin learns about your taste, kept on this computer.
 * Every signal nudges a score: finishing a song or liking it pulls its artist
 * up, skipping it in the first seconds pushes it down. Older signals slowly
 * fade so the radio follows what you like *now*.
 */
export interface TasteTrack {
  track: Track;
  score: number;
  plays: number;
  skips: number;
  last: number;
}

export interface Taste {
  v: 1;
  artists: Record<string, number>;
  tracks: Record<string, TasteTrack>;
}

const KEY = 'margin_taste_v1';
const FADE = 0.985; // applied to every score on each new signal
const MAX_TRACKS = 600;

export const artistKey = (t: Pick<Track, 'artist'>) => t.artist.split(',')[0].trim().toLowerCase();

export function emptyTaste(): Taste {
  return { v: 1, artists: {}, tracks: {} };
}

export function loadTaste(): Taste {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.v === 1 && raw.artists && raw.tracks) return raw as Taste;
  } catch {
    // ignore
  }
  return emptyTaste();
}

export function saveTaste(taste: Taste) {
  try {
    localStorage.setItem(KEY, JSON.stringify(taste));
  } catch {
    // ignore
  }
}

function fade(taste: Taste) {
  for (const k of Object.keys(taste.artists)) {
    taste.artists[k] *= FADE;
    if (Math.abs(taste.artists[k]) < 0.02) delete taste.artists[k];
  }
  for (const t of Object.values(taste.tracks)) t.score *= FADE;
}

function bump(taste: Taste, track: Track, trackDelta: number, artistDelta: number, kind: 'play' | 'skip' | 'like') {
  fade(taste);
  const a = artistKey(track);
  if (a) taste.artists[a] = (taste.artists[a] ?? 0) + artistDelta;
  const entry = taste.tracks[track.videoId] ?? { track, score: 0, plays: 0, skips: 0, last: 0 };
  entry.track = track;
  entry.score += trackDelta;
  entry.last = Date.now();
  if (kind === 'play') entry.plays += 1;
  if (kind === 'skip') entry.skips += 1;
  taste.tracks[track.videoId] = entry;

  // keep the profile small: drop the least relevant tracks
  const ids = Object.keys(taste.tracks);
  if (ids.length > MAX_TRACKS) {
    ids
      .sort((x, y) => Math.abs(taste.tracks[x].score) - Math.abs(taste.tracks[y].score))
      .slice(0, ids.length - MAX_TRACKS)
      .forEach((id) => delete taste.tracks[id]);
  }
}

/**
 * Records how much of a song was heard before moving on.
 * `listened` and `duration` are in seconds.
 */
export function recordListen(taste: Taste, track: Track, listened: number, duration: number): 'play' | 'skip' | 'none' {
  const fraction = duration > 0 ? listened / duration : 0;
  if (fraction >= 0.6 || listened >= 150) {
    bump(taste, track, 1, 1, 'play');
    return 'play';
  }
  if (listened < 30 && fraction < 0.3) {
    // an early skip says more than a late one
    const weight = listened < 10 ? 1 : 0.6;
    bump(taste, track, -1.5 * weight, -0.7 * weight, 'skip');
    return 'skip';
  }
  return 'none';
}

export function recordLike(taste: Taste, track: Track, liked: boolean) {
  bump(taste, track, liked ? 3 : -2, liked ? 2 : -1, 'like');
}

/** Gives the profile a starting point from an existing library (first run). */
export function seedTaste(taste: Taste, liked: Track[], plays: Array<{ track: Track; count: number }>) {
  if (Object.keys(taste.artists).length > 0) return;
  for (const t of liked) {
    const a = artistKey(t);
    taste.artists[a] = (taste.artists[a] ?? 0) + 2;
    taste.tracks[t.videoId] = { track: t, score: 3, plays: 0, skips: 0, last: 0 };
  }
  for (const { track, count } of plays) {
    const a = artistKey(track);
    taste.artists[a] = (taste.artists[a] ?? 0) + Math.min(count, 5);
    const e = taste.tracks[track.videoId] ?? { track, score: 0, plays: 0, skips: 0, last: 0 };
    e.score += Math.min(count, 5);
    e.plays += count;
    taste.tracks[track.videoId] = e;
  }
}

/** The songs you like most right now, best first. */
export function favouriteTracks(taste: Taste): Track[] {
  return Object.values(taste.tracks)
    .filter((t) => t.score > 0.5 && t.skips < 2)
    .sort((a, b) => b.score - a.score)
    .map((t) => t.track);
}
