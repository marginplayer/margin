import { ArrowLeft, Check, Heart, Loader2, Pause, Play, Plus, Radio, Shuffle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AlbumPage, ArtistPage, ArtistRef, Track } from '../types';
import { ArtistLinks, useNav } from '../nav';
import { Artwork } from './Artwork';
import { PlaylistPicker } from './PlaylistPicker';
import type { Playlist } from './Sidebar';
import { Shelf } from './HomeView';
import './ArtistView.css';

/** What the artist and album pages need from the app */
export interface MusicPageProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  likedIds: Set<string>;
  playlists: Playlist[];
  onSelectTrack: (track: Track, list: Track[]) => void;
  onShufflePlay: (list: Track[]) => void;
  onTogglePlay: () => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (name: string, track: Track) => void;
  onBack?: () => void;
}

/** Numbered song rows, like the other lists of the app */
export function SongRows({ tracks, numbered = true, p }: { tracks: Track[]; numbered?: boolean; p: MusicPageProps }) {
  return (
    <div className="track-list">
      {tracks.map((track, idx) => {
        const isCurrent = p.currentTrack?.videoId === track.videoId;
        const isLiked = p.likedIds.has(track.videoId);
        return (
          <div key={`${track.videoId}-${idx}`} className={`track-row ${isCurrent ? 'active' : ''}`}>
            <div className="track-index" onClick={() => p.onSelectTrack(track, tracks)}>
              {isCurrent && p.isPlaying ? (
                <div className="eq-bars">
                  <span />
                  <span />
                  <span />
                </div>
              ) : (
                <span className="num">{numbered ? idx + 1 : ''}</span>
              )}
              <Play size={13} fill="currentColor" className="hover-play" />
            </div>
            <div className="track-thumb" onClick={() => p.onSelectTrack(track, tracks)}>
              <Artwork track={track} small iconSize={16} />
            </div>
            <div className="track-info" onClick={() => p.onSelectTrack(track, tracks)}>
              <div className="track-title">{track.title}</div>
              <ArtistLinks track={track} className="track-artist" />
            </div>
            <div className={`track-row-actions ${isLiked ? 'always' : ''}`}>
              <button
                type="button"
                className={`row-icon-btn ${isLiked ? 'liked' : ''}`}
                onClick={() => p.onToggleLike(track)}
                title={isLiked ? 'Remove from Liked' : 'Like song'}
              >
                <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
              <PlaylistPicker
                track={track}
                playlists={p.playlists}
                onAddToPlaylist={p.onAddToPlaylist}
                onCreateAndAdd={p.onCreateAndAdd}
              />
            </div>
            <div className="track-duration">{track.durationText}</div>
          </div>
        );
      })}
    </div>
  );
}

/** Big round play button: plays the list, or pauses when it's the one playing */
function PlayBig({ list, p }: { list: Track[]; p: MusicPageProps }) {
  const playingHere = Boolean(p.currentTrack && list.some((t) => t.videoId === p.currentTrack!.videoId));
  return (
    <button
      type="button"
      className="ar-play btn3d"
      disabled={list.length === 0}
      onClick={() => (playingHere ? p.onTogglePlay() : list[0] && p.onSelectTrack(list[0], list))}
      aria-label={playingHere && p.isPlaying ? 'Pause' : 'Play'}
    >
      {playingHere && p.isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
    </button>
  );
}

function Loading({ onBack, error }: { onBack?: () => void; error?: string }) {
  return (
    <div className="scroll-view view-enter">
      <div className="ar-page">
        {onBack && (
          <button type="button" className="ar-back" onClick={onBack} aria-label="Back">
            <ArrowLeft size={18} />
          </button>
        )}
        <div className="ar-loading">
          {error ? <p>{error}</p> : <Loader2 size={26} className="spin" />}
        </div>
      </div>
    </div>
  );
}

interface ArtistViewProps extends MusicPageProps {
  artist: { id?: string; name: string };
  following: boolean;
  onToggleFollow: (artist: ArtistRef) => void;
  onPlayRadio: (name: string) => void;
}

/** An artist's page: popular songs, albums, singles, similar artists, about */
export function ArtistView(props: ArtistViewProps) {
  const { artist, following, onToggleFollow, onPlayRadio, onBack } = props;
  const nav = useNav();
  const [page, setPage] = useState<ArtistPage | null>(null);
  const [error, setError] = useState('');
  const [allSongs, setAllSongs] = useState<Track[] | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [disco, setDisco] = useState<'albums' | 'singles'>('albums');
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setPage(null);
    setError('');
    setAllSongs(null);
    setShowMore(false);
    setAboutOpen(false);
    window.marginAPI
      .getArtist?.(artist)
      .then((p) => {
        if (!live) return;
        setPage(p);
        setDisco(p.albums.length ? 'albums' : 'singles');
      })
      .catch((e) => live && setError((e as Error).message || 'This artist page can’t be loaded.'));
    return () => {
      live = false;
    };
  }, [artist.id, artist.name]);

  if (!page) return <Loading onBack={onBack} error={error} />;

  // 5 songs, then 10, then the full list (loaded when asked)
  const popular = allSongs ?? (showMore ? page.topSongs : page.topSongs.slice(0, 5));
  // play / shuffle use the full list of top songs when it's loaded
  const playList = allSongs ?? page.topSongs;
  const loadAll = () => {
    if (allSongs || !page.topSongsId) return;
    window.marginAPI.getPlaylistTracks?.(page.topSongsId).then(setAllSongs).catch(() => {});
  };
  const ref: ArtistRef = { id: page.id, name: page.name, thumbnail: page.banner };
  const discs = disco === 'albums' ? page.albums : page.singles;

  return (
    <div className="scroll-view view-enter">
      <div className="ar-page">
        <header className="ar-hero" style={page.banner ? { backgroundImage: `url("${page.banner}")` } : undefined}>
          {onBack && (
            <button type="button" className="ar-back" onClick={onBack} aria-label="Back">
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="ar-hero-text">
            <h1 className="ar-name">{page.name}</h1>
            {page.listeners && <p className="ar-listeners">{page.listeners}</p>}
          </div>
        </header>

        <div className="ar-actions">
          <PlayBig list={playList} p={props} />
          <button
            type="button"
            className="ar-icon"
            onClick={() => playList.length && props.onShufflePlay(playList)}
            title="Shuffle"
            aria-label="Shuffle"
          >
            <Shuffle size={20} />
          </button>
          <button type="button" className={`ar-follow ${following ? 'on' : ''}`} onClick={() => onToggleFollow(ref)}>
            {following ? <Check size={14} /> : <Plus size={14} />}
            <span>{following ? 'Following' : 'Follow'}</span>
          </button>
          <button type="button" className="ar-icon" onClick={() => onPlayRadio(page.name)} title="Artist radio" aria-label="Artist radio">
            <Radio size={19} />
          </button>
        </div>

        {page.topSongs.length > 0 && (
          <section className="ar-section">
            <h2>Popular</h2>
            <SongRows tracks={popular} p={props} />
            <div className="ar-more-row">
              {!showMore && page.topSongs.length > 5 && (
                <button type="button" className="ar-more" onClick={() => setShowMore(true)}>
                  Show more
                </button>
              )}
              {showMore && !allSongs && page.topSongsId && (
                <button type="button" className="ar-more" onClick={loadAll}>
                  See all songs
                </button>
              )}
              {showMore && (
                <button
                  type="button"
                  className="ar-more"
                  onClick={() => {
                    setShowMore(false);
                    setAllSongs(null);
                  }}
                >
                  Show less
                </button>
              )}
            </div>
          </section>
        )}

        {(page.albums.length > 0 || page.singles.length > 0) && (
          <Shelf
            title="Discography"
            action={
              page.albums.length > 0 && page.singles.length > 0 ? (
                <div className="ar-chips">
                  <button type="button" className={disco === 'albums' ? 'on' : ''} onClick={() => setDisco('albums')}>
                    Albums
                  </button>
                  <button type="button" className={disco === 'singles' ? 'on' : ''} onClick={() => setDisco('singles')}>
                    Singles and EPs
                  </button>
                </div>
              ) : undefined
            }
          >
            {discs.map((a) => (
              <button key={a.browseId} type="button" className="h2-card" onClick={() => nav?.openAlbum(a.browseId)}>
                <span className="h2-card-art">
                  <span className="h2-cover">
                    <img src={a.thumbnail} alt="" loading="lazy" />
                  </span>
                </span>
                <span className="h2-card-title">{a.title}</span>
                <span className="h2-card-sub">{a.subtitle}</span>
              </button>
            ))}
          </Shelf>
        )}

        {page.related.length > 0 && (
          <Shelf title="Fans also like">
            {page.related.map((r) => (
              <button
                key={r.id}
                type="button"
                className="h2-card artist"
                onClick={() => nav?.openArtist({ id: r.id, name: r.name })}
              >
                <span className="h2-card-art round">
                  <span className="h2-cover">
                    <img src={r.thumbnail} alt="" loading="lazy" />
                  </span>
                </span>
                <span className="h2-card-title">{r.name}</span>
                <span className="h2-card-sub">Artist</span>
              </button>
            ))}
          </Shelf>
        )}

        {page.description && (
          <section className="ar-section">
            <h2>About</h2>
            <button type="button" className={`ar-about ${aboutOpen ? 'open' : ''}`} onClick={() => setAboutOpen((o) => !o)}>
              {page.banner && <img src={page.banner} alt="" />}
              <span>
                {page.listeners && <b>{page.listeners}</b>}
                <p>{page.description}</p>
              </span>
            </button>
          </section>
        )}
      </div>
    </div>
  );
}

const totalTime = (tracks: Track[]) => {
  const s = tracks.reduce((n, t) => n + (t.duration || 0), 0);
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} hr ${m} min` : `${m} min`;
};

/** An album or single: its songs, in order */
export function AlbumView(props: MusicPageProps & { browseId: string }) {
  const { browseId, onBack } = props;
  const nav = useNav();
  const [page, setPage] = useState<AlbumPage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setPage(null);
    setError('');
    window.marginAPI
      .getAlbum?.(browseId)
      .then((p) => live && setPage(p))
      .catch((e) => live && setError((e as Error).message || 'This album can’t be loaded.'));
    return () => {
      live = false;
    };
  }, [browseId]);

  if (!page) return <Loading onBack={onBack} error={error} />;

  return (
    <div className="scroll-view view-enter">
      <div className="ar-page">
        <header className="al-head">
          {onBack && (
            <button type="button" className="ar-back" onClick={onBack} aria-label="Back">
              <ArrowLeft size={18} />
            </button>
          )}
          {page.thumbnail && <img className="al-cover" src={page.thumbnail} alt="" />}
          <div className="al-text">
            <span className="al-kind">{page.subtitle}</span>
            <h1 className="al-title">{page.title}</h1>
            <p className="al-meta">
              {page.artist && page.subtitle !== 'Podcast' && (
                <button
                  type="button"
                  className="artist-link strong"
                  onClick={() => nav?.openArtist({ id: page.artistId, name: page.artist })}
                >
                  {page.artist}
                </button>
              )}
              {page.artist && page.subtitle === 'Podcast' && <b className="al-author">{page.artist}</b>}
              {page.artist ? ' · ' : ''}
              {page.subtitle === 'Podcast'
                ? `${page.tracks.length} ${page.tracks.length === 1 ? 'episode' : 'episodes'}`
                : `${page.tracks.length} ${page.tracks.length === 1 ? 'song' : 'songs'}`}
              {totalTime(page.tracks) ? `, ${totalTime(page.tracks)}` : ''}
            </p>
          </div>
        </header>
        <div className="ar-actions">
          <PlayBig list={page.tracks} p={props} />
          <button
            type="button"
            className="ar-icon"
            onClick={() => page.tracks.length && props.onShufflePlay(page.tracks)}
            title="Shuffle"
            aria-label="Shuffle"
          >
            <Shuffle size={20} />
          </button>
        </div>
        <section className="ar-section">
          <SongRows tracks={page.tracks} p={props} />
        </section>
      </div>
    </div>
  );
}
