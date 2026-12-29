import { ChevronLeft, ChevronRight, Heart, ListMusic, Pause, Play, Radio, Shuffle } from 'lucide-react';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { ArtistRef, PlayStats, Track } from '../types';
import { splitArtists, useNav } from '../nav';
import { useAccount } from '../useAccount';
import { Artwork } from './Artwork';
import './HomeView.css';
import './RewindView.css';
import { buildRewind, rewindYear } from '../rewind';
import type { AppView, Playlist } from './Sidebar';

interface HomeViewProps {
  recentTracks: Track[];
  likedTracks: Track[];
  playlists: Playlist[];
  showSuggestions: boolean;
  playStats: PlayStats;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onSelectTrack: (track: Track, list: Track[]) => void;
  onTogglePlay: () => void;
  onStartWave: () => void;
  radioOn: boolean;
  onPlayMix: (query: string) => void;
  onNavigate: (view: AppView) => void;
  /** artists you follow (artist pages) */
  followedArtists?: ArtistRef[];
}

const MOODS: Array<{ label: string; query: string; colors: [string, string] }> = [
  { label: 'Late night', query: 'late night chill r&b', colors: ['#3b2a8f', '#0f0c2e'] },
  { label: 'Feel good', query: 'feel good summer hits', colors: ['#ff9a3d', '#e8336a'] },
  { label: 'Focus', query: 'lofi focus beats', colors: ['#2f7a6b', '#10302c'] },
  { label: 'Heartbreak', query: 'sad breakup songs', colors: ['#5d6b8a', '#1d2233'] },
  { label: 'Hype', query: 'hype rap workout', colors: ['#e8336a', '#5a0f2a'] },
  { label: 'Dreamy', query: 'dream pop shoegaze', colors: ['#b39bff', '#4b2f8f'] },
  { label: 'Throwback', query: '2000s throwback hits', colors: ['#f2c14e', '#a3541c'] },
  { label: 'Rainy day', query: 'rainy day acoustic', colors: ['#6f8fa8', '#1f2c3a'] },
];

function greeting(d: Date) {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 18) return 'Good afternoon';
  if (h >= 18 && h < 23) return 'Good evening';
  return 'Still up';
}

const mainArtist = (t: Track) => t.artist.split(',')[0].trim();

/* ───────────── Remote shelves, cached for the session ───────────── */

const shelfCache = new Map<string, { at: number; tracks: Track[] }>();
const SHELF_TTL = 30 * 60 * 1000;

/** Loads a list of tracks once per key (search or related), cached for 30 minutes. */
function useRemoteTracks(key: string | null, load: () => Promise<Track[]>, limit = 14): Track[] {
  const cached = key ? shelfCache.get(key) : undefined;
  const [tracks, setTracks] = useState<Track[]>(cached?.tracks ?? []);
  useEffect(() => {
    if (!key) {
      setTracks([]);
      return;
    }
    const hit = shelfCache.get(key);
    if (hit && Date.now() - hit.at < SHELF_TTL) {
      setTracks(hit.tracks);
      return;
    }
    let active = true;
    load()
      .then((list) => {
        const seen = new Set<string>();
        const clean = list.filter((t) => t?.videoId && !seen.has(t.videoId) && seen.add(t.videoId)).slice(0, limit);
        shelfCache.set(key, { at: Date.now(), tracks: clean });
        if (active) setTracks(clean);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return tracks;
}

const search = (q: string) => () => window.marginAPI.searchMusic(q);
const related = (id: string) => () => window.marginAPI.getRelatedTracks(id);

/* ───────────── Building blocks ───────────── */

export function Shelf({
  title,
  subtitle,
  action,
  wide,
  children,
}: {
  title: ReactNode;
  subtitle?: string;
  action?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => {
    const row = rowRef.current;
    if (row) row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: 'smooth' });
  };
  return (
    <section className="h2-shelf">
      <header className="h2-shelf-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="h2-shelf-actions">
          {action}
          <button type="button" className="h2-arrow" onClick={() => scroll(-1)} aria-label="Scroll left">
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="h2-arrow" onClick={() => scroll(1)} aria-label="Scroll right">
            <ChevronRight size={18} />
          </button>
        </div>
      </header>
      <div className={`h2-row ${wide ? 'wide' : ''}`} ref={rowRef}>
        {children}
      </div>
    </section>
  );
}

function Cover({ track }: { track?: Track | null }) {
  return (
    <span className="h2-cover">
      <Artwork track={track} iconSize={28} />
    </span>
  );
}

export function PlayFab({ playing }: { playing?: boolean }) {
  return (
    <span className={`h2-fab btn3d ${playing ? 'on' : ''}`} aria-hidden="true">
      {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="nudge" />}
    </span>
  );
}

/* ───────────── Home ───────────── */

export function HomeView({
  recentTracks,
  likedTracks,
  playlists,
  showSuggestions,
  playStats,
  currentTrack,
  isPlaying,
  onSelectTrack,
  onTogglePlay,
  onStartWave,
  radioOn,
  onPlayMix,
  followedArtists = [],
  onNavigate,
}: HomeViewProps) {
  const { account } = useAccount();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const firstName = account.signedIn ? account.profile.name.split(' ')[0] : '';

  // What you play the most
  const topTracks = useMemo(
    () =>
      Object.values(playStats)
        .sort((a, b) => b.count - a.count)
        .map((s) => s.track),
    [playStats]
  );
  const topArtists = useMemo(() => {
    const map = new Map<string, { name: string; plays: number; tracks: Track[] }>();
    for (const { track, count } of Object.values(playStats)) {
      const name = mainArtist(track);
      if (!name || /unknown|inconnu/i.test(name)) continue;
      const e = map.get(name) ?? { name, plays: 0, tracks: [] };
      e.plays += count;
      e.tracks.push(track);
      map.set(name, e);
    }
    return [...map.values()].sort((a, b) => b.plays - a.plays).slice(0, 10);
  }, [playStats]);

  // December (and January): a card to this year's Rewind
  const rewind = useMemo(() => {
    const year = rewindYear(now);
    if (year === null) return null;
    const r = buildRewind(playStats, year);
    return r.plays > 0 ? r : null;
  }, [playStats, now]);

  const isNew = recentTracks.length === 0;
  const seed = currentTrack ?? recentTracks[0] ?? null;
  const artistA = topArtists[0];
  const artistB = topArtists[1];
  const recoSeed = topTracks[1] ?? topTracks[0] ?? null;

  // Remote shelves
  const becauseYouPlayed = useRemoteTracks(seed ? `rel:${seed.videoId}` : null, related(seed?.videoId ?? ''));
  const moreFromA = useRemoteTracks(artistA ? `art:${artistA.name}` : null, search(artistA?.name ?? ''));
  const moreFromB = useRemoteTracks(artistB ? `art:${artistB.name}` : null, search(artistB?.name ?? ''));
  const fansOfA = useRemoteTracks(
    artistA ? `fans:${artistA.tracks[0].videoId}` : null,
    related(artistA?.tracks[0].videoId ?? ''),
    40
  );
  const recommended = useRemoteTracks(recoSeed ? `reco:${recoSeed.videoId}` : null, related(recoSeed?.videoId ?? ''));
  const trending = useRemoteTracks(showSuggestions ? 'trending' : null, search('trending songs this week'));
  const newReleases = useRemoteTracks(showSuggestions ? 'new' : null, search('new music friday releases'));

  // Artists similar to your favourite, from tracks related to theirs
  const similarArtists = useMemo(() => {
    const known = new Set(topArtists.map((a) => a.name.toLowerCase()));
    const map = new Map<string, Track>();
    for (const t of fansOfA) {
      const name = mainArtist(t);
      if (!name || known.has(name.toLowerCase()) || map.has(name)) continue;
      map.set(name, t);
    }
    return [...map.entries()].slice(0, 10);
  }, [fansOfA, topArtists]);

  const isCurrent = (t: Track) => currentTrack?.videoId === t.videoId;
  const playOrToggle = (t: Track, list: Track[]) => (isCurrent(t) ? onTogglePlay() : onSelectTrack(t, list));

  const nav = useNav();
  const quick = recentTracks.slice(0, likedTracks.length > 0 ? 5 : 6);
  const heroTracks = (topTracks.length ? topTracks : trending).slice(0, 3);

  const card = (t: Track, list: Track[]) => (
    <button key={t.videoId} type="button" className="h2-card" onClick={() => playOrToggle(t, list)}>
      <span className="h2-card-art">
        <Cover track={t} />
        <PlayFab playing={isCurrent(t) && isPlaying} />
      </span>
      <span className="h2-card-title">{t.title}</span>
      <span className="h2-card-sub">{t.artist}</span>
    </button>
  );

  // artist cards open the artist's page (the radio is one tap away there)
  const artistCard = (name: string, track: Track, sub: string) => (
    <button
      key={name}
      type="button"
      className="h2-card artist"
      onClick={() =>
        nav
          ? nav.openArtist({ id: splitArtists(track.artist)[0] === name ? track.artistId : undefined, name })
          : onPlayMix(name)
      }
    >
      <span className="h2-card-art round">
        <Cover track={track} />
        <PlayFab />
      </span>
      <span className="h2-card-title">{name}</span>
      <span className="h2-card-sub">{sub}</span>
    </button>
  );

  return (
    <div className="scroll-view h2 view-enter">
      <div className="h2-page">
        {/* Greeting */}
        <header className="h2-hello">
          <p className="h2-date">
            {now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1>
            {greeting(now)}
            {firstName && <span>, {firstName}</span>}
          </h1>
        </header>

        {rewind && (
          <button type="button" className="h2-rewind" onClick={() => onNavigate({ type: 'rewind', year: rewind.year })}>
            <span className="h2-rewind-year">{rewind.year}</span>
            <span className="h2-rewind-text">
              <strong>Your year in music</strong>
              <small>
                {rewind.minutes.toLocaleString('en-US')} minutes
                {rewind.topArtists[0] ? `, mostly ${rewind.topArtists[0].name}` : ''}. See your Rewind.
              </small>
            </span>
            <ChevronRight size={20} />
          </button>
        )}

        {/* Radio hero */}
        <section className="h2-hero">
          <div className="h2-hero-text">
            <span className="h2-kicker">
              <Radio size={14} /> Margin Radio
            </span>
            <h2>Music that keeps going.</h2>
            {radioOn && (
              <span className="h2-live">
                <span className="h2-live-dot" /> On air, learning from every skip and like
              </span>
            )}
            <p>
              {isNew
                ? 'Pick a mood to start. The more you listen, the more it sounds like you.'
                : 'An endless mix built from what you play, with a few surprises.'}
            </p>
            <div className="h2-hero-actions">
              <button type="button" className="btn3d h2-big" onClick={onStartWave}>
                <Play size={18} fill="currentColor" /> {radioOn ? 'New mix' : 'Start radio'}
              </button>
              {likedTracks.length > 0 && (
                <button
                  type="button"
                  className="btn3d-glass h2-big"
                  onClick={() =>
                    onSelectTrack(likedTracks[Math.floor(Math.random() * likedTracks.length)], likedTracks)
                  }
                >
                  <Shuffle size={17} /> Shuffle liked
                </button>
              )}
            </div>
          </div>
          <div className="h2-hero-art" aria-hidden="true">
            {heroTracks.map((t, i) => (
              <span key={t.videoId} className={`h2-hero-card c${i}`}>
                <Artwork track={t} lazy={false} iconSize={36} />
              </span>
            ))}
            {heroTracks.length === 0 && (
              <span className="h2-hero-card c0 empty">
                <Radio size={40} />
              </span>
            )}
          </div>
        </section>

        {/* Quick picks */}
        {(quick.length > 0 || likedTracks.length > 0) && (
          <section className="h2-quick">
            {likedTracks.length > 0 && (
              <button type="button" className="h2-tile" onClick={() => onNavigate({ type: 'liked' })}>
                <span className="h2-tile-art liked">
                  <Heart size={22} fill="currentColor" />
                </span>
                <span className="h2-tile-text">
                  <strong>Liked Songs</strong>
                  <small>
                    {likedTracks.length} {likedTracks.length === 1 ? 'song' : 'songs'}
                  </small>
                </span>
              </button>
            )}
            {quick.map((t) => (
              <button key={t.videoId} type="button" className="h2-tile" onClick={() => playOrToggle(t, recentTracks)}>
                <span className="h2-tile-art">
                  <Cover track={t} />
                </span>
                <span className="h2-tile-text">
                  <strong>{t.title}</strong>
                  <small>{t.artist}</small>
                </span>
                <PlayFab playing={isCurrent(t) && isPlaying} />
              </button>
            ))}
          </section>
        )}

        {/* Made for you: one mix per favourite artist */}
        {topArtists.length > 0 && (
          <Shelf title="Made for you" subtitle="Mixes around the artists you play the most">
            {topArtists.slice(0, 8).map((a, i) => {
              const others = topArtists
                .filter((o) => o.name !== a.name)
                .slice(0, 3)
                .map((o) => o.name);
              return (
                <button key={a.name} type="button" className="h2-card" onClick={() => onPlayMix(`${a.name} mix`)}>
                  <span className="h2-card-art mix" style={{ ['--hue' as string]: `${(i * 67) % 360}deg` }}>
                    <Cover track={a.tracks[0]} />
                    <span className="h2-mix-label">
                      <small>Mix {i + 1}</small>
                      {a.name}
                    </span>
                    <PlayFab />
                  </span>
                  <span className="h2-card-title">{a.name} Mix</span>
                  <span className="h2-card-sub">{others.length ? `With ${others.join(', ')}` : 'And similar artists'}</span>
                </button>
              );
            })}
          </Shelf>
        )}

        {/* Jump back in */}
        {!isNew && (
          <Shelf
            title="Jump back in"
            action={
              <button type="button" className="h2-link" onClick={() => onNavigate({ type: 'recent' })}>
                See all
              </button>
            }
          >
            {recentTracks.slice(0, 14).map((t) => card(t, recentTracks))}
          </Shelf>
        )}

        {/* Artists you follow */}
        {followedArtists.length > 0 && (
          <Shelf title="Following">
            {followedArtists.map((a) => (
              <button
                key={a.id}
                type="button"
                className="h2-card artist"
                onClick={() => nav?.openArtist({ id: a.id, name: a.name })}
              >
                <span className="h2-card-art round">
                  <span className="h2-cover">
                    <img src={a.thumbnail} alt="" loading="lazy" />
                  </span>
                </span>
                <span className="h2-card-title">{a.name}</span>
                <span className="h2-card-sub">Artist</span>
              </button>
            ))}
          </Shelf>
        )}

        {/* Your artists */}
        {topArtists.length > 0 && (
          <Shelf title="Your artists" subtitle="The ones you keep coming back to">
            {topArtists.map((a) => artistCard(a.name, a.tracks[0], `${a.plays} ${a.plays === 1 ? 'play' : 'plays'}`))}
          </Shelf>
        )}

        {/* More from your #1 artist */}
        {artistA && moreFromA.length > 0 && (
          <Shelf title={<>More from <em>{artistA.name}</em></>}>{moreFromA.map((t) => card(t, moreFromA))}</Shelf>
        )}

        {/* Similar artists */}
        {artistA && similarArtists.length > 0 && (
          <Shelf title={<>If you like <em>{artistA.name}</em></>} subtitle="Artists in the same orbit">
            {similarArtists.map(([name, t]) => artistCard(name, t, 'Artist'))}
          </Shelf>
        )}

        {/* Because you played */}
        {seed && becauseYouPlayed.length > 0 && (
          <Shelf title={<>Because you played <em>{seed.title}</em></>}>
            {becauseYouPlayed.map((t) => card(t, becauseYouPlayed))}
          </Shelf>
        )}

        {/* Moods, as big colourful cards */}
        <Shelf title="Pick a mood" subtitle="One tap, a whole radio" wide>
          {MOODS.map((m) => (
            <button
              key={m.label}
              type="button"
              className="h2-mood-card"
              style={{ background: `linear-gradient(140deg, ${m.colors[0]}, ${m.colors[1]})` }}
              onClick={() => onPlayMix(m.query)}
            >
              <span>{m.label}</span>
              <PlayFab />
            </button>
          ))}
        </Shelf>

        {/* On repeat */}
        {topTracks.length > 2 && (
          <Shelf
            title="On repeat"
            subtitle="Your most played songs"
            action={
              <button type="button" className="h2-link" onClick={() => onNavigate({ type: 'repeat' })}>
                See all
              </button>
            }
          >
            {topTracks.slice(0, 14).map((t) => card(t, topTracks))}
          </Shelf>
        )}

        {/* Your playlists */}
        {(playlists.length > 0 || likedTracks.length > 0) && (
          <Shelf title="Your library">
            {likedTracks.length > 0 && (
              <button type="button" className="h2-card" onClick={() => onNavigate({ type: 'liked' })}>
                <span className="h2-card-art liked-art">
                  <Heart size={44} fill="currentColor" />
                </span>
                <span className="h2-card-title">Liked Songs</span>
                <span className="h2-card-sub">{likedTracks.length} songs</span>
              </button>
            )}
            {playlists.map((p) => (
              <button key={p.id} type="button" className="h2-card" onClick={() => onNavigate({ type: 'playlist', id: p.id })}>
                <span className="h2-card-art">
                  {p.tracks.length > 0 ? (
                    <span className="h2-collage">
                      {p.tracks.slice(0, 4).map((t) => (
                        <Artwork key={t.videoId} track={t} small iconSize={18} />
                      ))}
                    </span>
                  ) : (
                    <span className="artwork-fallback">
                      <ListMusic size={36} />
                    </span>
                  )}
                </span>
                <span className="h2-card-title">{p.name}</span>
                <span className="h2-card-sub">
                  Playlist · {p.tracks.length} {p.tracks.length === 1 ? 'song' : 'songs'}
                </span>
              </button>
            ))}
          </Shelf>
        )}

        {/* More from your #2 artist */}
        {artistB && moreFromB.length > 0 && (
          <Shelf title={<>More from <em>{artistB.name}</em></>}>{moreFromB.map((t) => card(t, moreFromB))}</Shelf>
        )}

        {/* Recommended */}
        {recommended.length > 0 && (
          <Shelf title="Recommended for you" subtitle="Picked from what you listen to">
            {recommended.map((t) => card(t, recommended))}
          </Shelf>
        )}

        {/* Trending */}
        {trending.length > 0 && (
          <Shelf title="Trending now" subtitle="What people are playing this week">
            {trending.map((t) => card(t, trending))}
          </Shelf>
        )}

        {/* New releases */}
        {newReleases.length > 0 && (
          <Shelf title="Fresh releases" subtitle="New music, just out">
            {newReleases.map((t) => card(t, newReleases))}
          </Shelf>
        )}
      </div>
    </div>
  );
}
