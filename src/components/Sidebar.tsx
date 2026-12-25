import {
  AlignLeft,
  Clock,
  Heart,
  Home,
  ListMusic,
  Plus,
  Repeat,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import type { Track } from '../types';

export type AppView =
  | { type: 'home' }
  | { type: 'search' }
  | { type: 'liked' }
  | { type: 'recent' }
  | { type: 'repeat' }
  | { type: 'mix' }
  | { type: 'playlist'; id: string }
  | { type: 'lyrics' }
  | { type: 'settings' };

export interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
}

interface SidebarProps {
  view: AppView;
  onNavigate: (view: AppView) => void;
  likedCount: number;
  recentCount: number;
  repeatCount: number;
  mixCount: number;
  playlists: Playlist[];
  onCreatePlaylist: (name: string) => void;
  hasCurrentTrack: boolean;
  isPlaying: boolean;
}

export function Sidebar({
  view,
  onNavigate,
  likedCount,
  recentCount,
  repeatCount,
  mixCount,
  playlists,
  onCreatePlaylist,
  hasCurrentTrack,
  isPlaying,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewName('');
    setCreating(false);
  };

  return (
    <aside className="sidebar">
      <nav className="sidebar-group">
        <button
          type="button"
          className={`nav-item ${view.type === 'home' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'home' })}
        >
          <Home size={16} />
          <span className="nav-item-label">Home</span>
        </button>

        <button
          type="button"
          className={`nav-item ${view.type === 'search' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'search' })}
        >
          <Search size={16} />
          <span className="nav-item-label">Search</span>
        </button>

        <button
          type="button"
          className={`nav-item ${view.type === 'lyrics' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'lyrics' })}
          disabled={!hasCurrentTrack}
        >
          <AlignLeft size={16} />
          <span className="nav-item-label">Now Playing</span>
          {hasCurrentTrack && isPlaying && (
            <span className="eq-bars sidebar-eq" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          )}
        </button>
      </nav>

      <div className="sidebar-heading">
        <span>Smart</span>
      </div>
      <nav className="sidebar-group">
        <button
          type="button"
          className={`nav-item ${view.type === 'liked' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'liked' })}
        >
          <Heart size={16} />
          <span className="nav-item-label">Liked Songs</span>
          {likedCount > 0 && <span className="nav-count">{likedCount}</span>}
        </button>

        <button
          type="button"
          className={`nav-item ${view.type === 'mix' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'mix' })}
        >
          <Sparkles size={16} />
          <span className="nav-item-label">Your Mix</span>
          {mixCount > 0 && <span className="nav-count">{mixCount}</span>}
        </button>

        <button
          type="button"
          className={`nav-item ${view.type === 'repeat' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'repeat' })}
        >
          <Repeat size={16} />
          <span className="nav-item-label">On Repeat</span>
          {repeatCount > 0 && <span className="nav-count">{repeatCount}</span>}
        </button>

        <button
          type="button"
          className={`nav-item ${view.type === 'recent' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'recent' })}
        >
          <Clock size={16} />
          <span className="nav-item-label">Recently Played</span>
          {recentCount > 0 && <span className="nav-count">{recentCount}</span>}
        </button>
      </nav>

      <div className="sidebar-heading">
        <span>Playlists</span>
        <button
          type="button"
          className="sidebar-add-btn"
          onClick={() => setCreating((c) => !c)}
          title="New playlist"
          aria-label="New playlist"
        >
          <Plus size={14} />
        </button>
      </div>

      {creating && (
        <form className="playlist-inline-form" onSubmit={handleSubmit}>
          <input
            type="text"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setCreating(false)}
            placeholder="Playlist name"
          />
          <button type="submit">Add</button>
        </form>
      )}

      <nav className="sidebar-group">
        {playlists.length === 0 && !creating && (
          <div className="sidebar-empty-hint">Click + to create a playlist</div>
        )}
        {playlists.map((pl) => (
          <button
            key={pl.id}
            type="button"
            className={`nav-item ${view.type === 'playlist' && view.id === pl.id ? 'active' : ''}`}
            onClick={() => onNavigate({ type: 'playlist', id: pl.id })}
          >
            <ListMusic size={16} />
            <span className="nav-item-label">{pl.name}</span>
            {pl.tracks.length > 0 && <span className="nav-count">{pl.tracks.length}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`nav-item ${view.type === 'settings' ? 'active' : ''}`}
          onClick={() => onNavigate({ type: 'settings' })}
        >
          <Settings size={16} />
          <span className="nav-item-label">Settings</span>
        </button>
      </div>
    </aside>
  );
}
