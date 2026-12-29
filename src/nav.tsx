import { createContext, Fragment, useContext, type MouseEvent } from 'react';
import type { Track } from './types';

/**
 * Opening artist and album pages from anywhere (track rows, the player bar,
 * Now Playing…) without passing callbacks through every component.
 */
export interface Nav {
  openArtist: (ref: { id?: string; name: string }) => void;
  openAlbum: (browseId: string) => void;
}

const NavContext = createContext<Nav | null>(null);
export const NavProvider = NavContext.Provider;
export const useNav = () => useContext(NavContext);

/** Names in "The Weeknd, Playboi Carti" / "A & B" / "A feat. B" */
export function splitArtists(text: string): string[] {
  return text
    .split(/\s*,\s*|\s+&\s+|\s+(?:feat\.?|ft\.?|x)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * A track's artists, each one a link to their page. The first artist uses the
 * track's artistId when it has one; the others are found by name.
 */
export function ArtistLinks({
  track,
  className,
}: {
  track: Pick<Track, 'artist' | 'artistId' | 'videoId' | 'episode'>;
  className?: string;
}) {
  const nav = useNav();
  const names = splitArtists(track.artist);
  // your own files and unknown artists have no page
  if (!nav || track.episode || !window.marginAPI?.getArtist || track.videoId.startsWith('local:') || names.length === 0 || /^(unknown artist|artiste inconnu)$/i.test(track.artist)) {
    return <span className={className}>{track.artist}</span>;
  }
  const open = (e: MouseEvent, name: string, i: number) => {
    e.stopPropagation();
    nav.openArtist({ id: i === 0 ? track.artistId : undefined, name });
  };
  return (
    <span className={className}>
      {names.map((name, i) => (
        <Fragment key={`${name}-${i}`}>
          {i > 0 && ', '}
          <button type="button" className="artist-link" onClick={(e) => open(e, name, i)}>
            {name}
          </button>
        </Fragment>
      ))}
    </span>
  );
}
