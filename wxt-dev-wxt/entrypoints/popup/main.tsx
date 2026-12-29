import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './style.css';
import { applyDocumentDirection, applyDocumentLanguage } from '@/entrypoints/utils/i18n.ts';
import { isAndroid, isIPhone } from '@/entrypoints/utils/android.ts';
import { openLinksInTabs } from '@/entrypoints/utils/androidLinks.ts';
import { browser } from 'wxt/browser';

// index.html says lang="en"; the served catalogue may be another language.
applyDocumentLanguage(document);
// A right-to-left catalogue mirrors the layout.
applyDocumentDirection(document);
// Firefox for Android and Safari on iPhone show the popup across the screen, not as a 360 px panel.
if (isAndroid(navigator.userAgent) || isIPhone(navigator.userAgent)) {
    document.documentElement.classList.add('phone');
}
if (isAndroid(navigator.userAgent)) {
    openLinksInTabs(document, (url) => browser.tabs.create({ url }), () => window.close());
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
