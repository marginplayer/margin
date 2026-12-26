/**
 * YouTube Music search and radio, shared by the desktop app and the iPhone app.
 * Requests go through the `http` function each app passes in.
 */
import type { Track } from '../types';
import type { HttpFetch } from './http';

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

/** Small TTL + LRU cache: repeated searches / radio lookups return instantly. */
export class TtlCache<T> {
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

export interface YtMusic {
  search(query: string): Promise<Track[]>;
  related(videoId: string): Promise<Track[]>;
}

/**
 * `searchFallback` runs when YouTube Music's own search fails or finds nothing
 * (the desktop app uses yt-dlp there).
 */
export function createYtMusic(
  http: HttpFetch,
  opts: { searchFallback?: (query: string) => Promise<Track[]> } = {}
): YtMusic {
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

  async function searchUncached(trimmed: string): Promise<Track[]> {
    // params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ==" filters YouTube Music search strictly to Songs
    const body = {
      context: YTMUSIC_CONTEXT,
      query: trimmed,
      params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ==',
    };

    try {
      const res = await http('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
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
      console.warn('YTMusic direct search failed, trying the fallback:', err);
    }

    return opts.searchFallback ? opts.searchFallback(trimmed) : [];
  }

  async function relatedUncached(videoId: string): Promise<Track[]> {
    try {
      const res = await http('https://music.youtube.com/youtubei/v1/next?prettyPrint=false', {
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

  return {
    async search(query) {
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
    },
    async related(videoId) {
      const cached = relatedCache.get(videoId);
      if (cached) return cached;
      return dedupe(`r:${videoId}`, async () => {
        const tracks = await relatedUncached(videoId);
        if (tracks.length > 0) relatedCache.set(videoId, tracks);
        return tracks;
      });
    },
  };
}
