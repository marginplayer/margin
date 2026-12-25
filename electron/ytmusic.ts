import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Track } from '../src/types';

const execFileAsync = promisify(execFile);

const YTMUSIC_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Origin: 'https://music.youtube.com',
  Referer: 'https://music.youtube.com/',
  'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
};

const YTMUSIC_CONTEXT = {
  client: {
    clientName: 'WEB_REMIX',
    clientVersion: '1.20241201.01.00',
    hl: 'fr',
    gl: 'FR',
  },
};

// Simple in-memory stream URL cache (YouTube signed URLs usually last a few hours)
const streamCache = new Map<string, { url: string; contentType: string; expiresAt: number }>();

/** Small TTL + LRU cache: repeated searches / radio lookups return instantly. */
class TtlCache<T> {
  private map = new Map<string, { value: T; expiresAt: number }>();
  constructor(private maxEntries: number, private ttlMs: number) {}
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    // refresh LRU position
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }
  set(key: string, value: T) {
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
}

const searchCache = new TtlCache<Track[]>(80, 15 * 60 * 1000);
const relatedCache = new TtlCache<Track[]>(120, 30 * 60 * 1000);
const inflight = new Map<string, Promise<Track[]>>();

/** Deduplicates concurrent identical requests (e.g. prefetch + real request). */
function dedupe(key: string, run: () => Promise<Track[]>): Promise<Track[]> {
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = run().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function parseDuration(text: string): number {
  if (!text) return 0;
  const parts = text.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function upscaleThumbnail(url: string): string {
  if (!url) return '';
  if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
    return url.replace(/=w\d+-h\d+.*$/, '=w544-h544-l90-rj');
  }
  return url;
}

function extractText(runs?: Array<{ text?: string }>): string {
  if (!Array.isArray(runs)) return '';
  return runs.map((r) => r.text ?? '').join('').trim();
}

function parseMusicItem(renderer: any): Track | null {
  try {
    const videoId =
      renderer?.playlistItemData?.videoId ||
      renderer?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
      renderer?.navigationEndpoint?.watchEndpoint?.videoId;

    if (!videoId) return null;

    const flexColumns = renderer?.flexColumns ?? [];
    const title = extractText(
      flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
    );
    if (!title) return null;

    const metaRuns: Array<{ text?: string; navigationEndpoint?: any }> =
      flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];

    let artist = '';
    let album = '';
    let durationText = '';

    // Filter out separator tokens like " • "
    const parts = metaRuns
      .map((r) => ({ text: (r.text ?? '').trim(), pageType: r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType }))
      .filter((p) => p.text && p.text !== '•' && p.text !== ',');

    const artistParts: string[] = [];
    for (const p of parts) {
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(p.text)) {
        durationText = p.text;
      } else if (p.pageType === 'MUSIC_PAGE_TYPE_ALBUM') {
        album = p.text;
      } else if (
        p.pageType === 'MUSIC_PAGE_TYPE_ARTIST' ||
        p.pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL'
      ) {
        artistParts.push(p.text);
      } else if (!artist && artistParts.length === 0 && !/^(Titre|Song|Vidéo|Video|Single|Album|EP)$/i.test(p.text) && !/\b(vues|views|écoutes|plays|k|m|md)\b/i.test(p.text)) {
        artistParts.push(p.text);
      }
    }

    artist = artistParts.join(', ') || 'Artiste inconnu';

    const thumbs: Array<{ url: string; width?: number }> =
      renderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
    const bestThumb = thumbs[thumbs.length - 1]?.url ?? '';

    return {
      videoId,
      title,
      artist,
      album: album || undefined,
      duration: parseDuration(durationText),
      durationText: durationText || '--:--',
      thumbnail: bestThumb,
      thumbnailHd: upscaleThumbnail(bestThumb),
    };
  } catch {
    return null;
  }
}

export async function searchYouTubeMusic(query: string): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const key = trimmed.toLowerCase();
  const cached = searchCache.get(key);
  if (cached) return cached;
  return dedupe(`s:${key}`, async () => {
    const tracks = await searchUncached(trimmed);
    if (tracks.length > 0) searchCache.set(key, tracks);
    return tracks;
  });
}

async function searchUncached(trimmed: string): Promise<Track[]> {

  // params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ==" filters YouTube Music search strictly to Songs
  const body = {
    context: YTMUSIC_CONTEXT,
    query: trimmed,
    params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ==',
  };

  try {
    const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: YTMUSIC_HEADERS,
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const data: any = await res.json();
      const tracks: Track[] = [];
      const seen = new Set<string>();

      const sections =
        data?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content
          ?.sectionListRenderer?.contents ?? [];

      for (const section of sections) {
        const shelfContents = section?.musicShelfRenderer?.contents ?? [];
        for (const item of shelfContents) {
          const renderer = item?.musicResponsiveListItemRenderer;
          if (!renderer) continue;
          const track = parseMusicItem(renderer);
          if (track && !seen.has(track.videoId)) {
            seen.add(track.videoId);
            tracks.push(track);
          }
        }
      }

      if (tracks.length > 0) return tracks.slice(0, 25);
    }
  } catch (err) {
    console.warn('YTMusic direct search failed, falling back to yt-dlp:', err);
  }

  return searchFallbackYtDlp(trimmed);
}

async function searchFallbackYtDlp(query: string): Promise<Track[]> {
  try {
    const { stdout } = await execFileAsync(
      'yt-dlp',
      [
        `ytsearch12:${query} audio`,
        '--flat-playlist',
        '--dump-json',
        '--no-warnings',
      ],
      { maxBuffer: 10 * 1024 * 1024, timeout: 15000 }
    );

    const tracks: Track[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        const dur = Math.round(item.duration ?? 0);
        const mins = Math.floor(dur / 60);
        const secs = String(dur % 60).padStart(2, '0');
        const thumb =
          item.thumbnails?.[item.thumbnails.length - 1]?.url ||
          `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
        tracks.push({
          videoId: item.id,
          title: item.title || 'Sans titre',
          artist: item.uploader || item.channel || 'Artiste inconnu',
          duration: dur,
          durationText: dur > 0 ? `${mins}:${secs}` : '--:--',
          thumbnail: thumb,
          thumbnailHd: thumb,
        });
      } catch {
        // skip invalid line
      }
    }
    return tracks;
  } catch (err) {
    console.error('yt-dlp search fallback failed:', err);
    return [];
  }
}

export async function getRelatedTracks(videoId: string): Promise<Track[]> {
  const cached = relatedCache.get(videoId);
  if (cached) return cached;
  return dedupe(`r:${videoId}`, async () => {
    const tracks = await relatedUncached(videoId);
    if (tracks.length > 0) relatedCache.set(videoId, tracks);
    return tracks;
  });
}

async function relatedUncached(videoId: string): Promise<Track[]> {
  try {
    const res = await fetch('https://music.youtube.com/youtubei/v1/next?prettyPrint=false', {
      method: 'POST',
      headers: YTMUSIC_HEADERS,
      body: JSON.stringify({
        context: YTMUSIC_CONTEXT,
        videoId,
        playlistId: `RDAMVM${videoId}`,
        enablePersistentPlaylistPanel: true,
      }),
    });

    if (!res.ok) return [];
    const data: any = await res.json();
    const contents =
      data?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
        ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content
        ?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents ?? [];

    const tracks: Track[] = [];
    const seen = new Set<string>([videoId]);

    for (const entry of contents) {
      const item = entry?.playlistPanelVideoRenderer;
      if (!item?.videoId || seen.has(item.videoId)) continue;
      seen.add(item.videoId);

      const title = extractText(item.title?.runs);
      const longByline = item.longBylineText?.runs ?? [];
      const artist =
        longByline
          .filter((r: any) => r.text && r.text.trim() !== '•')
          .map((r: any) => r.text.trim())[0] || 'Artiste inconnu';
      const durationText = extractText(item.lengthText?.runs);
      const thumbs = item.thumbnail?.thumbnails ?? [];
      const bestThumb = thumbs[thumbs.length - 1]?.url ?? '';

      if (title) {
        tracks.push({
          videoId: item.videoId,
          title,
          artist,
          duration: parseDuration(durationText),
          durationText: durationText || '--:--',
          thumbnail: bestThumb,
          thumbnailHd: upscaleThumbnail(bestThumb),
        });
      }
    }

    return tracks.slice(0, 15);
  } catch (err) {
    console.warn('Failed to fetch related tracks:', err);
    return [];
  }
}

export async function resolveAudioStream(
  videoId: string
): Promise<{ url: string; contentType: string }> {
  const cached = streamCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: cached.url, contentType: cached.contentType };
  }

  const targetUrl = `https://music.youtube.com/watch?v=${videoId}`;

  const { stdout } = await execFileAsync(
    'yt-dlp',
    [
      '-f',
      'bestaudio[acodec=opus]/bestaudio[ext=webm]/bestaudio',
      '--get-url',
      '--no-playlist',
      '--no-warnings',
      targetUrl,
    ],
    { maxBuffer: 5 * 1024 * 1024, timeout: 25000 }
  );

  const streamUrl = stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.startsWith('http'));

  if (!streamUrl) {
    throw new Error('Impossible de récupérer le flux audio pour ce titre.');
  }

  const contentType = streamUrl.includes('mime=audio%2Fmp4')
    ? 'audio/mp4'
    : 'audio/webm';

  // Cache for 90 minutes (YouTube URLs typically stay valid ~6h)
  streamCache.set(videoId, {
    url: streamUrl,
    contentType,
    expiresAt: Date.now() + 90 * 60 * 1000,
  });

  return { url: streamUrl, contentType };
}
