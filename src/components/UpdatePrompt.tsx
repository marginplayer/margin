import { ArrowDownToLine, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../types';
import { compareVersions } from '../changelog';
import { WhatsNew } from './WhatsNew';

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
  const [notesOpen, setNotesOpen] = useState(false);
  // after an update: show what changed once, on the first launch of the new version
  const [justUpdated, setJustUpdated] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    window.marginAPI
      .getAppVersion()
      .then((v) => {
        if (!/^\d+\.\d+\.\d+$/.test(v)) return;
        const seen = localStorage.getItem('margin_seen_version');
        localStorage.setItem('margin_seen_version', v);
        if (seen && compareVersions(v, seen) > 0) setJustUpdated({ from: seen, to: v });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    window.marginAPI.getAppVersion().then(setCurrent).catch(() => {});
    const apply = (s: UpdateStatus) => {
      setStatus(s);
      if (s.state === 'available' || s.state === 'ready') setVersion(s.version);
    };
    window.marginAPI.getUpdateStatus().then((s) => s && apply(s)).catch(() => {});
    return window.marginAPI.onUpdateStatus(apply);
  }, []);

  // phone apps: Android installs the downloaded APK; iPhone opens the release (Sideloadly)
  const phone = document.documentElement.classList.contains('ios');
  const iPhone = phone && !document.documentElement.classList.contains('android');
  const installLabel = iPhone ? 'Download' : phone ? 'Install' : 'Install & restart';
  const downloading = status.state === 'available' || status.state === 'downloading';
  const ready = status.state === 'ready';

  if (justUpdated) {
    return <WhatsNew from={justUpdated.from} to={justUpdated.to} onClose={() => setJustUpdated(null)} />;
  }
  if (!version || (!downloading && !ready)) return null;
  if (notesOpen) {
    return (
      <WhatsNew
        from={current || null}
        to={version}
        onClose={() => setNotesOpen(false)}
        footer={
          ready && (
            <button type="button" className="update-primary" onClick={() => window.marginAPI.installUpdate()}>
              {installLabel}
            </button>
          )
        }
      />
    );
  }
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
            ? iPhone
              ? `You're on ${current || 'an older version'}. Download the new version and install it with Sideloadly, like the first time.`
              : phone
                ? `You're on ${current || 'an older version'}. Tap Install, then confirm in Android's window.`
                : `You're on ${current || 'an older version'}. Install now, it only takes a few seconds.`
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
              {installLabel}
            </button>
          )}
          <button
            type="button"
            className="update-link"
            onClick={() => setNotesOpen(true)}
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
