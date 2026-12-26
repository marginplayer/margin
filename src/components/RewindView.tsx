import { Pause, Play } from 'lucide-react';
import { useMemo } from 'react';
import { buildRewind } from '../rewind';
import type { PlayStats, Track } from '../types';
import { Artwork } from './Artwork';
import './RewindView.css';

interface RewindViewProps {
  year: number;
  playStats: PlayStats;
  currentTrack: Track | null;
  isPlaying: boolean;
  onSelectTrack: (track: Track, list: Track[]) => void;
  onTogglePlay: () => void;
  onPlayMix: (query: string) => void;
}

const fmt = (n: number) => n.toLocaleString('en-US');

function timeInWords(minutes: number): string {
  const hours = minutes / 60;
  if (hours >= 48) return `That's ${fmt(Math.round(hours / 24))} days of music, end to end.`;
  if (hours >= 2) return `That's ${fmt(Math.round(hours))} hours of music.`;
  return 'A quiet year. There is still time.';
}

export function RewindView({
  year,
  playStats,
  currentTrack,
  isPlaying,
  onSelectTrack,
  onTogglePlay,
  onPlayMix,
}: RewindViewProps) {
  const r = useMemo(() => buildRewind(playStats, year), [playStats, year]);
  const topList = r.topSongs.map((s) => s.track);
  const isCurrent = (t: Track) => currentTrack?.videoId === t.videoId;
  const play = (t: Track) => (isCurrent(t) ? onTogglePlay() : onSelectTrack(t, topList));

  if (r.plays === 0) {
    return (
      <div className="scroll-view rw view-enter">
        <div className="rw-page">
          <header className="rw-head">
            <p className="rw-kicker">Rewind {year}</p>
            <h1>Nothing to look back on yet.</h1>
            <p className="rw-lead">Play a few songs and your year in music will show up here.</p>
          </header>
        </div>
      </div>
    );
  }

  const top = r.topSongs[0];
  const topArtist = r.topArtists[0];
  const maxArtistPlays = topArtist?.plays ?? 1;

  return (
    <div className="scroll-view rw view-enter">
      <div className="rw-page">
        <header className="rw-head">
          <p className="rw-kicker">Rewind {year}</p>
          <h1>
            <span className="rw-big">{fmt(r.minutes)}</span> minutes of music.
          </h1>
          <p className="rw-lead">{timeInWords(r.minutes)}</p>
          <dl className="rw-numbers">
            <div>
              <dt>Plays</dt>
              <dd>{fmt(r.plays)}</dd>
            </div>
            <div>
              <dt>Songs</dt>
              <dd>{fmt(r.songs)}</dd>
            </div>
            <div>
              <dt>Artists</dt>
              <dd>{fmt(r.artists)}</dd>
            </div>
          </dl>
        </header>

        <section className="rw-top">
          <button type="button" className="rw-top-art" onClick={() => play(top.track)} aria-label={`Play ${top.track.title}`}>
            <Artwork track={top.track} lazy={false} iconSize={48} />
            <span className="rw-top-fab">
              {isCurrent(top.track) && isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
            </span>
          </button>
          <div className="rw-top-text">
            <p className="rw-kicker">Your song of the year</p>
            <h2>{top.track.title}</h2>
            <p className="rw-top-artist">{top.track.artist}</p>
            <p className="rw-top-count">
              Played {fmt(top.plays)} {top.plays === 1 ? 'time' : 'times'}
            </p>
          </div>
        </section>

        {r.topArtists.length > 0 && (
          <section className="rw-block">
            <h3>Top artists</h3>
            <ol className="rw-artists">
              {r.topArtists.map((a, i) => (
                <li key={a.name}>
                  <button type="button" onClick={() => onPlayMix(a.name)} title={`Play a mix of ${a.name}`}>
                    <span className="rw-rank">{i + 1}</span>
                    <span className="rw-artist-art">
                      <Artwork track={a.track} iconSize={18} />
                    </span>
                    <span className="rw-artist-main">
                      <span className="rw-artist-name">{a.name}</span>
                      <span className="rw-bar">
                        <span style={{ width: `${Math.max(4, (a.plays / maxArtistPlays) * 100)}%` }} />
                      </span>
                    </span>
                    <span className="rw-artist-plays">
                      {fmt(a.plays)} <small>{a.plays === 1 ? 'play' : 'plays'}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="rw-block">
          <div className="rw-block-head">
            <h3>Top songs</h3>
            <button type="button" className="btn3d rw-play-all" onClick={() => onSelectTrack(topList[0], topList)}>
              <Play size={15} fill="currentColor" /> Play your top {topList.length}
            </button>
          </div>
          <ol className="rw-songs">
            {r.topSongs.map((s, i) => (
              <li key={s.track.videoId}>
                <button type="button" className={isCurrent(s.track) ? 'current' : ''} onClick={() => play(s.track)}>
                  <span className="rw-rank">{i + 1}</span>
                  <span className="rw-song-art">
                    <Artwork track={s.track} iconSize={16} />
                  </span>
                  <span className="rw-song-text">
                    <span className="rw-song-title">{s.track.title}</span>
                    <span className="rw-song-artist">{s.track.artist}</span>
                  </span>
                  <span className="rw-song-plays">{fmt(s.plays)}×</span>
                </button>
              </li>
            ))}
          </ol>
        </section>

        <section className="rw-facts">
          {topArtist && r.artists > 1 && (
            <p>
              <strong>{Math.round(r.topArtistShare * 100)}%</strong> of everything you played was {topArtist.name}.
            </p>
          )}
          {r.onePlaySongs > 0 && (
            <p>
              <strong>{fmt(r.onePlaySongs)}</strong> {r.onePlaySongs === 1 ? 'song' : 'songs'} you played just once.
            </p>
          )}
          {topArtist && (
            <p>
              <strong>{fmt(Math.round(topArtist.minutes))}</strong> minutes with {topArtist.name}.
            </p>
          )}
        </section>

        <p className="rw-note">
          Counted from the songs you started in Margin, on this device, or on all of them with library sync.
          Plays from before December 2026 count in the year each song was last played.
        </p>
      </div>
    </div>
  );
}
