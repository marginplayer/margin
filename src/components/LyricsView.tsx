import { AlignLeft, Heart, LocateFixed, Loader2, Music2, Minus, Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LyricLine, LyricsResult, Track } from '../types';
import { PlaylistPicker } from './PlaylistPicker';
import type { Playlist } from './Sidebar';
import { Artwork } from './Artwork';
import { ArtistLinks } from '../nav';

interface LyricsViewProps {
  track: Track;
  lyrics: LyricsResult | null;
  isLoading: boolean;
  currentTime: number;
  isPlaying: boolean;
  isLiked: boolean;
  lyricsSize: 'compact' | 'normal' | 'large';
  playlists: Playlist[];
  onToggleLike: () => void;
  onAddToPlaylist: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (name: string, track: Track) => void;
  onSeek: (time: number) => void;
  offset: number;
  onOffsetChange: (next: number) => void;
}

interface ComputedWord {
  text: string;
  start: number;
  end: number;
}

/**
 * Uses true enhanced word timestamps if provided, otherwise computes smooth
 * character-weighted word timings across the line duration.
 */
function getLineWords(line: LyricLine, nextLineTime: number | undefined): ComputedWord[] {
  if (line.words && line.words.length > 0) {
    return line.words.map((w, idx) => {
      const next = line.words![idx + 1];
      return {
        text: w.text,
        start: w.time,
        end: next ? next.time : w.time + 0.45,
      };
    });
  }

  const parts = line.text.split(/(\s+)/).filter((p) => p.length > 0);
  if (parts.length === 0) return [];

  const rawDuration = nextLineTime && nextLineTime > line.time ? nextLineTime - line.time : 3.2;
  // Cap long instrumental gaps so words finish naturally while sung
  const activeSpan = Math.min(Math.max(rawDuration * 0.86, 0.9), 4.6);

  const totalWeight = parts.reduce((sum, p) => sum + (/\s+/.test(p) ? 0.35 : p.length), 0) || 1;
  let cursor = line.time;

  return parts.map((part) => {
    const weight = /\s+/.test(part) ? 0.35 : part.length;
    const dur = (weight / totalWeight) * activeSpan;
    const start = cursor;
    const end = cursor + Math.max(dur, 0.08);
    cursor += dur;
    return { text: part, start, end };
  });
}

interface LyricRowProps {
  index: number;
  text: string;
  synced: boolean;
  isActive: boolean;
  isPast: boolean;
  isFar: boolean;
  words: ComputedWord[] | undefined;
  /** Only meaningful for the active line; 0 for the others so they never re-render. */
  time: number;
  registerRef: (index: number, el: HTMLButtonElement | null) => void;
  onLineClick: (index: number) => void;
}

/** One lyric line. Memoized: only the active line re-renders on every animation frame. */
const LyricRow = memo(function LyricRow({
  index,
  text,
  synced,
  isActive,
  isPast,
  isFar,
  words,
  time,
  registerRef,
  onLineClick,
}: LyricRowProps) {
  return (
    <button
      ref={(el) => registerRef(index, el)}
      type="button"
      className={[
        'lyric-line',
        synced ? 'is-synced' : 'is-plain',
        isActive ? 'active' : '',
        isPast ? 'past' : '',
        isFar ? 'far' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => onLineClick(index)}
    >
      {isActive && words && words.length > 0 ? (
        <span className="lyric-words">
          {words.map((w, wi) => {
            if (/^\s+$/.test(w.text)) {
              return <span key={wi}>{w.text}</span>;
            }
            const span = Math.max(0.05, w.end - w.start);
            const pct = Math.max(0, Math.min(100, ((time - w.start) / span) * 100));
            return (
              <span
                key={wi}
                className="lyric-word-sweep"
                style={{
                  backgroundImage: `linear-gradient(90deg, var(--lyric-active) ${pct}%, var(--lyric-inactive) ${Math.min(100, pct + 18)}%)`,
                }}
              >
                {w.text}
              </span>
            );
          })}
        </span>
      ) : (
        text
      )}
    </button>
  );
});

export function LyricsView({
  track,
  lyrics,
  isLoading,
  currentTime,
  isPlaying,
  isLiked,
  lyricsSize,
  playlists,
  onToggleLike,
  onAddToPlaylist,
  onCreateAndAdd,
  onSeek,
  offset,
  onOffsetChange,
}: LyricsViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [userScrolled, setUserScrolled] = useState(false);
  const scrollTimeoutRef = useRef<number | null>(null);

  // Smooth 60fps interpolated clock between IPC player state updates
  const syncAnchorRef = useRef({ baseTime: currentTime, perfNow: performance.now() });
  const [smoothTime, setSmoothTime] = useState(currentTime);

  useEffect(() => {
    syncAnchorRef.current = { baseTime: currentTime, perfNow: performance.now() };
    setSmoothTime(currentTime);
  }, [currentTime, track.videoId]);

  useEffect(() => {
    if (!isPlaying || !lyrics?.synced) return;
    let rafId = 0;
    const tick = () => {
      // Cap interpolation so lyrics never run ahead if audio stalls/buffers
      const elapsed = Math.min((performance.now() - syncAnchorRef.current.perfNow) / 1000, 0.45);
      setSmoothTime(syncAnchorRef.current.baseTime + elapsed);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, lyrics?.synced]);

  const effectiveTime = (isPlaying ? smoothTime : currentTime) + offset;

  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || !lyrics.lines.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (effectiveTime >= lyrics.lines[i].time) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics, effectiveTime]);

  const computedWords = useMemo(() => {
    if (!lyrics?.synced) return [];
    return lyrics.lines.map((line, i) => getLineWords(line, lyrics.lines[i + 1]?.time));
  }, [lyrics]);

  useEffect(() => {
    setUserScrolled(false);
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [track.videoId]);

  // Scroll the lyrics ourselves (requestAnimationFrame) rather than with
  // scrollTo({ behavior: 'smooth' }), which the Android WebView can drop.
  const scrollAnimRef = useRef<number | null>(null);
  const scrollToLine = useCallback((index: number) => {
    const el = lineRefs.current[index];
    const container = containerRef.current;
    if (!el || !container) return;
    const max = container.scrollHeight - container.clientHeight;
    const target = Math.min(max, Math.max(0, el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2));
    const start = container.scrollTop;
    const distance = target - start;
    if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);
    if (Math.abs(distance) < 2) return;
    const reduced = document.documentElement.getAttribute('data-motion') === 'reduced';
    const duration = reduced ? 0 : 450;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = duration ? Math.min(1, (now - t0) / duration) : 1;
      const eased = 1 - Math.pow(1 - p, 3);
      container.scrollTop = start + distance * eased;
      scrollAnimRef.current = p < 1 ? requestAnimationFrame(step) : null;
    };
    scrollAnimRef.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => {
    if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);
  }, []);

  useEffect(() => {
    if (userScrolled || activeIndex < 0) return;
    scrollToLine(activeIndex);
  }, [activeIndex, userScrolled, scrollToLine]);

  // The user scrolls the lyrics: stop following, and follow again 4 s after
  // they let go (finger lifted, or the last wheel turn).
  const touchingRef = useRef(false);
  const resumeFollowLater = () => {
    if (scrollTimeoutRef.current) window.clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = window.setTimeout(() => {
      if (!touchingRef.current) setUserScrolled(false);
    }, 4000);
  };
  const handleManualScroll = () => {
    if (scrollAnimRef.current) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
    setUserScrolled(true);
    resumeFollowLater();
  };
  const handleTouchStart = () => {
    touchingRef.current = true;
  };
  const handleTouchEnd = () => {
    touchingRef.current = false;
    resumeFollowLater();
  };
  useEffect(() => () => {
    if (scrollTimeoutRef.current) window.clearTimeout(scrollTimeoutRef.current);
  }, []);

  const registerLineRef = useCallback((index: number, el: HTMLButtonElement | null) => {
    lineRefs.current[index] = el;
  }, []);

  // Stable click handler that always sees the latest lyrics/offset
  const clickStateRef = useRef({ lyrics, offset, onSeek });
  clickStateRef.current = { lyrics, offset, onSeek };
  const handleLineClick = useCallback((index: number) => {
    const { lyrics: l, offset: off, onSeek: seek } = clickStateRef.current;
    const line = l?.lines[index];
    if (l?.synced && line && line.time >= 0) {
      seek(Math.max(0, line.time - off));
      setUserScrolled(false);
    }
  }, []);

  const recenter = () => {
    setUserScrolled(false);
    if (activeIndex >= 0) scrollToLine(activeIndex);
  };

  return (
    <div className="lyrics-stage" key={track.videoId}>
      {/* Left column: Cover art & metadata */}
      <aside className="stage-cover-col">
        <div className={`cover-art-wrap ${isPlaying ? 'playing' : ''}`}>
          <Artwork track={track} className="cover-art-img" iconSize={56} lazy={false} />
        </div>

        <div className="stage-meta">
          <h1 className="stage-title">{track.title}</h1>
          <p className="stage-artist">
            <ArtistLinks track={track} />
          </p>
          {track.album && <p className="stage-album">{track.album}</p>}

          <div className="stage-controls-row">
            <button
              type="button"
              className="ghost-btn"
              onClick={onToggleLike}
              aria-label={isLiked ? 'Unlike song' : 'Like song'}
            >
              <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} />
              <span>{isLiked ? 'Liked' : 'Like'}</span>
            </button>

            <PlaylistPicker
              track={track}
              playlists={playlists}
              onAddToPlaylist={onAddToPlaylist}
              onCreateAndAdd={onCreateAndAdd}
              variant="button"
            />

            {lyrics?.synced && (
              <div className="sync-controls">
                <button
                  type="button"
                  onClick={() => onOffsetChange(Number((offset - 0.25).toFixed(2)))}
                  title="Delay lyrics (-0.25s)"
                  aria-label="Delay lyrics"
                >
                  <Minus size={11} />
                </button>
                <button
                  type="button"
                  className="sync-value"
                  onClick={() => onOffsetChange(0)}
                  title="Reset offset"
                >
                  {offset > 0 ? `+${offset.toFixed(2)}s` : `${offset.toFixed(2)}s`}
                </button>
                <button
                  type="button"
                  onClick={() => onOffsetChange(Number((offset + 0.25).toFixed(2)))}
                  title="Advance lyrics (+0.25s)"
                  aria-label="Advance lyrics"
                >
                  <Plus size={11} />
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Right column: Smooth word-by-word synced lyrics */}
      <section className="stage-lyrics-col">
        {isLoading && (
          <div className="lyrics-state">
            <Loader2 size={22} className="spin" />
            <p>Loading lyrics...</p>
          </div>
        )}

        {!isLoading && (!lyrics || lyrics.lines.length === 0) && (
          <div className="lyrics-state">
            <AlignLeft size={32} className="muted-icon" />
            <p>No lyrics available for this track.</p>
          </div>
        )}

        {!isLoading && lyrics && lyrics.lines.length > 0 && (
          <>
            <div
              ref={containerRef}
              className={`lyrics-scroll size-${lyricsSize}`}
              onWheel={handleManualScroll}
              onTouchStart={handleTouchStart}
              onTouchMove={handleManualScroll}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
            >
              <div className="lyrics-spacer" />
              {lyrics.synced && activeIndex < 0 && lyrics.lines[0]?.time > 3 && (
                <div className={`intro-dots ${isPlaying ? 'playing' : ''}`} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
              )}
              {lyrics.lines.map((line, i) => {
                const isActive = lyrics.synced && i === activeIndex;
                const distance = activeIndex >= 0 ? Math.abs(i - activeIndex) : 0;
                return (
                  <LyricRow
                    key={`${i}-${line.time}`}
                    index={i}
                    text={line.text}
                    synced={lyrics.synced}
                    isActive={isActive}
                    isPast={lyrics.synced && activeIndex >= 0 && i < activeIndex}
                    isFar={lyrics.synced && !isActive && distance > 2}
                    words={computedWords[i]}
                    time={isActive ? effectiveTime : 0}
                    registerRef={registerLineRef}
                    onLineClick={handleLineClick}
                  />
                );
              })}
              <div className="lyrics-spacer" />
            </div>

            {userScrolled && lyrics.synced && (
              <button type="button" className="recenter-btn" onClick={recenter}>
                <LocateFixed size={13} />
                <span>Recenter</span>
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
