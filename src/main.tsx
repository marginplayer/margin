import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './theme.css';

async function boot() {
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
