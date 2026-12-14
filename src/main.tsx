import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/common/ErrorBoundary';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="アプリケーションの起動または描画中にエラーが発生しました">
      <App />
    </ErrorBoundary>
  </StrictMode>
);

// Remove static file:// fallback once root render has been scheduled
document.getElementById('boot-fallback')?.remove();
