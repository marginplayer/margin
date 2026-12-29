import { Check, Heart, Music2, Pencil, Play, Search, Shuffle, Trash2 } from 'lucide-react';
import { ReactNode, useMemo, useState } from 'react';
import type { Track } from '../types';
import { PlaylistPicker } from './PlaylistPicker';
import { ArtistLinks } from '../nav';
import type { Playlist } from './Sidebar';
import { Artwork } from './Artwork';

interface PlaylistsViewProps {
  title: string;
  subtitle?: string;
  tracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  likedIds: Set<string>;
  playlists: Playlist[];
  onSelectTrack: (track: Track, list: Track[]) => void;
  onShufflePlay: (list: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (name: string, track: Track) => void;
  onRemoveTrack?: (videoId: string) => void;
  onRenamePlaylist?: (name: string) => void;
  onDeletePlaylist?: () => void;
  emptyMessage?: string;
  /** shown under the title (e.g. the folders of Your Files) */
  headerExtra?: ReactNode;
}

function formatTotalDuration(tracks: Track[]): string {
  const totalSec = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  if (totalSec <= 0) return '';
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (hours > 0) return `${hours} hr ${mins} min`;
  return `${mins} min`;
}

export function PlaylistsView({
  title,
  subtitle,
  tracks,
  currentTrack,
  isPlaying,
  likedIds,
  playlists,
  onSelectTrack,
  onShufflePlay,
  onToggleLike,
  onAddToPlaylist,
  onCreateAndAdd,
  onRemoveTrack,
  onRenamePlaylist,
  onDeletePlaylist,
  emptyMessage = 'No tracks here yet.',
  headerExtra,
}: PlaylistsViewProps) {
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(title);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        (t.album && t.album.toLowerCase().includes(q))
    );
  }, [tracks, filter]);

  const totalDur = useMemo(() => formatTotalDuration(tracks), [tracks]);

  const saveRename = () => {
    const trimmed = draftName.trim();
    if (trimmed && onRenamePlaylist) onRenamePlaylist(trimmed);
    setRenaming(false);
  };

  return (
    <div className="scroll-view view-enter">
      <div className="results-section">
        <div className="page-header-row">
          <div>
            {renaming ? (
              <form
                className="inline-rename-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveRename();
                }}
              >
                <input
                  autoFocus
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)}
                />
                <button type="submit" className="ghost-btn">
                  <Check size={13} />
                  <span>Save</span>
                </button>
              </form>
            ) : (
              <div className="page-title-row">
                <h1 className="page-title">{title}</h1>
                {onRenamePlaylist && (
                  <button
                    type="button"
                    className="row-icon-btn"
                    title="Rename playlist"
                    onClick={() => {
                      setDraftName(title);
                      setRenaming(true);
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                )}
              </div>
            )}
            <p className="page-meta">
              {subtitle ? `${subtitle} · ` : ''}
              {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
              {totalDur ? ` · ${totalDur}` : ''}
            </p>
          </div>

          <div className="page-header-actions">
            {tracks.length > 0 && (
              <>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => onSelectTrack(tracks[0], tracks)}
                >
                  <Play size={14} fill="currentColor" />
                  <span>Play</span>
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => onShufflePlay(tracks)}
                >
                  <Shuffle size={13} />
                  <span>Shuffle</span>
                </button>
              </>
            )}
            {onDeletePlaylist && (
              <button type="button" className="ghost-btn" onClick={onDeletePlaylist}>
                <Trash2 size={13} />
                <span>Delete</span>
              </button>
            )}
          </div>
        </div>

        {headerExtra}

        {tracks.length > 4 && (
          <div className="list-filter-bar">
            <Search size={13} />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter tracks in this list..."
            />
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="center-state" style={{ height: 240 }}>
            <Music2 size={28} className="muted-icon" />
            <p>{filter ? 'No matching tracks.' : emptyMessage}</p>
          </div>
        ) : (
          <div className="track-list stagger">
            {filtered.map((track, idx) => {
              const isCurrent = currentTrack?.videoId === track.videoId;
              const isLiked = likedIds.has(track.videoId);
              return (
                <div key={track.videoId} className={`track-row ${isCurrent ? 'active' : ''}`}>
                  <div className="track-index" onClick={() => onSelectTrack(track, filtered)}>
                    {isCurrent && isPlaying ? (
                      <div className="eq-bars">
                        <span />
                        <span />
                        <span />
                      </div>
                    ) : (
                      <span className="num">{idx + 1}</span>
                    )}
                    <Play size={13} fill="currentColor" className="hover-play" />
                  </div>

                  <div className="track-thumb" onClick={() => onSelectTrack(track, filtered)}>
                    <Artwork track={track} small iconSize={16} />
                  </div>

                  <div className="track-info" onClick={() => onSelectTrack(track, filtered)}>
                    <div className="track-title">{track.title}</div>
                    <div className="track-artist">
                      <ArtistLinks track={track} />
                      {track.album ? ` · ${track.album}` : ''}
                    </div>
                  </div>

                  <div className={`track-row-actions ${isLiked ? 'always' : ''}`}>
                    <button
                      type="button"
                      className={`row-icon-btn ${isLiked ? 'liked' : ''}`}
                      onClick={() => onToggleLike(track)}
                      title={isLiked ? 'Remove from Liked' : 'Like song'}
                    >
                      <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
                    </button>
                    <PlaylistPicker
                      track={track}
                      playlists={playlists}
                      onAddToPlaylist={onAddToPlaylist}
                      onCreateAndAdd={onCreateAndAdd}
                    />
                    {onRemoveTrack && (
                      <button
                        type="button"
                        className="row-icon-btn"
                        onClick={() => onRemoveTrack(track.videoId)}
                        title="Remove from playlist"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div className="track-duration">{track.durationText}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
