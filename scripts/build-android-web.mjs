// Copies the interface build (dist/, from `vite build`) into the Android app and
// bundles the script that runs in the hidden YouTube Music page.
// Run with `npm run build:android-web`; the "Android app" GitHub workflow does it
// before building the app with Gradle.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';

const assets = 'android/app/src/main/assets';

if (!existsSync('dist/index.html')) {
  console.error('dist/ is missing: run `vite build` first.');
  process.exit(1);
}

rmSync(assets, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });
cpSync('dist', `${assets}/web`, { recursive: true });

await build({
  entryPoints: ['src/ios/playerPage.ts'],
  bundle: true,
  format: 'iife',
  target: 'chrome90',
  outfile: `${assets}/player.js`,
  legalComments: 'none',
  logLevel: 'info',
});

console.log(`Interface copied to ${assets}/web, page script built to ${assets}/player.js`);
