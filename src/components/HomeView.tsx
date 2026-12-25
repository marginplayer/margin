import { Music2, Play, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Track } from '../types';
import { MixCoverCanvas, WaveOrbCanvas } from './HalftoneCanvas';
import type { AppView } from './Sidebar';

interface HomeViewProps {
  recentTracks: Track[];
  likedTracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  theme: 'dark' | 'light';
  onSelectTrack: (track: Track, list: Track[]) => void;
  onStartWave: () => void;
  onPlayMix: (query: string) => void;
  onNavigate: (view: AppView) => void;
}

const DAILY_MIXES = [
  {
    id: 1,
    title: 'Daily Mix 1',
    artists: 'The Weeknd, Frank Ocean, SZA',
    query: 'The Weeknd Blinding Lights',
    baseBg: '#3b332f',
    dotRgb: '185, 170, 160',
    accentRgb: '235, 224, 214',
  },
  {
    id: 2,
    title: 'Daily Mix 2',
    artists: 'Playboi Carti, Travis Scott, Future',
    query: 'Travis Scott FEIN',
    baseBg: '#46151c',
    dotRgb: '190, 95, 108',
    accentRgb: '238, 170, 178',
  },
  {
    id: 3,
    title: 'Daily Mix 3',
    artists: 'Tame Impala, Lil Peep, MGMT',
    query: 'Tame Impala The Less I Know The Better',
    baseBg: '#2f193c',
    dotRgb: '150, 100, 185',
    accentRgb: '215, 168, 240',
  },
  {
    id: 4,
    title: 'Daily Mix 4',
    artists: 'Alex G, s0nder, TV Girl, Mac DeMarco',
    query: 'TV Girl Lovers Rock',
    baseBg: '#1c3938',
    dotRgb: '115, 168, 165',
    accentRgb: '188, 226, 222',
  },
  {
    id: 5,
    title: 'Daily Mix 5',
    artists: 'Daft Punk, Arctic Monkeys, Stromae',
    query: 'Daft Punk Instant Crush',
    baseBg: '#26262a',
    dotRgb: '150, 150, 160',
    accentRgb: '225, 225, 232',
  },
];

let cachedFeaturedAlbums: Track[] | null = null;

export function HomeView({
  recentTracks,
  likedTracks,
  currentTrack,
  isPlaying,
  theme,
  onSelectTrack,
  onStartWave,
  onPlayMix,
  onNavigate,
}: HomeViewProps) {
  const [featuredTracks, setFeaturedTracks] = useState<Track[]>(cachedFeaturedAlbums ?? []);

  useEffect(() => {
    if (cachedFeaturedAlbums && cachedFeaturedAlbums.length > 0) return;
    let active = true;
    window.marginAPI
      .searchMusic('top hits pop indie')
      .then((list) => {
        if (!active || list.length === 0) return;
        const top = list.slice(0, 8);
        cachedFeaturedAlbums = top;
        setFeaturedTracks(top);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const topAlbums = recentTracks.length >= 4 ? recentTracks.slice(0, 8) : featuredTracks;
  const topTitle = recentTracks.length >= 4 ? 'Recently played' : 'Top picks';

  return (
    <div className="scroll-view home-scroll view-enter">
      <div className="home-rich">
        {/* Hero Banner: My Wave */}
        <section className="wave-hero">
          <div className="wave-hero-glow" aria-hidden="true" />
          <div className="wave-hero-content">
            <h1 className="wave-title">
              <span className="wave-title-top">My</span>
              <span className="wave-title-main">Wave</span>
            </h1>

            <div className="wave-actions">
              <button type="button" className="wave-play-btn" onClick={onStartWave}>
                <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                <span>Play</span>
              </button>
              <button
                type="button"
                className="wave-tune-btn"
                onClick={() => onNavigate({ type: 'settings' })}
                title="Preferences"
                aria-label="Preferences"
              >
                <SlidersHorizontal size={14} />
              </button>

              {currentTrack && (
                <button
                  type="button"
                  className="wave-live-pill"
                  onClick={() => onNavigate({ type: 'lyrics' })}
                >
                  <span className={`eq-bars ${isPlaying ? '' : 'paused'}`}>
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className="wave-live-text">
                    {currentTrack.title} · {currentTrack.artist}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="wave-orb-wrap">
            <WaveOrbCanvas isPlaying={isPlaying} theme={theme} />
          </div>
        </section>

        {/* Daily Mixes Shelf */}
        <section className="shelf-section">
          <div className="shelf-header">
            <h2>
              Daily <span className="shelf-accent">mixes</span>
            </h2>
          </div>

          <div className="mix-row stagger">
            {DAILY_MIXES.map((mix) => (
              <button
                key={mix.id}
                type="button"
                className="mix-card"
                onClick={() => onPlayMix(mix.query)}
              >
                <div className="mix-cover-wrap">
                  <MixCoverCanvas
                    seed={mix.id}
                    baseBg={mix.baseBg}
                    dotRgb={mix.dotRgb}
                    accentRgb={mix.accentRgb}
                  />
                  <span className="mix-brand-mark" aria-hidden="true">
                    m
                  </span>
                  <span className="mix-big-label">MIX {mix.id}</span>
                  <span className="mix-play-hover">
                    <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                  </span>
                </div>
                <div className="mix-card-title">{mix.title}</div>
                <div className="mix-card-artists">{mix.artists}</div>
              </button>
            ))}
          </div>
        </section>

        {/* Top Albums / Recently Played Shelf */}
        <section className="shelf-section">
          <div className="shelf-header">
            <h2>
              {topTitle.split(' ')[0]}{' '}
              <span className="shelf-accent">{topTitle.split(' ').slice(1).join(' ')}</span>
            </h2>
            {likedTracks.length > 0 && (
              <button
                type="button"
                className="shelf-link"
                onClick={() => onNavigate({ type: 'liked' })}
              >
                Liked ({likedTracks.length})
              </button>
            )}
          </div>

          <div className="card-grid stagger">
            {topAlbums.length === 0
              ? Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="album-card skeleton-card">
                    <div className="album-card-cover skeleton-shimmer" />
                    <div className="skeleton-line" />
                    <div className="skeleton-line short" />
                  </div>
                ))
              : topAlbums.map((track) => (
                  <button
                    key={track.videoId}
                    type="button"
                    className="album-card"
                    onClick={() => onSelectTrack(track, topAlbums)}
                  >
                    <div className="album-card-cover">
                      {track.thumbnailHd || track.thumbnail ? (
                        <img
                          src={track.thumbnailHd || track.thumbnail}
                          alt={track.title}
                          loading="lazy"
                        />
                      ) : (
                        <Music2 size={24} />
                      )}
                      <span className="card-play-fab">
                        <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                      </span>
                    </div>
                    <div>
                      <div className="album-card-title">{track.title}</div>
                      <div className="album-card-artist">{track.artist}</div>
                    </div>
                  </button>
                ))}
          </div>
        </section>
      </div>
    </div>
  );
}
