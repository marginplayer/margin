import { Check, ListEnd, ListPlus, ListStart, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Track } from '../types';
import { useQueueActions } from '../queueActions';
import type { Playlist } from './Sidebar';

interface PlaylistPickerProps {
  track: Track;
  playlists: Playlist[];
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (name: string, track: Track) => void;
  variant?: 'icon' | 'button';
}

export function PlaylistPicker({
  track,
  playlists,
  onAddToPlaylist,
  onCreateAndAdd,
  variant = 'icon',
}: PlaylistPickerProps) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const queue = useQueueActions();

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateAndAdd(trimmed, track);
    setNewName('');
    setOpen(false);
  };

  return (
    <div className="picker-wrap" ref={wrapRef} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={variant === 'button' ? 'ghost-btn' : 'row-icon-btn'}
        onClick={() => setOpen((o) => !o)}
        title="Add to queue or playlist"
        aria-label="Add to queue or playlist"
      >
        <ListPlus size={variant === 'button' ? 14 : 15} />
        {variant === 'button' && <span>Add to</span>}
      </button>

      {open && (
        <div className="picker-menu">
          <div className="picker-queue">
            <button
              type="button"
              className="picker-item"
              onClick={() => {
                queue.playNext(track);
                setOpen(false);
              }}
            >
              <span className="picker-item-name">Play next</span>
              <ListStart size={13} />
            </button>
            <button
              type="button"
              className="picker-item"
              onClick={() => {
                queue.addToQueue(track);
                setOpen(false);
              }}
            >
              <span className="picker-item-name">Add to queue</span>
              <ListEnd size={13} />
            </button>
          </div>
          <div className="picker-title">Add to playlist</div>

          <div className="picker-list">
            {playlists.length === 0 ? (
              <div className="picker-empty">No playlists yet.</div>
            ) : (
              playlists.map((pl) => {
                const alreadyIn = pl.tracks.some((t) => t.videoId === track.videoId);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    className={`picker-item ${alreadyIn ? 'added' : ''}`}
                    onClick={() => {
                      onAddToPlaylist(pl.id, track);
                      setOpen(false);
                    }}
                  >
                    <span className="picker-item-name">{pl.name}</span>
                    {alreadyIn ? <Check size={13} /> : <Plus size={13} />}
                  </button>
                );
              })
            )}
          </div>

          <form className="picker-create" onSubmit={handleCreate}>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New playlist..."
            />
            <button type="submit" disabled={!newName.trim()}>
              <Plus size={13} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
