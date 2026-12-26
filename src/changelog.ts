import bundled from '../CHANGELOG.md?raw';

/**
 * Release notes, from CHANGELOG.md. The copy bundled in the app covers every
 * version up to this one; the latest copy on GitHub also covers the update
 * that is downloading.
 */
export interface ChangelogEntry {
  version: string;
  title: string;
  items: string[];
}

const REMOTE = 'https://raw.githubusercontent.com/marginplayer/margin/main/CHANGELOG.md';

export function parseChangelog(text: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let cur: ChangelogEntry | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = line.match(/^##\s+v?(\d+\.\d+\.\d+)\s*(?:[-–—]\s*(.*))?$/);
    if (head) {
      cur = { version: head[1], title: head[2] ?? '', items: [] };
      entries.push(cur);
    } else if (cur && /^[-*]\s+/.test(line)) {
      cur.items.push(line.replace(/^[-*]\s+/, ''));
    } else if (cur && line && cur.items.length > 0 && !line.startsWith('#')) {
      cur.items[cur.items.length - 1] += ' ' + line; // wrapped bullet
    }
  }
  return entries;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

let remoteCache: Promise<ChangelogEntry[]> | null = null;

/** Notes for versions after `from` up to and including `to`, newest first. */
export async function notesBetween(from: string | null, to: string): Promise<ChangelogEntry[]> {
  const local = parseChangelog(bundled);
  let all = local;
  if (!local.some((e) => e.version === to)) {
    remoteCache ??= fetch(REMOTE, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .then(parseChangelog)
      .catch(() => []);
    const remote = await remoteCache;
    if (remote.length) all = remote;
  }
  const list = all.filter(
    (e) => compareVersions(e.version, to) <= 0 && (!from || compareVersions(e.version, from) > 0)
  );
  return list.sort((a, b) => compareVersions(b.version, a.version)).slice(0, 8);
}
