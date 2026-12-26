import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './theme.css';
import './ios/phone.css';

async function boot() {
  // In the iPhone app, the native shell (ios/Margin) provides the bridge.
  if (!window.marginAPI && window.__MARGIN_IOS__) {
    const { installIOSApi, isIOSApp } = await import('./ios/bridge');
    if (isIOSApp()) {
      installIOSApi();
      document.documentElement.classList.add('ios');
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
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

boot();
