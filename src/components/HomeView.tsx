import { ArrowUpRight, Music2, Play, Shuffle } from 'lucide-react';
import './HomeView.css';
import { useEffect, useMemo, useState } from 'react';
import type { PlayStats, Track } from '../types';
import { formatTime } from '../utils/color';
import type { AppView } from './Sidebar';
import { useAccount } from '../useAccount';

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

/** Words of the mood sentence; each one starts a matching radio. */
const MOODS: Array<{ word: string; query: string }> = [
  { word: 'late-night', query: 'late night chill r&b' },
  { word: 'sunny', query: 'feel good summer hits' },
  { word: 'focused', query: 'lofi focus beats' },
  { word: 'heartbroken', query: 'sad breakup songs' },
  { word: 'loud', query: 'hype rap workout' },
  { word: 'dreamy', query: 'dream pop shoegaze' },
];

type DayPart = 'morning' | 'afternoon' | 'evening' | 'night';

function dayPart(d: Date): DayPart {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 18) return 'afternoon';
  if (h >= 18 && h < 23) return 'evening';
  return 'night';
}

const GREETING: Record<DayPart, string> = {
  morning: 'Good morning',
  afternoon: 'Afternoon',
  evening: 'Good evening',
  night: 'Up late',
};

/** Ticks once a minute so the masthead clock and greeting stay true. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

let relatedCache: { seed: string; tracks: Track[] } | null = null;
let featuredCache: Track[] | null = null;

export function HomeView({
  recentTracks,
  likedTracks,
  playStats,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  onSelectTrack,
  onTogglePlay,
  onStartWave,
  onPlayMix,
  onNavigate,
}: HomeViewProps) {
  const now = useNow();
  const part = dayPart(now);
  const { account } = useAccount();
  const firstName = account.signedIn ? account.profile.name.split(' ')[0] : '';
  const hello = firstName ? `${GREETING[part]}, ${firstName}` : GREETING[part];

  // Artists you actually play the most, from local play counts
  const topArtists = useMemo(() => {
    const byArtist = new Map<string, { name: string; plays: number; track: Track }>();
    for (const { track, count } of Object.values(playStats)) {
      const name = track.artist.split(',')[0].trim();
      if (!name || /inconnu|unknown/i.test(name)) continue;
      const entry = byArtist.get(name);
      if (entry) entry.plays += count;
      else byArtist.set(name, { name, plays: count, track });
    }
    return [...byArtist.values()].sort((a, b) => b.plays - a.plays).slice(0, 5);
  }, [playStats]);

  const totalPlays = useMemo(
    () => Object.values(playStats).reduce((sum, s) => sum + s.count, 0),
    [playStats]
  );

  // The record "on the deck": what's playing, otherwise the last thing you played
  const deckTrack = currentTrack ?? recentTracks[0] ?? null;
  const isLive = Boolean(currentTrack);

  // "Because you played…" radio seeded by the deck record
  const seed = deckTrack;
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
        const tracks = list.slice(0, 6);
        relatedCache = { seed: seed.videoId, tracks };
        if (active) setRelated(tracks);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [seed?.videoId]);

  // Something to show on a brand-new install
  const [featured, setFeatured] = useState<Track[]>(featuredCache ?? []);
  const isNew = recentTracks.length === 0;
  useEffect(() => {
    if (!isNew || featuredCache) return;
    let active = true;
    window.marginAPI
      .searchMusic('top hits pop indie')
      .then((list) => {
        featuredCache = list.slice(0, 8);
        if (active) setFeatured(featuredCache);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isNew]);

  const headline = (() => {
    const top = topArtists[0];
    if (isLive && currentTrack) {
      return (
        <>
          {hello}. <em>{currentTrack.artist.split(',')[0]}</em> is on.
        </>
      );
    }
    if (top && top.plays >= 3) {
      return (
        <>
          {hello}. Still on <em>{top.name}</em>?
        </>
      );
    }
    if (!isNew) {
      return (
        <>
          {hello}. <em>Pick up</em> where you left off.
        </>
      );
    }
    return (
      <>
        {hello}. Let's find <em>something good.</em>
      </>
    );
  })();

  const dateLine = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const timeLine = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const shelf = isNew ? featured : recentTracks.slice(0, 10);
  const effDuration = duration > 0 ? duration : deckTrack?.duration ?? 0;
  const progress = isLive && effDuration > 0 ? Math.min(1, currentTime / effDuration) : 0;

  return (
    <div className={`scroll-view hm view-enter hm-${part}`}>
      <div className="hm-page">
        {/* Masthead */}
        <header className="hm-masthead">
          <div className="hm-dateline">
            <span>{dateLine}</span>
            <span className="hm-dot" />
            <span>{timeLine}</span>
            {totalPlays > 0 && (
              <>
                <span className="hm-dot" />
                <span>
                  {totalPlays} {totalPlays === 1 ? 'play' : 'plays'} so far
                </span>
              </>
            )}
          </div>
          <h1 className="hm-headline">{headline}</h1>
        </header>

        {/* The deck: sleeve + spinning record */}
        <section className="hm-deck">
          {deckTrack ? (
            <>
              <button
                type="button"
                className={`hm-record ${isLive ? 'out' : ''} ${isLive && isPlaying ? 'spinning' : ''}`}
                onClick={() => (isLive ? onNavigate({ type: 'lyrics' }) : onSelectTrack(deckTrack, recentTracks))}
                aria-label={isLive ? 'Open Now Playing' : `Play ${deckTrack.title}`}
              >
                <span className="hm-vinyl" aria-hidden="true">
                  <span className="hm-vinyl-label">
                    {deckTrack.thumbnail && <img src={deckTrack.thumbnail} alt="" />}
                  </span>
                </span>
                <span className="hm-sleeve">
                  {deckTrack.thumbnailHd || deckTrack.thumbnail ? (
                    <img src={deckTrack.thumbnailHd || deckTrack.thumbnail} alt="" />
                  ) : (
                    <Music2 size={40} />
                  )}
                </span>
              </button>

              <div className="hm-deck-info">
                <div className="hm-kicker">
                  {isLive ? (isPlaying ? 'Spinning now' : 'Paused') : 'Last on the deck'}
                </div>
                <h2 className="hm-deck-title">{deckTrack.title}</h2>
                <p className="hm-deck-artist">
                  {deckTrack.artist}
                  {deckTrack.album ? <span> — {deckTrack.album}</span> : null}
                </p>

                {isLive && (
                  <div className="hm-deck-progress">
                    <span className="hm-deck-time">{formatTime(currentTime)}</span>
                    <span className="hm-deck-bar">
                      <span style={{ transform: `scaleX(${progress})` }} />
                    </span>
                    <span className="hm-deck-time">{formatTime(effDuration)}</span>
                  </div>
                )}

                <div className="hm-deck-actions">
                  {isLive ? (
                    <button type="button" className="hm-btn primary" onClick={onTogglePlay}>
                      {isPlaying ? 'Pause' : 'Resume'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="hm-btn primary"
                      onClick={() => onSelectTrack(deckTrack, recentTracks)}
                    >
                      <Play size={13} fill="currentColor" /> Play it again
                    </button>
                  )}
                  <button type="button" className="hm-btn" onClick={onStartWave}>
                    <Shuffle size={13} /> Shuffle my mix
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="hm-deck-empty">
              <span className="hm-vinyl idle" aria-hidden="true">
                <span className="hm-vinyl-label" />
              </span>
              <div>
                <div className="hm-kicker">Empty deck</div>
                <p className="hm-deck-empty-text">
                  Search for a song you love, or pick a mood below. Margin learns from what you play.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Mood sentence */}
        <section className="hm-moods">
          <p>
            Put on something{' '}
            {MOODS.map((m, i) => (
              <span key={m.word}>
                <button type="button" className="hm-mood" onClick={() => onPlayMix(m.query)}>
                  {m.word}
                </button>
                {i < MOODS.length - 2 ? ', ' : i === MOODS.length - 2 ? ' or ' : '.'}
              </span>
            ))}
          </p>
        </section>

        <div className="hm-columns">
          {/* Heavy rotation chart */}
          {topArtists.length > 0 && (
            <section className="hm-block">
              <div className="hm-block-head">
                <h3>Heavy rotation</h3>
                <span className="hm-note">your most played artists</span>
              </div>
              <ol className="hm-chart">
                {topArtists.map((a, i) => (
                  <li key={a.name}>
                    <button type="button" onClick={() => onPlayMix(a.name)} title={`Play ${a.name}`}>
                      <span className="hm-rank">{String(i + 1).padStart(2, '0')}</span>
                      <span className="hm-chart-name">{a.name}</span>
                      <span className="hm-chart-bar">
                        <span style={{ width: `${(a.plays / topArtists[0].plays) * 100}%` }} />
                      </span>
                      <span className="hm-chart-plays">{a.plays}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* Because you played */}
          {seed && related.length > 0 && (
            <section className="hm-block">
              <div className="hm-block-head">
                <h3>
                  Because you played <em>{seed.title}</em>
                </h3>
              </div>
              <ul className="hm-tracks">
                {related.map((t) => (
                  <li key={t.videoId}>
                    <button type="button" onClick={() => onSelectTrack(t, related)}>
                      <span className="hm-thumb">
                        {t.thumbnail ? <img src={t.thumbnail} alt="" loading="lazy" /> : <Music2 size={14} />}
                        <Play size={12} fill="currentColor" className="hm-thumb-play" />
                      </span>
                      <span className="hm-track-meta">
                        <span className="hm-track-title">{t.title}</span>
                        <span className="hm-track-artist">{t.artist}</span>
                      </span>
                      <span className="hm-track-dur">{t.durationText}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Shelf */}
        {shelf.length > 0 && (
          <section className="hm-block">
            <div className="hm-block-head">
              <h3>{isNew ? 'A few to start with' : 'Back on the shelf'}</h3>
              {!isNew && (
                <button type="button" className="hm-link" onClick={() => onNavigate({ type: 'recent' })}>
                  All history <ArrowUpRight size={13} />
                </button>
              )}
              {likedTracks.length > 0 && (
                <button type="button" className="hm-link" onClick={() => onNavigate({ type: 'liked' })}>
                  {likedTracks.length} liked <ArrowUpRight size={13} />
                </button>
              )}
            </div>
            <div className="hm-shelf">
              {shelf.map((t, i) => (
                <button
                  key={t.videoId}
                  type="button"
                  className="hm-spine"
                  style={{ ['--tilt' as string]: `${((i * 37) % 7) - 3}deg` }}
                  onClick={() => onSelectTrack(t, shelf)}
                >
                  <span className="hm-spine-cover">
                    {t.thumbnailHd || t.thumbnail ? (
                      <img src={t.thumbnailHd || t.thumbnail} alt="" loading="lazy" />
                    ) : (
                      <Music2 size={22} />
                    )}
                  </span>
                  <span className="hm-spine-title">{t.title}</span>
                  <span className="hm-spine-artist">{t.artist}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
