import { FolderPlus, RefreshCw, X } from 'lucide-react';
import type { LocalLibrary } from '../types';

interface LocalFoldersProps {
  lib: LocalLibrary | null;
  busy: boolean;
  onAdd: () => void;
  onRemove: (folder: string) => void;
  onRescan: () => void;
}

/** null on the computer */
const phone = (): 'ios' | 'android' | null => {
  const c = document.documentElement.classList;
  if (!c.contains('ios')) return null;
  return c.contains('android') ? 'android' : 'ios';
};

/** The folders Your Files reads, at the top of the list. */
export function LocalFolders({ lib, busy, onAdd, onRemove, onRescan }: LocalFoldersProps) {
  const folders = lib?.folders ?? [];
  const on = phone();
  // On iPhone, apps can't keep reading a folder of the Files app: Margin keeps
  // its own copy of what you add (ios/Margin/LocalFiles.swift)
  const addLabel = on === 'ios' ? 'Add music' : 'Add a music folder';
  const intro =
    on === 'ios'
      ? 'Play your own MP3, FLAC and M4A files, with synced lyrics, even offline. Add songs or whole folders from the Files app: Margin keeps a copy inside the app, the originals stay as they are. You can also drop files in Files › On My iPhone › Margin.'
      : on === 'android'
        ? 'Play the MP3, FLAC and M4A files on your phone, with synced lyrics, even offline. Pick the folders where your music is (Music, Download…): Margin reads the files there and never changes them.'
        : 'Play your own MP3, FLAC and M4A files, with synced lyrics, even offline. Pick the folders where your music is: Margin reads the files there and never changes them.';
  const removeTitle = on === 'ios' ? 'Delete this copy from Margin' : 'Stop reading this folder';
  return (
    <div className="local-folders">
      {folders.length === 0 ? (
        <div className="local-intro">
          <p>{intro}</p>
          <button type="button" className="primary-btn" onClick={onAdd} disabled={busy}>
            <FolderPlus size={14} />
            <span>{addLabel}</span>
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
                  title={removeTitle}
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
              <span>{on === 'ios' ? 'Add music' : 'Add folder'}</span>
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
