import { Heart, Loader2, Music2, Play } from 'lucide-react';
import type { Track } from '../types';
import { PlaylistPicker } from './PlaylistPicker';
import type { Playlist } from './Sidebar';

interface SearchPanelProps {
  results: Track[];
  isSearching: boolean;
  hasSearched: boolean;
  currentTrack: Track | null;
  isPlaying: boolean;
  likedIds: Set<string>;
  playlists: Playlist[];
  onSelectTrack: (track: Track, list: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (name: string, track: Track) => void;
}

export function SearchPanel({
  results,
  isSearching,
  hasSearched,
  currentTrack,
  isPlaying,
  likedIds,
  playlists,
  onSelectTrack,
  onToggleLike,
  onAddToPlaylist,
  onCreateAndAdd,
}: SearchPanelProps) {
  return (
    <div className="scroll-view view-enter">
      <div className="results-section">
        <div className="page-header-row">
          <div>
            <h1 className="page-title">Search</h1>
            <p className="page-meta">
              {hasSearched && !isSearching
                ? `${results.length} ${results.length === 1 ? 'result' : 'results'}`
                : 'Find any song or artist from YouTube Music'}
            </p>
          </div>
        </div>

        {!hasSearched && !isSearching && (
          <div className="center-state" style={{ height: 280 }}>
            <Music2 size={28} className="muted-icon" />
            <p>Type a song or artist in the search bar above.</p>
          </div>
        )}

        {isSearching && (
          <div className="center-state" style={{ height: 280 }}>
            <Loader2 size={22} className="spin" />
            <p>Searching...</p>
          </div>
        )}

        {!isSearching && hasSearched && results.length === 0 && (
          <div className="center-state" style={{ height: 280 }}>
            <Music2 size={28} className="muted-icon" />
            <p>No results found. Try another search.</p>
          </div>
        )}

        {!isSearching && results.length > 0 && (
          <div className="track-list stagger">
            {results.map((track, idx) => {
              const isCurrent = currentTrack?.videoId === track.videoId;
              const isLiked = likedIds.has(track.videoId);
              return (
                <div key={track.videoId} className={`track-row ${isCurrent ? 'active' : ''}`}>
                  <div className="track-index" onClick={() => onSelectTrack(track, results)}>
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

                  <div className="track-thumb" onClick={() => onSelectTrack(track, results)}>
                    {track.thumbnail ? (
                      <img src={track.thumbnail} alt={track.title} loading="lazy" />
                    ) : (
                      <Music2 size={16} />
                    )}
                  </div>

                  <div className="track-info" onClick={() => onSelectTrack(track, results)}>
                    <div className="track-title">{track.title}</div>
                    <div className="track-artist">
                      {track.artist}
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
