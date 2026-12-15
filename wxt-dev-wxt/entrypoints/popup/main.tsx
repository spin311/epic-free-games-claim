import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './style.css';
import { applyDocumentDirection, applyDocumentLanguage } from '@/entrypoints/utils/i18n.ts';
import { isAndroid } from '@/entrypoints/utils/android.ts';

// index.html says lang="en"; the served catalogue may be another language.
applyDocumentLanguage(document);
// A right-to-left catalogue mirrors the layout.
applyDocumentDirection(document);
// Firefox for Android shows the popup as a full-screen page, not a 360 px panel.
if (isAndroid(navigator.userAgent)) document.documentElement.classList.add('android');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
