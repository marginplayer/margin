import { app, dialog, type BrowserWindow } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { LocalLibrary, Track } from '../src/types';

/**
 * The user's own audio files (MP3, FLAC, M4A…), played offline.
 *
 * - The user picks folders; they are scanned for audio files and their tags
 *   (title, artist, album, duration, embedded cover) are read.
 * - Each file becomes a Track whose videoId is `local:<hash of its path>`.
 * - A small server on 127.0.0.1 streams the files (with Range, so seeking
 *   works) and the covers to the interface, which plays them itself
 *   (src/localPlayback.ts). The URL holds a random secret, so other programs
 *   or web pages can't read the files, and only scanned files are served.
 */

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.wma', '.alac', '.aiff', '.aif']);
const MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};
const FOLDER_COVERS = ['cover.jpg', 'folder.jpg', 'front.jpg', 'album.jpg', 'cover.png', 'folder.png'];
const MAX_FILES = 20000;

interface Stored {
  folders: string[];
  /** by track id */
  files: Record<string, { path: string; mtime: number; track: Track }>;
}

const idFor = (file: string) => 'local:' + crypto.createHash('sha1').update(file.toLowerCase()).digest('hex').slice(0, 16);

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class LocalFiles {
  private data: Stored = { folders: [], files: {} };
  private server: http.Server | null = null;
  private base = '';
  private readonly secret = crypto.randomBytes(18).toString('base64url');
  private scanning: Promise<LocalLibrary> | null = null;

  constructor(private onChange: (lib: LocalLibrary) => void) {
    try {
      this.data = JSON.parse(fs.readFileSync(this.storeFile, 'utf-8')) as Stored;
    } catch {
      // first run
    }
  }

  private get storeFile() {
    return path.join(app.getPath('userData'), 'local-library.json');
  }
  private get coverDir() {
    return path.join(app.getPath('userData'), 'local-covers');
  }

  private save() {
    try {
      fs.writeFileSync(this.storeFile, JSON.stringify(this.data));
    } catch (err) {
      console.error('[local] could not save the library', err);
    }
  }

  /** Starts the file server; returns its base URL. */
  async start(): Promise<void> {
    if (this.server) return;
    this.server = http.createServer((req, res) => this.serve(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    const port = (this.server.address() as { port: number }).port;
    this.base = `http://127.0.0.1:${port}/${this.secret}`;
  }

  /** The library with up-to-date URLs (they change at each launch). */
  library(): LocalLibrary {
    const tracks = Object.values(this.data.files)
      .map((f) => this.withUrls(f.track))
      .sort(
        (a, b) =>
          a.artist.localeCompare(b.artist) || (a.album ?? '').localeCompare(b.album ?? '') || a.title.localeCompare(b.title)
      );
    return { folders: this.data.folders, tracks, mediaBase: this.base };
  }

  private withUrls(t: Track): Track {
    const id = t.videoId.slice('local:'.length);
    const cover = t.thumbnail ? `${this.base}/cover/${id}` : '';
    return { ...t, thumbnail: cover, thumbnailHd: cover };
  }

  async addFolder(win: BrowserWindow | null): Promise<LocalLibrary> {
    const options: Electron.OpenDialogOptions = {
      title: 'Add a music folder',
      properties: ['openDirectory', 'multiSelections'],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return this.library();
    for (const folder of result.filePaths) {
      if (!this.data.folders.some((f) => f.toLowerCase() === folder.toLowerCase())) this.data.folders.push(folder);
    }
    this.save();
    return this.rescan();
  }

  removeFolder(folder: string): Promise<LocalLibrary> {
    this.data.folders = this.data.folders.filter((f) => f !== folder);
    this.save();
    return this.rescan();
  }

  /** Re-reads the folders: new files are added, removed ones dropped, changed ones re-read. */
  rescan(): Promise<LocalLibrary> {
    if (!this.scanning) {
      this.scanning = this.doScan().finally(() => {
        this.scanning = null;
      });
    }
    return this.scanning;
  }

  private async doScan(): Promise<LocalLibrary> {
    const found: string[] = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 12 || found.length >= MAX_FILES) return;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full, depth + 1);
        else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) found.push(full);
        if (found.length >= MAX_FILES) return;
      }
    };
    for (const folder of this.data.folders) await walk(folder, 0);

    const { parseFile } = await import('music-metadata');
    fs.mkdirSync(this.coverDir, { recursive: true });
    const next: Stored['files'] = {};
    let changed = 0;
    for (const file of found) {
      const id = idFor(file);
      let mtime = 0;
      try {
        mtime = (await fs.promises.stat(file)).mtimeMs;
      } catch {
        continue;
      }
      const known = this.data.files[id];
      if (known && known.mtime === mtime && known.path === file) {
        next[id] = known;
        continue;
      }
      next[id] = { path: file, mtime, track: await this.readTrack(file, id, parseFile) };
      if (++changed % 50 === 0) this.onChange({ ...this.library(), scanning: true });
    }
    this.data.files = next;
    this.save();
    const lib = this.library();
    this.onChange(lib);
    return lib;
  }

  private async readTrack(
    file: string,
    id: string,
    parseFile: (typeof import('music-metadata'))['parseFile']
  ): Promise<Track> {
    const name = path.basename(file, path.extname(file));
    // "Artist - Title" file names, when the file has no tags
    const [nameArtist, nameTitle] = name.includes(' - ') ? name.split(/ - (.+)/) : ['', name];
    let title = nameTitle || name;
    let artist = nameArtist || 'Unknown artist';
    let album: string | undefined;
    let duration = 0;
    let hasCover = false;
    const hash = id.slice('local:'.length);
    try {
      const meta = await parseFile(file, { duration: true, skipCovers: false });
      title = meta.common.title?.trim() || title;
      artist = (meta.common.artists?.join(', ') || meta.common.artist || artist).trim();
      album = meta.common.album?.trim() || undefined;
      duration = meta.format.duration ?? 0;
      const pic = meta.common.picture?.[0];
      if (pic) {
        const ext = pic.format.includes('png') ? '.png' : '.jpg';
        fs.writeFileSync(path.join(this.coverDir, hash + ext), pic.data);
        hasCover = true;
      }
    } catch (err) {
      console.warn('[local] could not read tags of', file, (err as Error).message);
    }
    if (!hasCover) {
      for (const c of FOLDER_COVERS) {
        const p = path.join(path.dirname(file), c);
        if (fs.existsSync(p)) {
          fs.copyFileSync(p, path.join(this.coverDir, hash + path.extname(c)));
          hasCover = true;
          break;
        }
      }
    }
    return {
      videoId: id,
      title,
      artist,
      album,
      duration: Math.round(duration),
      durationText: formatDuration(duration),
      // replaced by the server URL in withUrls(); empty when there is no cover
      thumbnail: hasCover ? 'cover' : '',
      thumbnailHd: hasCover ? 'cover' : '',
    };
  }

  private serve(req: http.IncomingMessage, res: http.ServerResponse) {
    const cors = { 'Access-Control-Allow-Origin': '*' };
    const parts = (req.url ?? '').split('?')[0].split('/').filter(Boolean);
    // /<secret>/track/<id>  or  /<secret>/cover/<id>
    if (parts.length !== 3 || parts[0] !== this.secret || !/^[0-9a-f]{16}$/.test(parts[2])) {
      res.writeHead(404, cors).end();
      return;
    }
    const [, kind, hash] = parts;
    let file: string | undefined;
    if (kind === 'track') {
      file = this.data.files['local:' + hash]?.path;
    } else if (kind === 'cover') {
      file = ['.jpg', '.png'].map((e) => path.join(this.coverDir, hash + e)).find((p) => fs.existsSync(p));
    }
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404, cors).end();
      return;
    }
    const size = fs.statSync(file).size;
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : size - 1;
      start = Math.max(0, start);
      end = Math.min(end, size - 1);
      if (start > end) {
        res.writeHead(416, { ...cors, 'Content-Range': `bytes */${size}` }).end();
        return;
      }
      res.writeHead(206, {
        ...cors,
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
      });
      if (req.method === 'HEAD') return void res.end();
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...cors, 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
    if (req.method === 'HEAD') return void res.end();
    fs.createReadStream(file).pipe(res);
  }
}
