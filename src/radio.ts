import { artistKey, favouriteTracks, Taste } from './taste';
import type { Track } from './types';

/**
 * Margin Radio: an endless queue that adapts as you listen.
 *
 * - It starts from songs you love (weighted at random, so it's never the same).
 * - Each refill grows from the last songs you *actually* enjoyed in this session
 *   (finished or liked), so the radio drifts towards what keeps you listening,
 *   and away from what you skip.
 * - Candidates come from YouTube Music's related songs, then get ranked by your
 *   taste, with a share of unknown artists to keep discovering.
 */

export type FetchRelated = (videoId: string) => Promise<Track[]>;

export interface RadioState {
  /** Everything played or queued this session, never repeated */
  seen: Set<string>;
  /** Songs that went down well this session (finished or liked), newest last */
  good: Track[];
  /** Artists skipped this session, with how many times */
  skippedArtists: Map<string, number>;
}

export function newRadioState(): RadioState {
  return { seen: new Set(), good: [], skippedArtists: new Map() };
}

const EXPLORE_SHARE = 0.3; // part of each batch saved for artists you don't know yet
const MAX_PER_ARTIST = 2; // per batch, so it never turns into one artist on loop

/** Picks `n` items at random, the higher the weight the likelier. */
export function weightedSample<T>(items: T[], weight: (t: T) => number, n: number, rand = Math.random): T[] {
  const pool = items.map((item) => ({ item, w: Math.max(0.0001, weight(item)) }));
  const out: T[] = [];
  while (out.length < n && pool.length > 0) {
    const total = pool.reduce((s, p) => s + p.w, 0);
    let r = rand() * total;
    let i = 0;
    while (i < pool.length - 1 && r > pool[i].w) {
      r -= pool[i].w;
      i++;
    }
    out.push(pool[i].item);
    pool.splice(i, 1);
  }
  return out;
}

/** Scores and orders candidates for the queue. Pure, so it can be tested. */
export function rankCandidates(
  candidates: Track[],
  taste: Taste,
  state: RadioState,
  size: number,
  rand = Math.random
): Track[] {
  const unique = new Map<string, Track>();
  for (const t of candidates) {
    if (!t?.videoId || state.seen.has(t.videoId) || unique.has(t.videoId)) continue;
    const known = taste.tracks[t.videoId];
    if (known && (known.skips >= 2 || known.score < -1.5)) continue; // you keep skipping it
    unique.set(t.videoId, t);
  }

  const artistScore = (t: Track) => {
    const a = artistKey(t);
    const sessionSkips = state.skippedArtists.get(a) ?? 0;
    return (taste.artists[a] ?? 0) - sessionSkips * 2;
  };
  const list = [...unique.values()].filter((t) => artistScore(t) > -3);

  const familiar = list.filter((t) => artistScore(t) > 0.3);
  const fresh = list.filter((t) => artistScore(t) <= 0.3);

  const exploreCount = Math.round(size * EXPLORE_SHARE);
  const pickedFamiliar = weightedSample(familiar, (t) => 1 + artistScore(t), size - Math.min(exploreCount, fresh.length), rand);
  const pickedFresh = weightedSample(fresh, () => 1, size - pickedFamiliar.length, rand);

  // interleave so discoveries are spread out, and cap songs per artist
  const out: Track[] = [];
  const perArtist = new Map<string, number>();
  const a = [...pickedFamiliar];
  const b = [...pickedFresh];
  while ((a.length || b.length) && out.length < size) {
    for (const src of [a, a, b]) {
      const t = src.shift();
      if (!t) continue;
      const k = artistKey(t);
      if ((perArtist.get(k) ?? 0) >= MAX_PER_ARTIST) continue;
      perArtist.set(k, (perArtist.get(k) ?? 0) + 1);
      out.push(t);
      if (out.length >= size) break;
    }
  }
  return out;
}

async function relatedOf(seeds: Track[], fetchRelated: FetchRelated): Promise<Track[]> {
  const lists = await Promise.all(seeds.map((s) => fetchRelated(s.videoId).catch(() => [] as Track[])));
  return lists.flat();
}

/** First batch: grown from a few songs you love, picked at random. */
export async function startRadio(
  taste: Taste,
  state: RadioState,
  fallbackSeeds: Track[],
  fetchRelated: FetchRelated,
  size = 12
): Promise<Track[]> {
  const favourites = favouriteTracks(taste);
  const pool = favourites.length >= 3 ? favourites.slice(0, 40) : [...favourites, ...fallbackSeeds];
  const seeds = weightedSample(pool, (t) => 1 + Math.max(0, taste.tracks[t.videoId]?.score ?? 1), 3);
  if (seeds.length === 0) return [];
  const candidates = await relatedOf(seeds, fetchRelated);
  const batch = rankCandidates(candidates, taste, state, size);
  // open with one of your favourites so it feels like *your* radio
  const opener = seeds.find((s) => !state.seen.has(s.videoId));
  const result = opener ? [opener, ...batch.filter((t) => t.videoId !== opener.videoId)] : batch;
  result.forEach((t) => state.seen.add(t.videoId));
  return result;
}

/** Next batch: grown from what you enjoyed most recently, plus one favourite. */
export async function refillRadio(
  taste: Taste,
  state: RadioState,
  current: Track | null,
  fetchRelated: FetchRelated,
  size = 10
): Promise<Track[]> {
  const recentGood = state.good.slice(-3);
  const favourites = favouriteTracks(taste).slice(0, 30);
  const seeds = [
    ...recentGood.slice(-2),
    ...weightedSample(favourites, () => 1, 1),
    ...(recentGood.length === 0 && current ? [current] : []),
  ];
  const unique = [...new Map(seeds.map((s) => [s.videoId, s])).values()].slice(0, 3);
  if (unique.length === 0) return [];
  const batch = rankCandidates(await relatedOf(unique, fetchRelated), taste, state, size);
  batch.forEach((t) => state.seen.add(t.videoId));
  return batch;
}

/** Feeds a listening signal from this session back into the radio. */
export function noteRadioSignal(state: RadioState, track: Track, signal: 'play' | 'skip' | 'like' | 'none') {
  state.seen.add(track.videoId);
  if (signal === 'play' || signal === 'like') {
    state.good = [...state.good.filter((t) => t.videoId !== track.videoId), track].slice(-12);
  } else if (signal === 'skip') {
    const k = artistKey(track);
    state.skippedArtists.set(k, (state.skippedArtists.get(k) ?? 0) + 1);
    state.good = state.good.filter((t) => t.videoId !== track.videoId);
  }
}
