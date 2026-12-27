/**
 * Reads a public Spotify playlist, album or song from its link, to recreate it
 * with YouTube Music songs (src/spotifyImport.ts). Shared by the desktop app
 * (electron/main.ts) and the phones (src/ios/bridge.ts).
 *
 * It reads Spotify's public embed page (the player that websites show), which
 * lists the titles without any account or key. That page lists at most 100
 * songs; for longer playlists the user pastes the list of songs instead.
 */
import type { HttpFetch } from './http';
import type { SpotifyList, SpotifyTrack } from '../types';

export type SpotifyKind = 'playlist' | 'album' | 'track';

/** Spotify links people paste: open.spotify.com/(intl-fr/)playlist/ID?si=…, spotify:playlist:ID */
export function parseSpotifyLink(input: string): { kind: SpotifyKind; id: string } | null {
  const text = input.trim();
  const web = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(playlist|album|track)\/([A-Za-z0-9]{10,40})/i.exec(text);
  if (web) return { kind: web[1].toLowerCase() as SpotifyKind, id: web[2] };
  const uri = /^spotify:(playlist|album|track):([A-Za-z0-9]{10,40})$/i.exec(text);
  if (uri) return { kind: uri[1].toLowerCase() as SpotifyKind, id: uri[2] };
  return null;
}

const splitArtists = (subtitle: unknown) =>
  String(subtitle ?? '')
    .split(/,\s*/)
    .map((s) => s.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);

export const EMBED_LIMIT = 100;

export function createSpotify(http: HttpFetch) {
  return {
    async read(link: string): Promise<SpotifyList> {
      const ref = parseSpotifyLink(link);
      if (!ref) throw new Error('This isn’t a Spotify playlist, album or song link.');
      const res = await http(`https://open.spotify.com/embed/${ref.kind}/${ref.id}`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
          'Accept-Language': 'en',
        },
      });
      if (res.status === 404) throw new Error('Spotify can’t find it. Is the playlist public?');
      if (!res.ok || !res.text) throw new Error(`Spotify didn’t answer (${res.status}).`);
      const html = await res.text();
      const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
      const entity = m ? JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity : null;
      if (!entity) throw new Error('Spotify changed its page: Margin can’t read it any more.');

      const cover: string = entity.coverArt?.sources?.[0]?.url ?? entity.visualIdentity?.image?.[0]?.url ?? '';
      let tracks: SpotifyTrack[];
      if (ref.kind === 'track') {
        tracks = [
          {
            title: String(entity.title ?? entity.name ?? ''),
            artists: (entity.artists ?? []).map((a: { name: string }) => a.name).filter(Boolean),
            durationMs: Number(entity.duration) || 0,
          },
        ];
      } else {
        tracks = (entity.trackList ?? []).map((t: { title: string; subtitle: string; duration: number }) => ({
          title: String(t.title ?? ''),
          artists: splitArtists(t.subtitle),
          durationMs: Number(t.duration) || 0,
        }));
      }
      tracks = tracks.filter((t) => t.title);
      return {
        kind: ref.kind,
        name: String(entity.name ?? entity.title ?? 'Spotify'),
        owner: ref.kind === 'album' ? String(entity.subtitle ?? '') : undefined,
        cover,
        tracks,
        // the embed page stops at 100 songs
        maybeMore: ref.kind === 'playlist' && tracks.length >= EMBED_LIMIT,
      };
    },
  };
}
