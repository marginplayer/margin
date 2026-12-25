import { ArrowDownToLine, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../types';

/**
 * Proposes new versions inside the app:
 *  - while an update downloads in the background, a small progress card;
 *  - once it is ready, a card offering to install it now (or on next quit).
 */
export function UpdatePrompt() {
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' });
  const [version, setVersion] = useState<string | null>(null);
  const [current, setCurrent] = useState('');
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    window.marginAPI.getAppVersion().then(setCurrent).catch(() => {});
    const apply = (s: UpdateStatus) => {
      setStatus(s);
      if (s.state === 'available' || s.state === 'ready') setVersion(s.version);
    };
    window.marginAPI.getUpdateStatus().then((s) => s && apply(s)).catch(() => {});
    return window.marginAPI.onUpdateStatus(apply);
  }, []);

  const downloading = status.state === 'available' || status.state === 'downloading';
  const ready = status.state === 'ready';
  if (!version || (!downloading && !ready)) return null;
  // "Later" hides the card for this phase; it comes back once the download is ready
  if (dismissed === `${status.state === 'ready' ? 'ready' : 'dl'}:${version}`) return null;

  const percent = status.state === 'downloading' ? status.percent : 0;

  return (
    <div className={`update-card ${ready ? 'ready' : ''}`} role="dialog" aria-label="Update available">
      <div className="update-card-icon">
        {ready ? <Sparkles size={16} /> : <ArrowDownToLine size={16} />}
      </div>
      <div className="update-card-body">
        <div className="update-card-title">
          {ready ? `Margin ${version} is available` : `Downloading Margin ${version}`}
        </div>
        <div className="update-card-desc">
          {ready
            ? `You're on ${current || 'an older version'}. Install now, it only takes a few seconds.`
            : 'The update downloads in the background, keep listening.'}
        </div>
        {!ready && (
          <div className="update-progress" aria-label={`${percent}%`}>
            <span style={{ width: `${Math.max(4, percent)}%` }} />
          </div>
        )}
        <div className="update-card-actions">
          {ready && (
            <button type="button" className="update-primary" onClick={() => window.marginAPI.installUpdate()}>
              Install &amp; restart
            </button>
          )}
          <button
            type="button"
            className="update-link"
            onClick={() => window.marginAPI.openReleaseNotes(version)}
          >
            What's new
          </button>
          {ready && (
            <button type="button" className="update-link" onClick={() => setDismissed(`ready:${version}`)}>
              Later
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        className="update-close"
        onClick={() => setDismissed(`${ready ? 'ready' : 'dl'}:${version}`)}
        aria-label="Hide"
      >
        <X size={13} />
      </button>
    </div>
  );
}
