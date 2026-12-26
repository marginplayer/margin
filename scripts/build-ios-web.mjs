// Copies the interface build (dist/, from `vite build`) into the iPhone app and
// bundles the script that runs in the hidden YouTube Music page.
// Run with `npm run build:ios-web`; the "iPhone app" GitHub workflow does it
// before building the app with Xcode.
import { build } from 'esbuild';
import { cpSync, existsSync, rmSync } from 'node:fs';

const app = 'ios/Margin';

if (!existsSync('dist/index.html')) {
  console.error('dist/ is missing: run `vite build` first.');
  process.exit(1);
}

rmSync(`${app}/web`, { recursive: true, force: true });
cpSync('dist', `${app}/web`, { recursive: true });

await build({
  entryPoints: ['src/ios/playerPage.ts'],
  bundle: true,
  format: 'iife',
  target: 'safari16',
  outfile: `${app}/player.js`,
  legalComments: 'none',
  logLevel: 'info',
});

console.log(`Interface copied to ${app}/web, page script built to ${app}/player.js`);
