/**
 * YouTube Music search and radio, shared by the desktop app and the iPhone app.
 * Requests go through the `http` function each app passes in.
 */
import type {
  AlbumPage,
  AlbumRef,
  ArtistPage,
  ArtistRef,
  SearchItem,
  SearchKind,
  SearchOverview,
  SearchResults,
  Track,
} from '../types';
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

function pageTypeOf(endpoint: any): string | undefined {
  return endpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
}

function lastThumb(thumbnailRenderer: any): string {
  const thumbs: Array<{ url: string }> = thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
  return thumbs[thumbs.length - 1]?.url ?? '';
}

/** every object under `key`, anywhere in a YouTube Music answer */
function findAll(node: any, key: string, out: any[] = []): any[] {
  if (Array.isArray(node)) node.forEach((n) => findAll(n, key, out));
  else if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      if (k === key) out.push(node[k]);
      else findAll(node[k], key, out);
    }
  }
  return out;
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
      .map((r) => ({
        text: (r.text ?? '').trim(),
        pageType: pageTypeOf(r.navigationEndpoint),
        id: r.navigationEndpoint?.browseEndpoint?.browseId as string | undefined,
      }))
      .filter((p) => p.text && p.text !== '•' && p.text !== ',' && p.text !== '&' && p.text !== 'et' && p.text !== 'and');
    let artistId: string | undefined;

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
        if (!artistId && p.pageType === 'MUSIC_PAGE_TYPE_ARTIST') artistId = p.id;
      } else if (!artist && artistParts.length === 0 && !/^(Titre|Song|Vidéo|Video|Single|Album|EP)$/i.test(p.text) && !/\b(vues|views|écoutes|plays|k|m|md)\b/i.test(p.text)) {
        artistParts.push(p.text);
      }
    }

    artist = artistParts.join(', ') || 'Artiste inconnu';
    // lists of an album or playlist page give the length in a column of its own
    if (!durationText) {
      durationText = extractText(renderer?.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs);
    }

    const thumbs: Array<{ url: string; width?: number }> =
      renderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
    const bestThumb = thumbs[thumbs.length - 1]?.url ?? '';

    return {
      videoId,
      title,
      artist,
      ...(artistId ? { artistId } : {}),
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
  artist(ref: { id?: string; name: string }): Promise<ArtistPage>;
  album(browseId: string): Promise<AlbumPage>;
  playlist(browseId: string): Promise<Track[]>;
  searchAll(query: string): Promise<SearchOverview>;
  searchKind(kind: SearchKind, query: string, next?: string): Promise<SearchResults>;
}

/** YouTube Music's search filters (the chips above its results) */
const SEARCH_PARAMS: Record<string, string> = {
  songs: 'EgWKAQIIAWoSEAUQCRADEAQQDhAKEBAQFRAR',
  videos: 'EgWKAQIQAWoSEAUQCRADEAQQDhAKEBAQFRAR',
  artists: 'EgWKAQIgAWoSEAUQCRADEAQQDhAKEBAQFRAR',
  albums: 'EgWKAQIYAWoSEAUQCRADEAQQDhAKEBAQFRAR',
  featuredPlaylists: 'EgeKAQQoADgBahIQBRAJEAMQBBAOEAoQEBAVEBE=',
  communityPlaylists: 'EgeKAQQoAEABahIQBRAJEAMQBBAOEAoQEBAVEBE=',
  podcasts: 'EgWKAQJQAWoSEAUQCRADEAQQDhAKEBAQFRAR',
  episodes: 'EgWKAQJIAWoSEAUQCRADEAQQDhAKEBAQFRAR',
};

const ITEM_KINDS: Record<string, SearchItem['kind']> = {
  MUSIC_PAGE_TYPE_ARTIST: 'artist',
  MUSIC_PAGE_TYPE_ALBUM: 'album',
  MUSIC_PAGE_TYPE_PLAYLIST: 'playlist',
  MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE: 'podcast',
};

/** An artist, album, playlist or podcast row of a search */
function parseSearchItem(r: any): SearchItem | null {
  const ep = r?.navigationEndpoint;
  const kind = ITEM_KINDS[pageTypeOf(ep) ?? ''];
  const id = ep?.browseEndpoint?.browseId;
  if (!kind || !id) return null;
  const cols = r.flexColumns ?? [];
  const title = extractText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs);
  if (!title) return null;
  const subtitle = extractText(cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs)
    // the tab already says what it is
    .replace(/^(Artist|Album|Single|EP|Playlist|Podcast|Profile)\s*•\s*/i, '');
  return { kind, id, title, subtitle, thumbnail: upscaleThumbnail(lastThumb(r.thumbnail)) };
}

/** A podcast episode (a search row, or a row of a podcast's page) */
function parseEpisode(r: any, show?: { name: string; cover: string }): Track | null {
  const s = JSON.stringify(r);
  const m = s.match(/"watchEndpoint":\{"videoId":"([\w-]{11})"/);
  if (!m) return null;
  const title = extractText(r.title?.runs ?? r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs);
  if (!title) return null;
  const runs: Array<{ text?: string; navigationEndpoint?: any }> =
    r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
  const showRun = runs.find((x) => pageTypeOf(x.navigationEndpoint) === 'MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE');
  const thumbs: Array<{ url: string }> =
    r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? r.thumbnail?.thumbnails ?? [];
  const thumb = thumbs[thumbs.length - 1]?.url || show?.cover || '';
  return {
    videoId: m[1],
    title,
    artist: showRun?.text?.trim() || show?.name || 'Podcast',
    episode: true,
    duration: 0,
    durationText: '--:--',
    thumbnail: thumb,
    thumbnailHd: thumb,
  };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');

/** Artist and album pages read in English (the interface's language) */
const BROWSE_CONTEXT = { client: { ...YTMUSIC_CONTEXT.client, hl: 'en' } };

/** Songs of an album or playlist page; album pages leave out the cover and the album */
function listTracks(data: any, fill: Partial<Track> = {}): Track[] {
  const out: Track[] = [];
  const seen = new Set<string>();
  for (const r of findAll(data, 'musicResponsiveListItemRenderer')) {
    const t = parseMusicItem(r);
    if (!t || seen.has(t.videoId)) continue;
    seen.add(t.videoId);
    if (!t.thumbnail && fill.thumbnail) {
      t.thumbnail = fill.thumbnail;
      t.thumbnailHd = fill.thumbnailHd ?? fill.thumbnail;
    }
    if (!t.album && fill.album) t.album = fill.album;
    if ((t.artist === 'Artiste inconnu' || !t.artist) && fill.artist) {
      t.artist = fill.artist;
      if (fill.artistId) t.artistId = fill.artistId;
    }
    out.push(t);
  }
  return out;
}

function twoRowItem(item: any): { title: string; subtitle: string; id: string; pageType?: string; thumbnail: string } | null {
  const r = item?.musicTwoRowItemRenderer;
  if (!r) return null;
  const ep = r.navigationEndpoint;
  return {
    title: extractText(r.title?.runs),
    subtitle: extractText(r.subtitle?.runs),
    id: ep?.browseEndpoint?.browseId ?? '',
    pageType: pageTypeOf(ep),
    thumbnail: upscaleThumbnail(lastThumb(r.thumbnailRenderer)),
  };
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

        const artistId = longByline.find((r: any) => pageTypeOf(r.navigationEndpoint) === 'MUSIC_PAGE_TYPE_ARTIST')
          ?.navigationEndpoint?.browseEndpoint?.browseId;
        if (title) {
          tracks.push({
            videoId: item.videoId,
            title,
            artist,
            ...(artistId ? { artistId } : {}),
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

  const kindCache = new TtlCache<SearchResults>(120, 15 * 60 * 1000);

  /** One page of one search filter: its rows and the token of the next page */
  async function searchPage(params: string, query: string, next?: string): Promise<{ rows: any[]; next?: string }> {
    const body = next ? { context: BROWSE_CONTEXT, continuation: next } : { context: BROWSE_CONTEXT, query, params };
    const res = await http('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: YTMUSIC_HEADERS,
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`YouTube Music search failed (${res.status})`);
    const data: any = await res.json();
    const shelf = next
      ? data?.continuationContents?.musicShelfContinuation
      : findAll(data?.contents, 'musicShelfRenderer')[0];
    const rows = (shelf?.contents ?? []).map((c: any) => c?.musicResponsiveListItemRenderer).filter(Boolean);
    return { rows, next: shelf?.continuations?.[0]?.nextContinuationData?.continuation };
  }

  async function searchKindUncached(kind: SearchKind, query: string, next?: string): Promise<SearchResults> {
    if (kind === 'playlists') {
      // YouTube Music's own playlists first, then the ones people made
      if (next) {
        const page = await searchPage(SEARCH_PARAMS.communityPlaylists, query, next);
        return { tracks: [], items: page.rows.map(parseSearchItem).filter(Boolean) as SearchItem[], next: page.next };
      }
      const [featured, community] = await Promise.all([
        searchPage(SEARCH_PARAMS.featuredPlaylists, query).catch(() => ({ rows: [], next: undefined })),
        searchPage(SEARCH_PARAMS.communityPlaylists, query),
      ]);
      const items = [...featured.rows, ...community.rows].map(parseSearchItem).filter(Boolean) as SearchItem[];
      const seen = new Set<string>();
      return { tracks: [], items: items.filter((i) => !seen.has(i.id) && seen.add(i.id)), next: community.next };
    }
    const page = await searchPage(SEARCH_PARAMS[kind], query, next);
    if (kind === 'songs' || kind === 'videos' || kind === 'episodes') {
      const parse = kind === 'episodes' ? (r: any) => parseEpisode(r) : parseMusicItem;
      const seen = new Set<string>();
      const tracks = page.rows
        .map(parse)
        .filter((t: Track | null): t is Track => Boolean(t) && !seen.has(t!.videoId) && Boolean(seen.add(t!.videoId)));
      return { tracks, items: [], next: page.next };
    }
    return { tracks: [], items: page.rows.map(parseSearchItem).filter(Boolean) as SearchItem[], next: page.next };
  }

  async function searchKind(kind: SearchKind, query: string, next?: string): Promise<SearchResults> {
    const q = query.trim();
    if (!q) return { tracks: [], items: [] };
    const key = `${kind}|${q.toLowerCase()}|${next ?? ''}`;
    const cached = kindCache.get(key);
    if (cached) return cached;
    const result = await searchKindUncached(kind, q, next);
    if (result.tracks.length || result.items.length) kindCache.set(key, result);
    return result;
  }

  async function browse(browseId: string): Promise<any> {
    const res = await http('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      headers: YTMUSIC_HEADERS,
      body: JSON.stringify({ context: BROWSE_CONTEXT, browseId }),
    });
    if (!res.ok) throw new Error(`YouTube Music didn’t answer (${res.status}).`);
    return res.json();
  }

  /** The artist's channel from their name (songs saved before Margin kept artist ids) */
  async function findArtistId(name: string): Promise<string | null> {
    const res = await http('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: YTMUSIC_HEADERS,
      // params: artists only
      body: JSON.stringify({ context: BROWSE_CONTEXT, query: name, params: 'EgWKAQIgAWoKEAMQBBAJEAoQBQ==' }),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const items = findAll(data, 'musicResponsiveListItemRenderer');
    const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    const ids = items
      .map((r) => ({
        id: r?.navigationEndpoint?.browseEndpoint?.browseId as string | undefined,
        name: extractText(r?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs),
      }))
      .filter((x) => x.id?.startsWith('UC'));
    return (ids.find((x) => norm(x.name) === norm(name)) ?? ids[0])?.id ?? null;
  }

  const artistCache = new TtlCache<ArtistPage>(30, 30 * 60 * 1000);
  const albumCache = new TtlCache<AlbumPage>(60, 60 * 60 * 1000);

  async function artistUncached(ref: { id?: string; name: string }): Promise<ArtistPage> {
    // "The Weeknd, Playboi Carti": the first one
    const first = ref.name.split(/,\s*| & | feat\.? /i)[0].trim();
    const id = ref.id?.startsWith('UC') ? ref.id : await findArtistId(first);
    if (!id) throw new Error(`No artist page for “${first}” on YouTube Music.`);
    const data = await browse(id);
    const header = data?.header?.musicImmersiveHeaderRenderer ?? data?.header?.musicVisualHeaderRenderer ?? {};
    const sections: any[] =
      data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer
        ?.contents ?? [];

    const page: ArtistPage = {
      id,
      name: extractText(header.title?.runs) || first,
      listeners: extractText(header.monthlyListenerCount?.runs) || extractText(header.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText?.runs) || undefined,
      description: extractText(header.description?.runs) || undefined,
      banner: lastThumb(header.thumbnail) || lastThumb(header.foregroundThumbnail),
      topSongs: [],
      albums: [],
      singles: [],
      related: [],
    };
    for (const s of sections) {
      const shelf = s.musicShelfRenderer;
      if (shelf && page.topSongs.length === 0) {
        page.topSongs = listTracks(shelf.contents, { artist: page.name, artistId: id });
        const all = shelf.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ?? shelf.bottomEndpoint?.browseEndpoint?.browseId;
        if (all) page.topSongsId = all;
        continue;
      }
      const carousel = s.musicCarouselShelfRenderer;
      if (!carousel) continue;
      const items = (carousel.contents ?? []).map(twoRowItem).filter(Boolean) as NonNullable<ReturnType<typeof twoRowItem>>[];
      if (items.length === 0) continue;
      if (items.every((i) => i.pageType === 'MUSIC_PAGE_TYPE_ALBUM')) {
        const refs: AlbumRef[] = items.map((i) => ({ browseId: i.id, title: i.title, subtitle: i.subtitle, thumbnail: i.thumbnail }));
        const singles = items.filter((i) => /\b(single|ep)\b/i.test(i.subtitle)).length > items.length / 2;
        if (singles) page.singles.push(...refs);
        else page.albums.push(...refs);
      } else if (items.every((i) => i.pageType === 'MUSIC_PAGE_TYPE_ARTIST')) {
        page.related = items.map<ArtistRef>((i) => ({ id: i.id, name: i.title, thumbnail: i.thumbnail, subtitle: i.subtitle }));
      }
    }
    // the artist page lists 5 songs without their length: the full list has both
    if (page.topSongsId) {
      try {
        const full = listTracks(await browse(page.topSongsId));
        if (full.length >= page.topSongs.length) page.topSongs = full.slice(0, 10);
      } catch {
        // keep the 5 of the artist page
      }
    }
    return page;
  }

  return {
    async artist(ref) {
      const key = ref.id || `name:${ref.name.toLowerCase()}`;
      const cached = artistCache.get(key);
      if (cached) return cached;
      const page = await artistUncached(ref);
      artistCache.set(key, page);
      artistCache.set(page.id, page);
      return page;
    },
    async album(browseId) {
      const cached = albumCache.get(browseId);
      if (cached) return cached;
      const data = await browse(browseId);
      const header = findAll(data, 'musicResponsiveHeaderRenderer')[0] ?? {};
      if (browseId.startsWith('MPSPP')) {
        // a podcast: its episodes, newest first
        const name = extractText(header.title?.runs);
        const author = extractText(header.straplineTextOne?.runs);
        const cover = lastThumb(header.thumbnail);
        const tracks = findAll(data, 'musicMultiRowListItemRenderer')
          .map((r) => parseEpisode(r, { name, cover }))
          .filter(Boolean) as Track[];
        const page: AlbumPage = {
          browseId,
          title: name,
          subtitle: 'Podcast',
          artist: author || name,
          thumbnail: upscaleThumbnail(cover),
          tracks,
        };
        albumCache.set(browseId, page);
        return page;
      }
      const strap = header.straplineTextOne?.runs ?? [];
      // a playlist has no artist line
      const artist = extractText(strap) || (browseId.startsWith('MPREb') ? 'Unknown artist' : '');
      const artistId = strap.find((r: any) => pageTypeOf(r.navigationEndpoint) === 'MUSIC_PAGE_TYPE_ARTIST')
        ?.navigationEndpoint?.browseEndpoint?.browseId;
      const cover = lastThumb(header.thumbnail);
      const title = extractText(header.title?.runs);
      const page: AlbumPage = {
        browseId,
        title,
        subtitle: extractText(header.subtitle?.runs),
        artist,
        artistId,
        thumbnail: upscaleThumbnail(cover),
        tracks: listTracks(data, { thumbnail: cover, thumbnailHd: upscaleThumbnail(cover), album: title, artist, artistId }),
      };
      albumCache.set(browseId, page);
      return page;
    },
    async playlist(browseId) {
      return listTracks(await browse(browseId));
    },
    searchKind,
    async searchAll(query) {
      const q = query.trim();
      const empty: SearchResults = { tracks: [], items: [] };
      const kinds: SearchKind[] = ['songs', 'artists', 'albums', 'playlists', 'videos', 'podcasts', 'episodes'];
      const pages = await Promise.all(kinds.map((k) => searchKind(k, q).catch(() => empty)));
      const by = Object.fromEntries(kinds.map((k, i) => [k, pages[i]])) as Record<SearchKind, SearchResults>;
      // an artist whose name is the search comes first, otherwise the first song
      const artist = by.artists.items[0];
      const top =
        artist && norm(artist.title) === norm(q)
          ? { item: artist }
          : by.songs.tracks[0]
            ? { track: by.songs.tracks[0] }
            : artist
              ? { item: artist }
              : undefined;
      return { query: q, top, ...by };
    },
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
