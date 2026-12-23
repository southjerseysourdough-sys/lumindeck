import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorScreen } from '@/components/shell/error-screen';
import { keepBrowserOut } from '@/lib/browser';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing');
// In development a reload is useful.
if (import.meta.env.PROD) keepBrowserOut();
createRoot(root).render(
  <StrictMode>
    <ErrorScreen>
      <App />
    </ErrorScreen>
  </StrictMode>,
);
