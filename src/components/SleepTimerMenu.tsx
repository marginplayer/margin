import { MoonStar } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export type SleepTimer = { kind: 'at'; at: number } | { kind: 'track-end' } | null;

interface SleepTimerMenuProps {
  value: SleepTimer;
  onChange: (next: SleepTimer) => void;
}

const PRESETS = [15, 30, 45, 60, 90];

function useRemainingLabel(value: SleepTimer): string | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (value?.kind !== 'at') return;
    const id = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [value]);
  if (!value) return null;
  if (value.kind === 'track-end') return 'end';
  const mins = Math.max(1, Math.ceil((value.at - now) / 60000));
  return `${mins}m`;
}

export function SleepTimerMenu({ value, onChange }: SleepTimerMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const label = useRemainingLabel(value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (next: SleepTimer) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div className="picker-wrap sleep-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`icon-toggle ${value ? 'active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title="Sleep timer"
        aria-label="Sleep timer"
      >
        <MoonStar size={16} />
        {label && <span className="sleep-badge">{label}</span>}
      </button>

      {open && (
        <div className="picker-menu sleep-menu">
          <div className="picker-title">Sleep timer</div>
          <div className="picker-list">
            {PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                className="picker-item"
                onClick={() => pick({ kind: 'at', at: Date.now() + m * 60000 })}
              >
                <span className="picker-item-name">{m} minutes</span>
              </button>
            ))}
            <button type="button" className="picker-item" onClick={() => pick({ kind: 'track-end' })}>
              <span className="picker-item-name">End of this track</span>
            </button>
            {value && (
              <button type="button" className="picker-item danger" onClick={() => pick(null)}>
                <span className="picker-item-name">Turn off</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
