// Prints the CHANGELOG.md notes of one version, for its GitHub release.
//   node scripts/release-notes.mjs 0.1.10        -> notes of that version
//   node scripts/release-notes.mjs --versions    -> every version in the changelog
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const sections = [];
let cur = null;
for (const line of text.split(/\r?\n/)) {
  const head = line.match(/^##\s+v?(\d+\.\d+\.\d+)\s*(?:[-–—]\s*(.*))?$/);
  if (head) {
    cur = { version: head[1], title: head[2] || '', lines: [] };
    sections.push(cur);
  } else if (cur) {
    cur.lines.push(line);
  }
}

const arg = (process.argv[2] || '').replace(/^v/, '');
if (arg === '--versions') {
  console.log(sections.map((s) => s.version).join('\n'));
} else {
  const s = sections.find((x) => x.version === arg);
  if (!s) {
    console.error(`No notes for ${arg} in CHANGELOG.md`);
    process.exit(1);
  }
  const body = s.lines.join('\n').trim();
  console.log(`${s.title ? `### ${s.title}\n\n` : ''}${body}\n\n[Download Margin](https://marginplayer.com)`);
}
