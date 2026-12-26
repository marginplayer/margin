import { AudioLines, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NEUTRAL_EFFECTS, type AudioEffects } from '../types';

interface EffectsMenuProps {
  value: AudioEffects;
  onChange: (next: AudioEffects) => void;
}

const PRESETS: Array<{ name: string; fx: AudioEffects }> = [
  { name: 'Normal', fx: NEUTRAL_EFFECTS },
  { name: 'Bass boost', fx: { ...NEUTRAL_EFFECTS, bass: 45 } },
  { name: 'Ultra bass', fx: { ...NEUTRAL_EFFECTS, bass: 100 } },
  { name: 'Slowed', fx: { ...NEUTRAL_EFFECTS, speed: 0.85 } },
  { name: 'Slowed + reverb', fx: { ...NEUTRAL_EFFECTS, speed: 0.85, reverb: 45 } },
  { name: 'Sped up', fx: { ...NEUTRAL_EFFECTS, speed: 1.2 } },
  { name: '8D', fx: { ...NEUTRAL_EFFECTS, eightD: true, reverb: 20 } },
];

const same = (a: AudioEffects, b: AudioEffects) =>
  a.bass === b.bass &&
  Math.abs(a.speed - b.speed) < 0.001 &&
  a.keepPitch === b.keepPitch &&
  a.reverb === b.reverb &&
  a.eightD === b.eightD;

export const effectsActive = (fx: AudioEffects) => !same(fx, NEUTRAL_EFFECTS);

function bassLabel(v: number) {
  if (v === 0) return 'Off';
  if (v <= 25) return 'Light';
  if (v <= 55) return 'Medium';
  if (v <= 80) return 'Strong';
  return 'Ultra';
}

function speedLabel(v: number) {
  if (Math.abs(v - 1) < 0.001) return 'Normal';
  return `${v.toFixed(2)}×`;
}

export function EffectsMenu({ value, onChange }: EffectsMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const active = effectsActive(value);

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

  const set = (patch: Partial<AudioEffects>) => onChange({ ...value, ...patch });

  const slider = (
    label: string,
    display: string,
    input: { min: number; max: number; step: number; value: number; onChange: (v: number) => void }
  ) => {
    const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
    return (
      <label className="fx-slider">
        <span className="fx-slider-head">
          <span>{label}</span>
          <strong>{display}</strong>
        </span>
        <input
          type="range"
          min={input.min}
          max={input.max}
          step={input.step}
          value={input.value}
          onChange={(e) => input.onChange(Number(e.target.value))}
          style={{
            background: `linear-gradient(to right, var(--accent) ${pct}%, var(--track-bg) ${pct}%)`,
          }}
        />
      </label>
    );
  };

  return (
    <div className="picker-wrap fx-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`icon-toggle ${active || open ? 'active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title="Sound effects"
        aria-label="Sound effects"
      >
        <AudioLines size={16} />
        {active && <span className="fx-dot" />}
      </button>

      {open && (
        <div className="picker-menu fx-menu">
          <div className="fx-head">
            <div className="picker-title">Sound effects</div>
            {active && (
              <button type="button" className="fx-reset" onClick={() => onChange(NEUTRAL_EFFECTS)}>
                <RotateCcw size={12} /> Reset
              </button>
            )}
          </div>

          <div className="fx-presets">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className={`fx-chip ${same(value, p.fx) ? 'on' : ''}`}
                onClick={() => onChange(p.fx)}
              >
                {p.name}
              </button>
            ))}
          </div>

          {slider('Bass boost', bassLabel(value.bass), {
            min: 0,
            max: 100,
            step: 1,
            value: value.bass,
            onChange: (bass) => set({ bass }),
          })}
          {slider('Speed', speedLabel(value.speed), {
            min: 0.7,
            max: 1.3,
            step: 0.01,
            value: value.speed,
            onChange: (speed) => set({ speed: Math.abs(speed - 1) < 0.015 ? 1 : speed }),
          })}
          {slider('Reverb', value.reverb === 0 ? 'Off' : `${value.reverb}%`, {
            min: 0,
            max: 100,
            step: 1,
            value: value.reverb,
            onChange: (reverb) => set({ reverb }),
          })}

          <div className="fx-toggles">
            <button
              type="button"
              className={`fx-toggle ${value.eightD ? 'on' : ''}`}
              onClick={() => set({ eightD: !value.eightD })}
            >
              <span className={`toggle-switch ${value.eightD ? 'on' : ''}`} aria-hidden="true" />
              8D audio
            </button>
            <button
              type="button"
              className={`fx-toggle ${value.keepPitch ? 'on' : ''}`}
              onClick={() => set({ keepPitch: !value.keepPitch })}
              title="Off: slowing down also lowers the voice, like slowed edits"
            >
              <span className={`toggle-switch ${value.keepPitch ? 'on' : ''}`} aria-hidden="true" />
              Keep pitch
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
