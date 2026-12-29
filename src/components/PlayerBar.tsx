import {
  AlignLeft,
  Heart,
  ListMusic,
  Loader2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import type { AudioEffects, RepeatMode, Track } from '../types';
import { formatTime } from '../utils/color';
import { SleepTimerMenu, type SleepTimer } from './SleepTimerMenu';
import { Artwork } from './Artwork';
import { ArtistLinks } from '../nav';
import { EffectsMenu } from './EffectsMenu';

interface PlayerBarProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  isLiked: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isLyricsActive: boolean;
  queueOpen: boolean;
  onTogglePlay: () => void;
  onToggleLike: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleLyricsView: () => void;
  onToggleQueue: () => void;
  sleepTimer: SleepTimer;
  onSleepTimerChange: (next: SleepTimer) => void;
  effects: AudioEffects;
  onEffectsChange: (next: AudioEffects) => void;
}

export function PlayerBar({
  currentTrack,
  isPlaying,
  isBuffering,
  isLiked,
  shuffle,
  repeatMode,
  currentTime,
  duration,
  volume,
  isMuted,
  isLyricsActive,
  queueOpen,
  onTogglePlay,
  onToggleLike,
  onToggleShuffle,
  onCycleRepeat,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleLyricsView,
  onToggleQueue,
  sleepTimer,
  onSleepTimerChange,
  effects,
  onEffectsChange,
}: PlayerBarProps) {
  const effectiveDuration = duration > 0 ? duration : currentTrack?.duration ?? 0;
  const progress =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const [hoverRatio, setHoverRatio] = useState<number | null>(null);

  return (
    <footer className="player-bar">
      <div className="player-track-wrap">
        <div className="player-track" onClick={() => currentTrack && onToggleLyricsView()}>
          <div className={`player-thumb ${isPlaying ? 'playing' : ''}`}>
            <Artwork track={currentTrack} small iconSize={16} lazy={false} />
            {currentTrack && isPlaying && (
              <div className="thumb-live-overlay" aria-hidden="true">
                <div className="eq-bars">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>
          <div className="player-meta">
            <div className="player-title">
              {currentTrack ? currentTrack.title : 'Nothing playing'}
            </div>
            <div className="player-artist">
              {currentTrack ? <ArtistLinks track={currentTrack} /> : 'Choose a song to play'}
            </div>
          </div>
        </div>
        {currentTrack && (
          <button
            type="button"
            className={`row-icon-btn ${isLiked ? 'liked' : ''}`}
            onClick={onToggleLike}
            title={isLiked ? 'Remove from Liked' : 'Like song'}
          >
            <Heart size={15} fill={isLiked ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      <div className="player-center">
        <div className="player-buttons">
          <button
            type="button"
            className={`ctrl-btn ctrl-subtle ${shuffle ? 'active' : ''}`}
            onClick={onToggleShuffle}
            title={shuffle ? 'Shuffle on' : 'Shuffle off'}
            aria-label="Toggle shuffle"
          >
            <Shuffle size={14} />
          </button>

          <button
            type="button"
            className="ctrl-btn"
            onClick={onPrev}
            disabled={!currentTrack}
            aria-label="Previous"
          >
            <SkipBack size={16} fill="currentColor" />
          </button>

          <button
            type="button"
            className="play-btn"
            onClick={onTogglePlay}
            disabled={!currentTrack}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isBuffering ? (
              <Loader2 size={17} className="spin" />
            ) : isPlaying ? (
              <Pause size={17} fill="currentColor" />
            ) : (
              <Play size={17} fill="currentColor" className="play-offset" />
            )}
          </button>

          <button
            type="button"
            className="ctrl-btn"
            onClick={onNext}
            disabled={!currentTrack}
            aria-label="Next"
          >
            <SkipForward size={16} fill="currentColor" />
          </button>

          <button
            type="button"
            className={`ctrl-btn ctrl-subtle ${repeatMode !== 'off' ? 'active' : ''}`}
            onClick={onCycleRepeat}
            title={`Repeat: ${repeatMode}`}
            aria-label="Cycle repeat mode"
          >
            {repeatMode === 'one' ? <Repeat1 size={15} /> : <Repeat size={14} />}
          </button>
        </div>

        <div className="progress-row">
          <span className="time-label">{formatTime(currentTime)}</span>
          <div
            className="progress-track-wrap"
            onMouseMove={(e) => {
              if (!currentTrack || effectiveDuration <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setHoverRatio(ratio);
            }}
            onMouseLeave={() => setHoverRatio(null)}
          >
            {hoverRatio !== null && effectiveDuration > 0 && (
              <span
                className="scrub-tooltip"
                style={{ left: `${hoverRatio * 100}%` }}
              >
                {formatTime(hoverRatio * effectiveDuration)}
              </span>
            )}
            <input
              type="range"
              className="progress-slider"
              min={0}
              max={effectiveDuration || 100}
              step={0.1}
              value={Math.min(currentTime, effectiveDuration || 100)}
              disabled={!currentTrack || effectiveDuration <= 0}
              onChange={(e) => onSeek(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, var(--track-fill) ${progress}%, var(--track-bg) ${progress}%)`,
              }}
            />
          </div>
          <span className="time-label">{formatTime(effectiveDuration)}</span>
        </div>
      </div>

      <div className="player-actions">
        <button
          type="button"
          className={`icon-toggle ${isLyricsActive ? 'active' : ''}`}
          onClick={onToggleLyricsView}
          disabled={!currentTrack}
          title="Lyrics"
          aria-label="Lyrics"
        >
          <AlignLeft size={16} />
        </button>

        <button
          type="button"
          className={`icon-toggle ${queueOpen ? 'active' : ''}`}
          onClick={onToggleQueue}
          title="Up next"
          aria-label="Up next"
        >
          <ListMusic size={16} />
        </button>

        <EffectsMenu value={effects} onChange={onEffectsChange} />

        <SleepTimerMenu value={sleepTimer} onChange={onSleepTimerChange} />

        <div className="volume-control">
          <button
            type="button"
            className="icon-toggle"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            className="volume-slider"
            min={0}
            max={1}
            step={0.01}
            value={isMuted ? 0 : volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            onWheel={(e) => {
              const step = e.deltaY < 0 ? 0.05 : -0.05;
              onVolumeChange(Math.max(0, Math.min(1, Number(((isMuted ? 0 : volume) + step).toFixed(2)))));
            }}
            title={`Volume ${Math.round((isMuted ? 0 : volume) * 100)}%`}
            style={{
              background: `linear-gradient(to right, var(--track-fill) ${(isMuted ? 0 : volume) * 100}%, var(--track-bg) ${(isMuted ? 0 : volume) * 100}%)`,
            }}
          />
        </div>
      </div>
    </footer>
  );
}
