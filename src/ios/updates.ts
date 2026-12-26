/**
 * New versions in the phone apps, from the latest GitHub release (the same one
 * the desktop app updates from; the release workflow attaches the APK and IPA).
 *
 * - Android: the APK is downloaded in the background by the app (Updater.kt),
 *   then "Install" opens Android's installer. It installs over the current app
 *   because both are signed with the same key.
 * - iPhone: an app installed with Sideloadly can't replace itself, so "Download"
 *   opens the release page; the new IPA is installed with Sideloadly.
 */
import { compareVersions } from '../changelog';
import type { HttpFetch } from '../core/http';
import type { UpdateStatus } from '../types';

const LATEST = 'https://api.github.com/repos/marginplayer/margin/releases/latest';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

type Native = <T = unknown>(method: string, args?: unknown) => Promise<T>;
type On = <T>(name: string, cb: (payload: T) => void) => () => void;

interface Release {
  tag_name: string;
  html_url: string;
  assets: Array<{ name: string; browser_download_url: string }>;
}

export function createPhoneUpdates(native: Native, http: HttpFetch, on: On, current: string, android: boolean) {
  let status: UpdateStatus = /^\d+\.\d+\.\d+$/.test(current) && current !== '0.0.0' ? { state: 'idle' } : { state: 'dev' };
  let pageUrl = '';
  let found = '';
  const listeners = new Set<(s: UpdateStatus) => void>();
  const set = (s: UpdateStatus) => {
    status = s;
    listeners.forEach((cb) => cb(s));
  };

  on<number>('updateProgress', (percent) => set({ state: 'downloading', percent }));
  on<null>('updateReady', () => set({ state: 'ready', version: found }));
  on<string>('updateError', (message) => set({ state: 'error', message }));

  async function check(): Promise<UpdateStatus> {
    if (status.state === 'dev' || status.state === 'downloading' || status.state === 'ready') return status;
    set({ state: 'checking' });
    try {
      const res = await http(LATEST, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Margin/${current}` },
      });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const release = (await res.json()) as Release;
      const version = release.tag_name.replace(/^v/, '');
      const asset = release.assets.find((a) => a.name.toLowerCase().endsWith(android ? '.apk' : '.ipa'));
      if (!/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, current) <= 0 || !asset) {
        set({ state: 'none' });
        return status;
      }
      found = version;
      pageUrl = release.html_url;
      if (android) {
        set({ state: 'available', version });
        native('update.download', { url: asset.browser_download_url }).catch(() => {});
      } else {
        set({ state: 'ready', version });
      }
    } catch (err) {
      set({ state: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    return status;
  }

  if (status.state !== 'dev') {
    setTimeout(check, 8000);
    setInterval(check, CHECK_EVERY_MS);
  }

  return {
    getUpdateStatus: async () => status,
    checkForUpdates: check,
    installUpdate: () => {
      if (android) native('update.install').catch(() => {});
      else if (pageUrl) native('openURL', { url: pageUrl }).catch(() => {});
    },
    onUpdateStatus: (cb: (s: UpdateStatus) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
