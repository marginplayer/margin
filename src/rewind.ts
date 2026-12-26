import type { PlayStats, Track } from './types';

type StatsEntry = PlayStats[string];

/**
 * Plays per year for one song. Plays from before Rewind existed were only
 * counted in total: they go to the year the song was last played in.
 */
export function yearsSoFar(entry: StatsEntry | undefined): Record<string, number> {
  if (!entry) return {};
  const years = { ...(entry.years ?? {}) };
  const counted = Object.values(years).reduce((a, b) => a + b, 0);
  const uncounted = entry.count - counted;
  if (uncounted > 0) {
    const y = String(new Date(entry.lastPlayed).getFullYear());
    years[y] = (years[y] ?? 0) + uncounted;
  }
  return years;
}

export const mainArtist = (t: Track) => t.artist.split(',')[0].trim();

export interface RewindSong {
  track: Track;
  plays: number;
}
export interface RewindArtist {
  name: string;
  plays: number;
  minutes: number;
  track: Track; // their most played song, for the picture
}
export interface Rewind {
  year: number;
  plays: number;
  minutes: number;
  songs: number;
  artists: number;
  topSongs: RewindSong[];
  topArtists: RewindArtist[];
  /** share of the year's plays that went to the #1 artist (0..1) */
  topArtistShare: number;
  /** songs played only once: how much you explored */
  onePlaySongs: number;
}

export function buildRewind(stats: PlayStats, year: number): Rewind {
  const key = String(year);
  const songs: RewindSong[] = [];
  for (const entry of Object.values(stats)) {
    const plays = yearsSoFar(entry)[key] ?? 0;
    if (plays > 0) songs.push({ track: entry.track, plays });
  }
  songs.sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title));

  const artists = new Map<string, RewindArtist>();
  let plays = 0;
  let seconds = 0;
  for (const s of songs) {
    plays += s.plays;
    const sec = (s.track.duration || 180) * s.plays;
    seconds += sec;
    const name = mainArtist(s.track);
    if (!name || /unknown|inconnu/i.test(name)) continue;
    const a = artists.get(name) ?? { name, plays: 0, minutes: 0, track: s.track };
    a.plays += s.plays;
    a.minutes += sec / 60;
    artists.set(name, a);
  }
  const topArtists = [...artists.values()].sort((a, b) => b.plays - a.plays);

  return {
    year,
    plays,
    minutes: Math.round(seconds / 60),
    songs: songs.length,
    artists: artists.size,
    topSongs: songs.slice(0, 10),
    topArtists: topArtists.slice(0, 5),
    topArtistShare: plays && topArtists[0] ? topArtists[0].plays / plays : 0,
    onePlaySongs: songs.filter((s) => s.plays === 1).length,
  };
}

/** The year Rewind looks back on: this year in December, last year in January. */
export function rewindYear(now = new Date()): number | null {
  if (now.getMonth() === 11) return now.getFullYear();
  if (now.getMonth() === 0) return now.getFullYear() - 1;
  return null;
}
