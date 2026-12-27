/// <reference types="vite/client" />

interface Window {
  /** The desktop app's bridge, as exposed by electron/preload.ts (copied to marginAPI) */
  __marginElectron?: import('./types').MarginAPI;
  /** Phone "back" button (Android app): goes back in the interface; false when there's nowhere to go */
  __marginBack?: () => boolean;
}
