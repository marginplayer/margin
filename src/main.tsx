import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './theme.css';
import './ios/phone.css';
import { installLocalPlayback } from './localPlayback';

async function boot() {
  // Desktop app: the Electron bridge (electron/preload.ts)
  if (window.__marginElectron) window.marginAPI = { ...window.__marginElectron };
  // In the iPhone and Android apps, the native shell (ios/Margin, android/)
  // provides the bridge. Both use the phone layout (the `ios` class, phone.css).
  if (!window.marginAPI && (window.__MARGIN_IOS__ || window.MarginAndroid)) {
    const { installIOSApi, isIOSApp, isAndroidApp } = await import('./ios/bridge');
    if (isIOSApp() || isAndroidApp()) {
      installIOSApi();
      document.documentElement.classList.add('ios');
      if (isAndroidApp()) document.documentElement.classList.add('android');
    }
  }
  // `npm run dev:renderer`, then open /?phone: the iPhone layout in a browser
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('phone')) {
    document.documentElement.classList.add('ios');
  }
  // Outside Electron (plain browser), install a mock bridge so the UI can be developed anywhere.
  if (!window.marginAPI) {
    const { installMockApi } = await import('./dev/mockApi');
    installMockApi();
  }
  // your own audio files, next to YouTube Music
  installLocalPlayback(window.marginAPI);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

boot();
