# Margin

A minimal, fast desktop music player for YouTube Music, with word-by-word synced lyrics.

**Website & download: [marginplayer.com](https://marginplayer.com)**

Built with Electron, React and Vite.

## Features

- **Search** the whole YouTube Music catalog (songs only, no video clutter)
- **Synced lyrics**, word by word, with click-to-seek and an offset adjuster
- **Smart playlists**: Liked Songs, Your Mix, On Repeat, Recently Played
- **Custom playlists**, plus **Play next** / **Add to queue** on any track
- **Autoplay radio**: the queue keeps going with similar tracks
- **Sleep timer**: 15–90 minutes, or stop at the end of the current track
- **Media keys** and the Windows media overlay control Margin
- **Discord Rich Presence** with artwork and live progress
- **Library backup**: export / import your liked songs, playlists and stats as JSON
- **Windows installer** with automatic updates from GitHub Releases
- Light / dark themes, accent colors, keyboard shortcuts (see Settings)

## Getting started

```bash
npm install
npm run dev      # Electron + Vite with hot reload
npm start        # production build, then launch
```

### Building the installer

```bash
npm run dist     # creates release/Margin-Setup-<version>.exe
```

### Publishing a release (with auto-updates)

1. Set `build.publish[0].owner` / `repo` in `package.json` to your GitHub repository.
2. Bump `version` in `package.json`, commit, then tag and push:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
3. The `Release` GitHub Action builds the installer and publishes it as a GitHub Release.
   Installed copies of Margin find the update, download it in the background and
   install it on restart (Settings → Check now, or the "Restart" banner).

### Website

The landing page lives in `site/` (plain HTML, no build). Every push to `main`
that touches it is published to GitHub Pages (https://marginplayer.com) by the
`Website` workflow. Its
download buttons always point to the latest installer.

### UI-only development in a browser

```bash
npm run dev:renderer
```

Open http://localhost:5173. Outside Electron, the app installs a mock bridge
(`src/dev/mockApi.ts`) with fake tracks and lyrics, so you can work on the
interface without Electron or network access.

## How playback works

Margin plays audio through the official YouTube Music web player, running in a
hidden window (`electron/player.ts`), so every song YouTube Music can play works.

To keep things fast:

1. YouTube Music is loaded in the background as soon as the app starts.
2. Tracks are switched inside the already-loaded player, without reloading the page
   (about 1 s instead of 3–7 s). If that fails, Margin falls back to a full page load.
3. The next track's lyrics, radio and artwork are prefetched while the current one plays.
4. Search results, radio lists and lyrics are cached (lyrics on disk).

## Project layout

```
electron/   main process: window, hidden player, YouTube Music API, lyrics, Discord
src/        React renderer: views, components, styles
src/dev/    browser mock of the Electron bridge
```

## License

[MIT](LICENSE)

## Disclaimer

Margin is an unofficial client and is not affiliated with YouTube or Google.
