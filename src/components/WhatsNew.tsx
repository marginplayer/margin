import { Sparkles, X } from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { notesBetween, type ChangelogEntry } from '../changelog';

/** **bold** and *italic* only: the notes are plain text, rendered without HTML. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] ? <strong key={m.index}>{m[1]}</strong> : <em key={m.index}>{m[2]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

interface WhatsNewProps {
  /** Show notes after this version (the one installed before), or null for just `to` */
  from: string | null;
  to: string;
  /** Shown under the notes, e.g. the Install button */
  footer?: ReactNode;
  onClose: () => void;
}

export function WhatsNew({ from, to, footer, onClose }: WhatsNewProps) {
  const [entries, setEntries] = useState<ChangelogEntry[] | null>(null);

  useEffect(() => {
    let alive = true;
    notesBetween(from, to).then((list) => alive && setEntries(list));
    return () => {
      alive = false;
    };
  }, [from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // rendered on <body> so no animated parent (transform) can trap the fixed overlay
  return createPortal(
    <div className="whatsnew-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="whatsnew" role="dialog" aria-label="What's new">
        <button type="button" className="whatsnew-close" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        <div className="whatsnew-kicker">
          <Sparkles size={14} /> What's new
        </div>
        <h2 className="whatsnew-title">Margin {to}</h2>

        <div className="whatsnew-body">
          {entries === null && <p className="whatsnew-muted">Loading…</p>}
          {entries?.length === 0 && (
            <p className="whatsnew-muted">Improvements and fixes. The full list is on GitHub.</p>
          )}
          {entries?.map((e) => (
            <section key={e.version} className="whatsnew-entry">
              <h3>
                {e.title || 'Improvements'} <span>{e.version}</span>
              </h3>
              <ul>
                {e.items.map((item, i) => (
                  <li key={i}>{inline(item)}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="whatsnew-foot">
          {footer}
          <button
            type="button"
            className="update-link"
            onClick={() => window.marginAPI.openReleaseNotes(to)}
          >
            See on GitHub
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
