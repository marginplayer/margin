import { FolderPlus, RefreshCw, X } from 'lucide-react';
import type { LocalLibrary } from '../types';

interface LocalFoldersProps {
  lib: LocalLibrary | null;
  busy: boolean;
  onAdd: () => void;
  onRemove: (folder: string) => void;
  onRescan: () => void;
}

/** The folders Your Files reads, at the top of the list. */
export function LocalFolders({ lib, busy, onAdd, onRemove, onRescan }: LocalFoldersProps) {
  const folders = lib?.folders ?? [];
  return (
    <div className="local-folders">
      {folders.length === 0 ? (
        <div className="local-intro">
          <p>
            Play your own MP3, FLAC and M4A files, with synced lyrics, even offline. Pick the folders where your
            music is: Margin reads the files there and never changes them.
          </p>
          <button type="button" className="primary-btn" onClick={onAdd} disabled={busy}>
            <FolderPlus size={14} />
            <span>Add a music folder</span>
          </button>
        </div>
      ) : (
        <>
          <ul className="local-folder-list">
            {folders.map((f) => (
              <li key={f}>
                <span className="local-folder-path" title={f}>
                  {f}
                </span>
                <button
                  type="button"
                  className="row-icon-btn"
                  title="Stop reading this folder"
                  aria-label={`Remove ${f}`}
                  onClick={() => onRemove(f)}
                  disabled={busy}
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
          <div className="local-folder-actions">
            <button type="button" className="ghost-btn" onClick={onAdd} disabled={busy}>
              <FolderPlus size={13} />
              <span>Add folder</span>
            </button>
            <button type="button" className="ghost-btn" onClick={onRescan} disabled={busy}>
              <RefreshCw size={13} className={busy || lib?.scanning ? 'spin' : ''} />
              <span>{busy || lib?.scanning ? 'Reading files…' : 'Rescan'}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
