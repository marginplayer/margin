import type { Playlist } from './components/Sidebar';
import type { PlayStats, Track } from './types';

/** What gets synced for a signed-in user. Settings stay per computer. */
export interface Library {
  v: 1;
  liked: Track[];
  playlists: Playlist[];
  recent: Track[];
  stats: PlayStats;
}

export const EMPTY_LIBRARY: Library = { v: 1, liked: [], playlists: [], recent: [], stats: {} };

const RECENT_CAP = 25;

/**
 * Three-way merge of a list: `base` is what both sides agreed on at the last
 * sync. An item removed on either side since then stays removed; items added
 * on either side are kept. Order follows `local`, with remote additions first
 * (lists are newest-first).
 */
export function merge3<T>(base: T[], local: T[], remote: T[], key: (t: T) => string): T[] {
  const baseKeys = new Set(base.map(key));
  const localKeys = new Set(local.map(key));
  const remoteKeys = new Set(remote.map(key));

  const keep = (k: string) => {
    const inLocal = localKeys.has(k);
    const inRemote = remoteKeys.has(k);
    if (baseKeys.has(k)) return inLocal && inRemote; // deleted on one side → gone
    return inLocal || inRemote; // new on either side → kept
  };

  const remoteAdded = remote.filter((t) => !baseKeys.has(key(t)) && !localKeys.has(key(t)));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const t of [...remoteAdded, ...local, ...remote]) {
    const k = key(t);
    if (seen.has(k) || !keep(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

const byVideo = (t: Track) => t.videoId;

function mergePlaylists(base: Playlist[], local: Playlist[], remote: Playlist[]): Playlist[] {
  const baseById = new Map(base.map((p) => [p.id, p]));
  const remoteById = new Map(remote.map((p) => [p.id, p]));
  const localById = new Map(local.map((p) => [p.id, p]));

  return merge3(base, local, remote, (p) => p.id).map((p) => {
    const b = baseById.get(p.id);
    const l = localById.get(p.id);
    const r = remoteById.get(p.id);
    if (!l || !r) return l ?? r ?? p; // only exists on one side
    const name = b && l.name === b.name ? r.name : l.name; // a rename wins over no change
    return { ...l, name, tracks: merge3(b?.tracks ?? [], l.tracks, r.tracks, byVideo) };
  });
}

function mergeStats(local: PlayStats, remote: PlayStats): PlayStats {
  const out: PlayStats = { ...remote };
  for (const [id, l] of Object.entries(local)) {
    const r = out[id];
    if (!r) {
      out[id] = l;
      continue;
    }
    const newer = l.lastPlayed >= r.lastPlayed ? l : r;
    // Counts can't be added safely (both sides contain the shared past): keep the larger
    const years: Record<string, number> = { ...r.years };
    for (const [y, n] of Object.entries(l.years ?? {})) years[y] = Math.max(years[y] ?? 0, n);
    out[id] = {
      track: newer.track,
      count: Math.max(l.count, r.count),
      lastPlayed: newer.lastPlayed,
      ...(Object.keys(years).length ? { years } : {}),
    };
  }
  return out;
}

export function mergeLibraries(base: Library, local: Library, remote: Library): Library {
  const stats = mergeStats(local.stats, remote.stats);
  const lastPlayed = (t: Track) => stats[t.videoId]?.lastPlayed ?? 0;
  const recent = merge3(base.recent, local.recent, remote.recent, byVideo)
    .sort((a, b) => lastPlayed(b) - lastPlayed(a))
    .slice(0, RECENT_CAP);

  return {
    v: 1,
    liked: merge3(base.liked, local.liked, remote.liked, byVideo),
    playlists: mergePlaylists(base.playlists, local.playlists, remote.playlists),
    recent,
    stats,
  };
}

/** Accepts only what looks like a library, so a bad server reply can't wipe anything. */
export function asLibrary(raw: unknown): Library | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Library>;
  const isTrack = (t: unknown): t is Track =>
    !!t && typeof (t as Track).videoId === 'string' && typeof (t as Track).title === 'string';
  const tracks = (x: unknown) => (Array.isArray(x) ? x.filter(isTrack) : []);
  return {
    v: 1,
    liked: tracks(r.liked),
    playlists: Array.isArray(r.playlists)
      ? r.playlists
          .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
          .map((p) => ({ id: p.id, name: p.name, tracks: tracks(p.tracks) }))
      : [],
    recent: tracks(r.recent),
    stats: r.stats && typeof r.stats === 'object' && !Array.isArray(r.stats) ? (r.stats as PlayStats) : {},
  };
}

export const sameLibrary = (a: Library, b: Library) => JSON.stringify(a) === JSON.stringify(b);
