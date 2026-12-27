import { AlertTriangle, ListPlus, Loader2, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SpotifyList, SpotifyTrack, Track } from '../types';
import { findOnYouTube, parsePastedList, type ImportProgress } from '../spotifyImport';
import { parseSpotifyLink } from '../core/spotify';
import { Artwork } from './Artwork';

interface SpotifyImportViewProps {
  /** creates the playlist and opens it */
  onCreate: (name: string, tracks: Track[]) => void;
  onSearchSong: (query: string) => void;
}

type Step =
  | { s: 'input'; error?: string }
  | { s: 'reading' }
  | { s: 'searching'; list: SpotifyList; progress: ImportProgress }
  | { s: 'done'; list: SpotifyList; progress: ImportProgress };

const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

/** Import from Spotify: a link (or a pasted list) → a Margin playlist of YouTube Music songs. */
export function SpotifyImportView({ onCreate, onSearchSong }: SpotifyImportViewProps) {
  const [mode, setMode] = useState<'link' | 'paste'>('link');
  const [link, setLink] = useState('');
  const [pasted, setPasted] = useState('');
  const [step, setStep] = useState<Step>({ s: 'input' });
  const [name, setName] = useState('');
  const cancelled = useRef(false);
  useEffect(() => () => void (cancelled.current = true), []);

  const api = window.marginAPI;

  const run = async (list: SpotifyList) => {
    setName(list.name);
    const empty: ImportProgress = { done: 0, total: list.tracks.length, found: [], missing: [] };
    setStep({ s: 'searching', list, progress: empty });
    const progress = await findOnYouTube(
      list.tracks,
      (q) => api.searchMusic(q),
      (p) => !cancelled.current && setStep({ s: 'searching', list, progress: p }),
      () => cancelled.current
    );
    if (!cancelled.current) setStep({ s: 'done', list, progress });
  };

  const start = async () => {
    cancelled.current = false;
    try {
      if (mode === 'link') {
        if (!parseSpotifyLink(link)) {
          setStep({ s: 'input', error: 'Paste the link of a Spotify playlist, album or song (Share › Copy link).' });
          return;
        }
        setStep({ s: 'reading' });
        await run(await api.spotifyRead!(link));
      } else {
        const items = parsePastedList(pasted);
        if (items.length === 0) {
          setStep({ s: 'input', error: 'Paste one song per line.' });
          return;
        }
        setStep({ s: 'reading' });
        // song links copied from the Spotify app: read each one
        const tracks: SpotifyTrack[] = [];
        for (const it of items) {
          if ('link' in it) {
            try {
              tracks.push(...(await api.spotifyRead!(it.link)).tracks);
            } catch {
              // a song Spotify won't show: skipped
            }
          } else tracks.push(it);
          if (cancelled.current) return;
        }
        await run({ kind: 'playlist', name: 'Imported playlist', cover: '', tracks, maybeMore: false });
      }
    } catch (err) {
      setStep({ s: 'input', error: (err as Error).message || 'Spotify can’t be reached.' });
    }
  };

  const reset = () => {
    cancelled.current = true;
    setStep({ s: 'input' });
  };

  return (
    <div className="scroll-view view-enter">
      <div className="results-section spotify-import">
        <h1 className="page-title">Import from Spotify</h1>
        <p className="page-meta">Recreate a Spotify playlist with the same songs from YouTube Music.</p>

        {(step.s === 'input' || step.s === 'reading') && (
          <div className="spi-card">
            <div className="spi-tabs" role="tablist">
              <button type="button" className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>
                Link
              </button>
              <button type="button" className={mode === 'paste' ? 'active' : ''} onClick={() => setMode('paste')}>
                List of songs
              </button>
            </div>
            {mode === 'link' ? (
              <>
                <input
                  className="spi-input"
                  type="url"
                  inputMode="url"
                  placeholder="https://open.spotify.com/playlist/…"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && start()}
                  disabled={step.s === 'reading'}
                />
                <p className="spi-hint">
                  In Spotify: on the playlist, <b>Share › Copy link</b>. It must be public. Margin reads up to 100
                  songs from a link; for longer playlists, use <b>List of songs</b>.
                </p>
              </>
            ) : (
              <>
                <textarea
                  className="spi-input spi-textarea"
                  placeholder={'One song per line:\nThe Weeknd - Blinding Lights\nhttps://open.spotify.com/track/…'}
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  disabled={step.s === 'reading'}
                />
                <p className="spi-hint">
                  On a computer, in the Spotify app: open the playlist, click a song, press <b>Ctrl+A</b> then{' '}
                  <b>Ctrl+C</b>, and paste here. Lines like “Artist - Title” work too.
                </p>
              </>
            )}
            {step.s === 'input' && step.error && (
              <p className="spi-error">
                <AlertTriangle size={13} /> {step.error}
              </p>
            )}
            <button type="button" className="primary-btn" onClick={start} disabled={step.s === 'reading'}>
              {step.s === 'reading' ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
              <span>{step.s === 'reading' ? 'Reading Spotify…' : 'Find the songs'}</span>
            </button>
          </div>
        )}

        {(step.s === 'searching' || step.s === 'done') && (
          <div className="spi-card">
            <div className="spi-head">
              {step.list.cover ? <img className="spi-cover" src={step.list.cover} alt="" /> : null}
              <div className="spi-head-text">
                <div className="spi-name">{step.list.name}</div>
                <div className="spi-sub">
                  {step.list.owner ? `${step.list.owner} · ` : ''}
                  {songs(step.list.tracks.length)} on Spotify
                </div>
              </div>
              <button type="button" className="row-icon-btn" title="Start over" onClick={reset}>
                <X size={14} />
              </button>
            </div>
            {step.list.maybeMore && (
              <p className="spi-hint">
                <AlertTriangle size={12} /> Spotify shows only the first 100 songs of a link. For the rest, use{' '}
                <b>List of songs</b>.
              </p>
            )}
            <div className="spi-progress" aria-label="Progress">
              <div style={{ width: `${(step.progress.done / Math.max(1, step.progress.total)) * 100}%` }} />
            </div>
            <div className="spi-sub">
              {step.s === 'searching'
                ? `Looking on YouTube Music… ${step.progress.done} / ${step.progress.total}`
                : `Found ${step.progress.found.length} of ${songs(step.progress.total)}`}
            </div>

            {step.s === 'done' && (
              <>
                {step.progress.found.length > 0 && (
                  <div className="spi-save">
                    <input
                      className="spi-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      aria-label="Playlist name"
                    />
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => onCreate(name.trim() || step.list.name, step.progress.found)}
                    >
                      <ListPlus size={14} />
                      <span>Create playlist</span>
                    </button>
                  </div>
                )}
                <ul className="spi-list">
                  {step.progress.found.slice(0, 200).map((t, i) => (
                    <li key={`${t.videoId}-${i}`}>
                      <Artwork track={t} small className="spi-art" />
                      <div className="spi-track">
                        <span>{t.title}</span>
                        <small>{t.artist}</small>
                      </div>
                    </li>
                  ))}
                </ul>
                {step.progress.missing.length > 0 && (
                  <>
                    <div className="spi-missing-title">Not found on YouTube Music</div>
                    <ul className="spi-list spi-missing">
                      {step.progress.missing.map((t, i) => (
                        <li key={i}>
                          <div className="spi-track">
                            <span>{t.title}</span>
                            <small>{t.artists.join(', ')}</small>
                          </div>
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => onSearchSong(`${t.title} ${t.artists[0] ?? ''}`.trim())}
                          >
                            <Search size={12} />
                            <span>Search</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
