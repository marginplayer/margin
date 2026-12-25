import { Music2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Track } from '../types';

/**
 * Cover art that never shows a broken image: tries the HD cover, then the
 * normal one, then YouTube's stable video thumbnail, then a music icon.
 * (Saved thumbnail URLs can expire, and some HD variants don't exist.)
 */
export function artworkSources(track?: Pick<Track, 'videoId' | 'thumbnail' | 'thumbnailHd'> | null, hd = true) {
  if (!track) return [];
  const list = hd ? [track.thumbnailHd, track.thumbnail] : [track.thumbnail, track.thumbnailHd];
  if (track.videoId) list.push(`https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`);
  return [...new Set(list.filter((u): u is string => !!u && /^(https?:\/\/|data:image\/)/.test(u)))];
}

interface ArtworkProps {
  track?: Pick<Track, 'videoId' | 'thumbnail' | 'thumbnailHd'> | null;
  /** Prefer the small thumbnail (lists, player bar) */
  small?: boolean;
  className?: string;
  iconSize?: number;
  lazy?: boolean;
}

export function Artwork({ track, small, className, iconSize = 24, lazy = true }: ArtworkProps) {
  const sources = useMemo(() => artworkSources(track, !small), [track?.videoId, track?.thumbnail, track?.thumbnailHd, small]);
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [sources]);

  const src = sources[index];
  if (!src) {
    return (
      <span className={`artwork-fallback ${className ?? ''}`}>
        <Music2 size={iconSize} />
      </span>
    );
  }
  return (
    <img
      key={src}
      src={src}
      alt=""
      className={className}
      loading={lazy ? 'lazy' : undefined}
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setIndex((i) => i + 1)}
    />
  );
}
