import { Heart, Loader2, Music2, Play } from 'lucide-react';
import type { SearchOverview, Track } from '../types';
import { hasResults, SearchResultsBody } from './SearchResults';
import { PlaylistPicker } from './PlaylistPicker';
import { ArtistLinks } from '../nav';
import type { Playlist } from './Sidebar';
import { Artwork } from './Artwork';

interface SearchPanelProps {
  results: Track[];
  /** every category of the last search, where the app can search them */
  overview: SearchOverview | null;
  onTogglePlay: () => void;
  onShufflePlay: (list: Track[]) => void;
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
  overview,
  onTogglePlay,
  onShufflePlay,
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
            <h1 className="page-title">{overview && !isSearching ? overview.query : 'Search'}</h1>
            <p className="page-meta">
              {overview && !isSearching
                ? 'Songs, artists, albums, playlists and podcasts from YouTube Music'
                : hasSearched && !isSearching
                  ? `${results.length} ${results.length === 1 ? 'result' : 'results'}`
                  : 'Find any song, artist, album, playlist or podcast'}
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

        {!isSearching && overview && hasResults(overview) && (
          <SearchResultsBody
            overview={overview}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            likedIds={likedIds}
            playlists={playlists}
            onSelectTrack={onSelectTrack}
            onShufflePlay={onShufflePlay}
            onTogglePlay={onTogglePlay}
            onToggleLike={onToggleLike}
            onAddToPlaylist={onAddToPlaylist}
            onCreateAndAdd={onCreateAndAdd}
          />
        )}

        {!isSearching && hasSearched && results.length === 0 && !(overview && hasResults(overview)) && (
          <div className="center-state" style={{ height: 280 }}>
            <Music2 size={28} className="muted-icon" />
            <p>No results found. Try another search.</p>
          </div>
        )}

        {!isSearching && !overview && results.length > 0 && (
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
                    <Artwork track={track} small iconSize={16} />
                  </div>

                  <div className="track-info" onClick={() => onSelectTrack(track, results)}>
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
