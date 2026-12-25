import { Download, LogOut, Moon, RefreshCw, RotateCw, Sun, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AccentTheme, UpdateStatus } from '../types';
import { useAccount } from '../useAccount';
import { DiscordIcon } from './DiscordIcon';

export interface AppSettings {
  theme: 'dark' | 'light';
  accent: AccentTheme;
  lyricsSize: 'compact' | 'normal' | 'large';
  showBackdrop: boolean;
  autoplayRadio: boolean;
  discordRpc: boolean;
}

interface SettingsViewProps {
  settings: AppSettings;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClearRecent: () => void;
  recentCount: number;
  onExportLibrary: () => void;
  onImportLibrary: (json: string) => void;
}

const ACCENTS: Array<{ id: AccentTheme; label: string; swatch: string }> = [
  { id: 'sage', label: 'Sage', swatch: '#d9f2b8' },
  { id: 'mono', label: 'Mono', swatch: '#f4f4f6' },
  { id: 'ice', label: 'Ice', swatch: '#c8dcf5' },
  { id: 'sand', label: 'Sand', swatch: '#eadcc4' },
];

const SHORTCUTS = [
  { keys: 'Space', label: 'Play / Pause' },
  { keys: 'Ctrl K', label: 'Focus search' },
  { keys: '← / →', label: 'Seek 5 seconds' },
  { keys: '↑ / ↓', label: 'Volume up / down' },
  { keys: 'M', label: 'Mute / Unmute' },
  { keys: 'L', label: 'Like current track' },
  { keys: 'S', label: 'Toggle shuffle' },
  { keys: 'R', label: 'Cycle repeat mode' },
  { keys: 'Shift N / P', label: 'Next / previous track' },
  { keys: 'Q', label: 'Toggle queue' },
];

export function SettingsView({
  settings,
  onUpdate,
  onClearRecent,
  recentCount,
  onExportLibrary,
  onImportLibrary,
}: SettingsViewProps) {
  const { account, loginPhase, login, cancel, logout } = useAccount();
  const [rpcConnected, setRpcConnected] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState('');
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' });

  useEffect(() => {
    window.marginAPI.getAppVersion().then(setVersion).catch(() => {});
    window.marginAPI.getUpdateStatus().then((s) => s && setUpdate(s)).catch(() => {});
    return window.marginAPI.onUpdateStatus(setUpdate);
  }, []);

  const updateLabel = (() => {
    switch (update.state) {
      case 'dev':
        return 'Updates are disabled in development builds.';
      case 'checking':
        return 'Checking for updates...';
      case 'none':
        return 'You are on the latest version.';
      case 'available':
        return `Version ${update.version} found, downloading...`;
      case 'downloading':
        return `Downloading update... ${update.percent}%`;
      case 'ready':
        return `Version ${update.version} is ready to install.`;
      case 'error':
        return `Could not check for updates: ${update.message}`;
      default:
        return 'Margin updates itself automatically in the background.';
    }
  })();

  useEffect(() => {
    let active = true;
    const check = () => {
      window.marginAPI
        .discordStatus()
        .then((s) => active && setRpcConnected(s.connected))
        .catch(() => {});
    };
    check();
    const id = window.setInterval(check, 2500);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [settings.discordRpc]);

  return (
    <div className="scroll-view view-enter">
      <div className="settings-container">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-meta">Customize appearance, playback, and lyrics.</p>
        </div>

        <section className="settings-card">
          <div className="setting-row">
            {account.signedIn ? (
              <div className="account-row">
                <img className="account-avatar lg" src={account.profile.avatarUrl} alt="" referrerPolicy="no-referrer" />
                <div>
                  <div className="setting-title">{account.profile.name}</div>
                  <div className="setting-desc">
                    Signed in with Discord as @{account.profile.username}. Library sync is coming next.
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div className="setting-title">Account</div>
                <div className="setting-desc">
                  {loginPhase === 'waiting'
                    ? 'Finish signing in on the Discord page that opened in your browser.'
                    : loginPhase === 'error'
                      ? 'Sign-in did not finish. Try again.'
                      : 'Optional. Sign in with Discord to show your profile and, soon, sync your library across computers.'}
                </div>
              </div>
            )}
            {account.signedIn ? (
              <button type="button" className="ghost-btn" onClick={logout}>
                <LogOut size={13} />
                <span>Sign out</span>
              </button>
            ) : loginPhase === 'waiting' ? (
              <button type="button" className="ghost-btn" onClick={cancel}>
                <span>Cancel</span>
              </button>
            ) : (
              <button type="button" className="ghost-btn discord-btn" onClick={login}>
                <DiscordIcon size={14} />
                <span>Sign in with Discord</span>
              </button>
            )}
          </div>
        </section>

        <section className="settings-card">
          <div className="setting-row">
            <div>
              <div className="setting-title">Appearance</div>
              <div className="setting-desc">Switch between crisp white and deep black.</div>
            </div>
            <div className="segmented">
              <button
                type="button"
                className={settings.theme === 'light' ? 'active' : ''}
                onClick={() => onUpdate({ theme: 'light' })}
              >
                <Sun size={13} />
                <span>Light</span>
              </button>
              <button
                type="button"
                className={settings.theme === 'dark' ? 'active' : ''}
                onClick={() => onUpdate({ theme: 'dark' })}
              >
                <Moon size={13} />
                <span>Dark</span>
              </button>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-title">Accent</div>
              <div className="setting-desc">Pick the subtle highlight tone across the app.</div>
            </div>
            <div className="accent-swatches">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={`accent-swatch ${settings.accent === a.id ? 'active' : ''}`}
                  onClick={() => onUpdate({ accent: a.id })}
                  title={a.label}
                >
                  <span style={{ background: a.swatch }} />
                  <small>{a.label}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-title">Artwork backdrop</div>
              <div className="setting-desc">
                Subtle blurred album artwork behind the lyrics view.
              </div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${settings.showBackdrop ? 'on' : ''}`}
              onClick={() => onUpdate({ showBackdrop: !settings.showBackdrop })}
              aria-label="Toggle artwork backdrop"
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-title">Lyrics size</div>
              <div className="setting-desc">Adjust line scale on the Now Playing screen.</div>
            </div>
            <div className="segmented">
              {(['compact', 'normal', 'large'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={settings.lyricsSize === sz ? 'active' : ''}
                  onClick={() => onUpdate({ lyricsSize: sz })}
                >
                  {sz.charAt(0).toUpperCase() + sz.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="settings-card">
          <div className="setting-row">
            <div>
              <div className="setting-title">Autoplay similar tracks</div>
              <div className="setting-desc">
                Automatically extend your queue with related YouTube Music tracks.
              </div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${settings.autoplayRadio ? 'on' : ''}`}
              onClick={() => onUpdate({ autoplayRadio: !settings.autoplayRadio })}
              aria-label="Toggle autoplay radio"
            />
          </div>

          <div className="setting-row">
            <div>
              <div className="setting-title">Listening history</div>
              <div className="setting-desc">
                {recentCount > 0
                  ? `${recentCount} recent ${recentCount === 1 ? 'track' : 'tracks'} stored locally.`
                  : 'Your recently played list is empty.'}
              </div>
            </div>
            <button
              type="button"
              className="ghost-btn"
              onClick={onClearRecent}
              disabled={recentCount === 0}
            >
              <Trash2 size={13} />
              <span>Clear</span>
            </button>
          </div>
        </section>

        <section className="settings-card">
          <div className="setting-row">
            <div>
              <div className="setting-title">Library backup</div>
              <div className="setting-desc">
                Export your liked songs, playlists and stats to a file, or import them on another computer.
              </div>
            </div>
            <div className="setting-actions">
              <button type="button" className="ghost-btn" onClick={onExportLibrary}>
                <Download size={13} />
                <span>Export</span>
              </button>
              <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>
                <Upload size={13} />
                <span>Import</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportLibrary(await file.text());
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        </section>

        <section className="settings-card">
          <div className="setting-row">
            <div>
              <div className="discord-id-header">
                <div className="setting-title">Discord Rich Presence</div>
                <span className={`rpc-status ${settings.discordRpc && rpcConnected ? 'on' : ''}`}>
                  <i />
                  {!settings.discordRpc
                    ? 'Off'
                    : rpcConnected
                      ? 'Connected'
                      : 'Waiting for Discord'}
                </span>
              </div>
              <div className="setting-desc">
                Share the current song, artwork, and live progress on your Discord profile.
              </div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${settings.discordRpc ? 'on' : ''}`}
              onClick={() => onUpdate({ discordRpc: !settings.discordRpc })}
              aria-label="Toggle Discord Rich Presence"
            />
          </div>
        </section>

        <section className="settings-card">
          <div className="setting-row">
            <div>
              <div className="setting-title">Margin {version && <span className="version-tag">v{version}</span>}</div>
              <div className="setting-desc">{updateLabel}</div>
            </div>
            {update.state === 'ready' ? (
              <button type="button" className="ghost-btn primary" onClick={() => window.marginAPI.installUpdate()}>
                <RotateCw size={13} />
                <span>Restart to update</span>
              </button>
            ) : (
              <button
                type="button"
                className="ghost-btn"
                disabled={update.state === 'dev' || update.state === 'checking' || update.state === 'downloading'}
                onClick={() => window.marginAPI.checkForUpdates().then((s) => s && setUpdate(s))}
              >
                <RefreshCw size={13} className={update.state === 'checking' ? 'spin' : ''} />
                <span>Check now</span>
              </button>
            )}
          </div>
        </section>

        <section className="settings-card">
          <div className="setting-row setting-row-col">
            <div className="setting-title">Keyboard shortcuts</div>
            <div className="shortcut-grid">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="shortcut-item">
                  <span>{s.label}</span>
                  <kbd>{s.keys}</kbd>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
