/// <reference types="vite/client" />

interface Window {
  /** Phone "back" button (Android app): goes back in the interface; false when there's nowhere to go */
  __marginBack?: () => boolean;
}
