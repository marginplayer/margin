import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SearchKind, Track } from '../src/types';
import { createYtMusic } from '../src/core/ytmusic';

const execFileAsync = promisify(execFile);

// Search and radio are shared with the iPhone app; the desktop adds yt-dlp as a search fallback.
const ytmusic = createYtMusic(fetch, { searchFallback: searchFallbackYtDlp });

export const searchYouTubeMusic = (query: string) => ytmusic.search(query);
export const getRelatedTracks = (videoId: string) => ytmusic.related(videoId);
export const getArtist = (ref: { id?: string; name: string }) => ytmusic.artist(ref);
export const getAlbum = (browseId: string) => ytmusic.album(browseId);
export const getPlaylistTracks = (browseId: string) => ytmusic.playlist(browseId);
export const searchAll = (query: string) => ytmusic.searchAll(query);
export const searchKind = (kind: SearchKind, query: string, next?: string) => ytmusic.searchKind(kind, query, next);

// Simple in-memory stream URL cache (YouTube signed URLs usually last a few hours)
const streamCache = new Map<string, { url: string; contentType: string; expiresAt: number }>();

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
