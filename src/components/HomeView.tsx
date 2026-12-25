import { ChevronLeft, ChevronRight, Heart, Music2, Pause, Play, Radio, Shuffle } from 'lucide-react';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { PlayStats, Track } from '../types';
import { useAccount } from '../useAccount';
import './HomeView.css';
import type { AppView } from './Sidebar';

interface HomeViewProps {
  recentTracks: Track[];
  likedTracks: Track[];
  playStats: PlayStats;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onSelectTrack: (track: Track, list: Track[]) => void;
  onTogglePlay: () => void;
  onStartWave: () => void;
  onPlayMix: (query: string) => void;
  onNavigate: (view: AppView) => void;
}

const MOODS: Array<{ label: string; query: string }> = [
  { label: 'Late night', query: 'late night chill r&b' },
  { label: 'Feel good', query: 'feel good summer hits' },
  { label: 'Focus', query: 'lofi focus beats' },
  { label: 'Heartbreak', query: 'sad breakup songs' },
  { label: 'Hype', query: 'hype rap workout' },
  { label: 'Dreamy', query: 'dream pop shoegaze' },
  { label: 'Throwback', query: '2000s throwback hits' },
];

function greeting(d: Date) {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 18) return 'Good afternoon';
  if (h >= 18 && h < 23) return 'Good evening';
  return 'Still up';
}

const cover = (t?: Track | null) => t?.thumbnailHd || t?.thumbnail || '';
const mainArtist = (t: Track) => t.artist.split(',')[0].trim();

let relatedCache: { seed: string; tracks: Track[] } | null = null;
let featuredCache: Track[] | null = null;

/* ───────────── Building blocks ───────────── */

function Shelf({
  title,
  subtitle,
  action,
  children,
}: {
  title: ReactNode;
  subtitle?: string;
  action?: ReactNode;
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
      <div className="h2-row" ref={rowRef}>
        {children}
      </div>
    </section>
  );
}

function Cover({ track }: { track?: Track | null }) {
  const src = cover(track);
  return (
    <span className="h2-cover">
      {src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <Music2 size={28} />}
    </span>
  );
}

function PlayFab({ playing }: { playing?: boolean }) {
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
  playStats,
  currentTrack,
  isPlaying,
  onSelectTrack,
  onTogglePlay,
  onStartWave,
  onPlayMix,
  onNavigate,
}: HomeViewProps) {
  const { account } = useAccount();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const firstName = account.signedIn ? account.profile.name.split(' ')[0] : '';

  // Most played tracks and artists, from local play counts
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

  // "Because you played"
  const seed = currentTrack ?? recentTracks[0] ?? null;
  const [related, setRelated] = useState<Track[]>(
    relatedCache && seed && relatedCache.seed === seed.videoId ? relatedCache.tracks : []
  );
  useEffect(() => {
    if (!seed) return;
    if (relatedCache?.seed === seed.videoId) {
      setRelated(relatedCache.tracks);
      return;
    }
    let active = true;
    window.marginAPI
      .getRelatedTracks(seed.videoId)
      .then((list) => {
        relatedCache = { seed: seed.videoId, tracks: list.slice(0, 12) };
        if (active) setRelated(relatedCache.tracks);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [seed?.videoId]);

  // Something to show on a fresh install
  const isNew = recentTracks.length === 0;
  const [featured, setFeatured] = useState<Track[]>(featuredCache ?? []);
  useEffect(() => {
    if (!isNew || featuredCache) return;
    let active = true;
    window.marginAPI
      .searchMusic('top hits pop rap indie')
      .then((list) => {
        featuredCache = list.slice(0, 12);
        if (active) setFeatured(featuredCache);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isNew]);

  const isCurrent = (t: Track) => currentTrack?.videoId === t.videoId;
  const playOrToggle = (t: Track, list: Track[]) => (isCurrent(t) ? onTogglePlay() : onSelectTrack(t, list));

  const quick = recentTracks.slice(0, likedTracks.length > 0 ? 5 : 6);
  const heroCovers = (topTracks.length ? topTracks : featured).slice(0, 3);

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

        {/* Radio hero */}
        <section className="h2-hero">
          <div className="h2-hero-text">
            <span className="h2-kicker">
              <Radio size={14} /> Margin Radio
            </span>
            <h2>Music that keeps going.</h2>
            <p>
              {isNew
                ? 'Pick a mood to start. The more you listen, the more it sounds like you.'
                : 'An endless mix built from what you play, with a few surprises.'}
            </p>
            <div className="h2-hero-actions">
              <button type="button" className="btn3d h2-big" onClick={onStartWave}>
                <Play size={18} fill="currentColor" /> Start radio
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
            {heroCovers.map((t, i) => (
              <span key={t.videoId} className={`h2-hero-card c${i}`}>
                <img src={cover(t)} alt="" draggable={false} />
              </span>
            ))}
            {heroCovers.length === 0 && (
              <span className="h2-hero-card c0 empty">
                <Radio size={40} />
              </span>
            )}
          </div>
        </section>

        {/* Moods */}
        <div className="h2-moods">
          {MOODS.map((m) => (
            <button key={m.label} type="button" className="btn3d-glass h2-mood" onClick={() => onPlayMix(m.query)}>
              {m.label}
            </button>
          ))}
        </div>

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
            {topArtists.slice(0, 6).map((a, i) => {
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
            {recentTracks.slice(0, 12).map((t) => card(t, recentTracks))}
          </Shelf>
        )}

        {/* Your artists */}
        {topArtists.length > 0 && (
          <Shelf title="Your artists">
            {topArtists.map((a) => (
              <button key={a.name} type="button" className="h2-card artist" onClick={() => onPlayMix(a.name)}>
                <span className="h2-card-art round">
                  <Cover track={a.tracks[0]} />
                  <PlayFab />
                </span>
                <span className="h2-card-title">{a.name}</span>
                <span className="h2-card-sub">
                  {a.plays} {a.plays === 1 ? 'play' : 'plays'}
                </span>
              </button>
            ))}
          </Shelf>
        )}

        {/* Because you played */}
        {seed && related.length > 0 && (
          <Shelf
            title={
              <>
                Because you played <em>{seed.title}</em>
              </>
            }
          >
            {related.map((t) => card(t, related))}
          </Shelf>
        )}

        {/* Fresh install */}
        {isNew && featured.length > 0 && (
          <Shelf title="Start with these" subtitle="Popular right now">
            {featured.map((t) => card(t, featured))}
          </Shelf>
        )}
      </div>
    </div>
  );
}
