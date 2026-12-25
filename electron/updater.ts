import { app, BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'dev' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

const SIX_HOURS = 6 * 60 * 60 * 1000;

/**
 * Auto-updates from GitHub Releases (see "publish" in package.json).
 * Updates download in the background and install on the next quit,
 * or right away when the user clicks "Restart to update".
 */
export class AppUpdater {
  private status: UpdateStatus = app.isPackaged ? { state: 'idle' } : { state: 'dev' };

  constructor(private getWindow: () => BrowserWindow | null) {
    if (!app.isPackaged) return;

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }));
    autoUpdater.on('update-not-available', () => this.set({ state: 'none' }));
    autoUpdater.on('update-available', (info) => this.set({ state: 'available', version: info.version }));
    autoUpdater.on('download-progress', (p) =>
      this.set({ state: 'downloading', percent: Math.round(p.percent) })
    );
    autoUpdater.on('update-downloaded', (info) => this.set({ state: 'ready', version: info.version }));
    autoUpdater.on('error', (err) =>
      this.set({ state: 'error', message: err?.message?.split('\n')[0] ?? 'Update failed' })
    );
  }

  start() {
    if (!app.isPackaged) return;
    setTimeout(() => this.check(), 8000);
    setInterval(() => this.check(), SIX_HOURS);
  }

  check(): UpdateStatus {
    if (!app.isPackaged) return this.status;
    if (this.status.state === 'downloading' || this.status.state === 'ready') return this.status;
    autoUpdater.checkForUpdates().catch((err) => {
      this.set({ state: 'error', message: String(err?.message ?? err).split('\n')[0] });
    });
    return this.status;
  }

  getStatus(): UpdateStatus {
    return this.status;
  }

  installNow() {
    if (this.status.state === 'ready') autoUpdater.quitAndInstall();
  }

  private set(next: UpdateStatus) {
    this.status = next;
    const win = this.getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('update:status', next);
  }
}
