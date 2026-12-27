import { Check, Copy, Download, ListPlus, LogOut, Sparkles, Moon, RefreshCw, RotateCw, Sun, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AccentTheme, UpdateStatus, AudioEffects } from '../types';
import { useAccount } from '../useAccount';
import { clearSyncBase, useSyncStatus } from '../useLibrarySync';
import { DiscordIcon } from './DiscordIcon';
import { WhatsNew } from './WhatsNew';

export interface AppSettings {
  theme: 'dark' | 'light';
  accent: AccentTheme;
  lyricsSize: 'compact' | 'normal' | 'large';
  showBackdrop: boolean;
  autoplayRadio: boolean;
  discordRpc: boolean;
  /** Overall size of the interface */
  interfaceScale: 'small' | 'normal' | 'large';
  reduceMotion: boolean;
  /** Jump to the lyrics screen when a song starts */
  openLyricsOnPlay: boolean;
  /** System notification when the song changes while Margin is in the background */
  notifyOnTrack: boolean;
  /** Private session: plays are not added to history or stats */
  privateSession: boolean;
  /** Discord shows "Listening to music" without the song */
  discordHideDetails: boolean;
  /** Trending and new releases shelves on the home page */
  homeSuggestions: boolean;
  /** Sound effects (bass boost, slowed, reverb, 8D) */
  audioFx: AudioEffects;
  /** Public Now Playing card for websites and READMEs (needs an account) */
  shareNowPlaying: boolean;
}

interface SettingsViewProps {
  settings: AppSettings;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClearRecent: () => void;
  recentCount: number;
  onExportLibrary: () => void;
  onImportLibrary: (json: string) => void;
  onImportSpotify?: () => void;
}

const ACCENTS: Array<{ id: AccentTheme; label: string; swatch: string }> = [
  { id: 'rose', label: 'Rose', swatch: '#ff5c8a' },
  { id: 'flame', label: 'Flame', swatch: '#ff8a3d' },
  { id: 'violet', label: 'Violet', swatch: '#9d7bff' },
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
  onImportSpotify,
}: SettingsViewProps) {
  const { account, loginPhase, login, cancel, logout } = useAccount();
  const sync = useSyncStatus();
  const [deleting, setDeleting] = useState(false);
  const syncLabel =
    sync.state === 'syncing'
      ? 'Syncing your library…'
      : sync.state === 'error'
        ? 'Could not sync right now. Margin will try again.'
        : sync.state === 'synced' && sync.at
          ? `Library synced ${formatAgo(sync.at)}.`
          : 'Library sync is on.';

  const deleteAccount = async () => {
    const ok = window.confirm(
      'Delete your Margin account?\n\nYour library saved online (liked songs, playlists, history) is deleted for good. ' +
        'Everything stays on this computer.'
    );
    if (!ok) return;
    setDeleting(true);
    try {
      await window.marginAPI.deleteAccount();
      clearSyncBase();
    } catch {
      window.alert('Could not delete the account right now. Check your connection and try again.');
    } finally {
      setDeleting(false);
    }
  };
  const [rpcConnected, setRpcConnected] = useState(false);
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  /** iPhone / Android app: no keyboard, no Windows options, updates come with a new build */
  const phone = document.documentElement.classList.contains('ios');
  const iPhone = phone && !document.documentElement.classList.contains('android');
  useEffect(() => {
    window.marginAPI.getLaunchAtLogin?.().then(setLaunchAtLogin).catch(() => {});
  }, []);

  const toggleRow = (key: keyof AppSettings, title: string, desc: string) => (
    <div className="setting-row" key={key}>
      <div>
        <div className="setting-title">{title}</div>
        <div className="setting-desc">{desc}</div>
      </div>
      <button
        type="button"
        className={`toggle-switch ${settings[key] ? 'on' : ''}`}
        onClick={() => onUpdate({ [key]: !settings[key] } as Partial<AppSettings>)}
        aria-label={title}
      />
    </div>
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState('');
  const [notesOpen, setNotesOpen] = useState(false);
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
        return iPhone
          ? `Version ${update.version} is out. Download it and install it with Sideloadly.`
          : `Version ${update.version} is ready to install.`;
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
                    @{account.profile.username} · {syncLabel}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div className="setting-title">Account</div>
                <div className="setting-desc">
                  {loginPhase === 'waiting'
                    ? phone
                      ? 'Finish signing in on the Discord page.'
                      : 'Finish signing in on the Discord page that opened in your browser.'
                    : loginPhase === 'error'
                      ? 'Sign-in did not finish. Try again.'
                      : `Optional. Sign in with Discord to keep your liked songs, playlists and history in sync across ${phone ? 'your phone and computers' : 'computers'}.`}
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
          {account.signedIn && (
            <div className="setting-row">
              <div>
                <div className="setting-title">Delete account</div>
                <div className="setting-desc">
                  Erases your library from Margin's servers. It stays on this {phone ? 'phone' : 'computer'}.{' '}
                  <a href="https://marginplayer.com/privacy" target="_blank" rel="noreferrer" className="setting-link">
                    Privacy
                  </a>
                </div>
              </div>
              <button type="button" className="ghost-btn danger" onClick={deleteAccount} disabled={deleting}>
                <Trash2 size={13} />
                <span>{deleting ? 'Deleting…' : 'Delete'}</span>
              </button>
            </div>
          )}
        </section>

        {account.signedIn && (
          <>
            <h2 className="settings-section-title">Share on the web</h2>
            <section className="settings-card">
              <div className="setting-row">
                <div>
                  <div className="setting-title">Share what I'm listening to</div>
                  <div className="setting-desc">
                    Show the song you're playing on your website, blog or GitHub profile, with a live card. Anyone with
                    the link can see it. Private sessions are never shared.
                  </div>
                </div>
                <button
                  type="button"
                  className={`toggle-switch ${settings.shareNowPlaying ? 'on' : ''}`}
                  onClick={() => onUpdate({ shareNowPlaying: !settings.shareNowPlaying })}
                  aria-label="Share what I'm listening to"
                />
              </div>
              {settings.shareNowPlaying && <ShareCodes userId={account.profile.id} />}
            </section>
          </>
        )}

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

        <h2 className="settings-section-title">Interface</h2>
        <section className="settings-card">
          {!phone && (
          <div className="setting-row">
            <div>
              <div className="setting-title">Interface size</div>
              <div className="setting-desc">Make everything a little smaller or bigger.</div>
            </div>
            <div className="segmented">
              {(['small', 'normal', 'large'] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  className={settings.interfaceScale === size ? 'active' : ''}
                  onClick={() => onUpdate({ interfaceScale: size })}
                >
                  {size === 'small' ? 'Small' : size === 'normal' ? 'Normal' : 'Large'}
                </button>
              ))}
            </div>
          </div>
          )}
          {toggleRow('reduceMotion', 'Reduce motion', 'Turn off animations and moving effects.')}
          {toggleRow('homeSuggestions', 'Suggestions on Home', 'Show Trending now and Fresh releases from YouTube Music.')}
        </section>

        <h2 className="settings-section-title">Playback</h2>
        <section className="settings-card">
          {toggleRow('openLyricsOnPlay', 'Open lyrics when a song starts', 'Jump to the Now Playing screen every time you pick a song.')}
          {!phone && toggleRow('notifyOnTrack', 'Song change notifications', 'Show a Windows notification when the song changes while Margin is in the background.')}
        </section>

        <h2 className="settings-section-title">Privacy</h2>
        <section className="settings-card">
          {toggleRow('privateSession', 'Private session', 'What you play is not added to your history, stats or mixes.')}
          {toggleRow('discordHideDetails', 'Hide song on Discord', 'Discord shows "Listening to music" without the title or artwork.')}
        </section>

        {!phone && (<>
        <h2 className="settings-section-title">System</h2>
        <section className="settings-card">
          <div className="setting-row">
            <div>
              <div className="setting-title">Open Margin when Windows starts</div>
              <div className="setting-desc">Start Margin automatically when you sign in to your PC.</div>
            </div>
            <button
              type="button"
              className={`toggle-switch ${launchAtLogin ? 'on' : ''}`}
              onClick={() =>
                window.marginAPI
                  .setLaunchAtLogin(!launchAtLogin)
                  .then(setLaunchAtLogin)
                  .catch(() => {})
              }
              aria-label="Open Margin when Windows starts"
            />
          </div>
        </section>
        </>)}

        <h2 className="settings-section-title">Library</h2>
        <section className="settings-card">
          {onImportSpotify && (
            <div className="setting-row">
              <div>
                <div className="setting-title">Import from Spotify</div>
                <div className="setting-desc">
                  Paste a Spotify playlist link: Margin finds the same songs on YouTube Music and makes a playlist.
                </div>
              </div>
              <div className="setting-actions">
                <button type="button" className="ghost-btn" onClick={onImportSpotify}>
                  <ListPlus size={13} />
                  <span>Import</span>
                </button>
              </div>
            </div>
          )}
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
            <div className="setting-actions">
            {/^\d+\.\d+\.\d+$/.test(version) && (
              <button type="button" className="ghost-btn" onClick={() => setNotesOpen(true)}>
                <Sparkles size={13} />
                <span>What's new</span>
              </button>
            )}
            {update.state === 'ready' ? (
              <button type="button" className="ghost-btn primary" onClick={() => window.marginAPI.installUpdate()}>
                <RotateCw size={13} />
                <span>{iPhone ? 'Download' : phone ? 'Install' : 'Restart to update'}</span>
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
          </div>
        </section>
        {notesOpen && <WhatsNew from={null} to={version} onClose={() => setNotesOpen(false)} />}

        {!phone && (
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
        )}
      </div>
    </div>
  );
}

function formatAgo(at: number): string {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} h ago`;
}

const API = 'https://api.marginplayer.com';

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="share-code">
      <div className="share-code-label">{label}</div>
      <div className="share-code-box">
        <code>{value}</code>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </div>
  );
}

/** Ready-to-paste codes for the public Now Playing card. */
function ShareCodes({ userId }: { userId: string }) {
  return (
    <div className="share-codes">
      <CopyRow
        label="Website (live card)"
        value={`<iframe src="${API}/embed/${userId}" width="400" height="110" frameborder="0" style="border-radius:18px"></iframe>`}
      />
      <CopyRow label="GitHub README" value={`[![Listening on Margin](${API}/card/${userId}.svg)](https://marginplayer.com)`} />
      <CopyRow label="JSON API" value={`${API}/v1/users/${userId}/now-playing`} />
      <a href="https://marginplayer.com/developers" target="_blank" rel="noreferrer" className="setting-link">
        Developer docs
      </a>
    </div>
  );
}
