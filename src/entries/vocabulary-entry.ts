/**
 * vocabulary-entry.ts — Monta «Mi vocabulario» original de 1409 intacto y
 * permite abrir enlaces de origen directamente dentro del lector web.
 */

document.addEventListener(
  'click',
  (event) => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a.source-link');
    if (!link) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    if (window.parent && window.parent !== window) {
      event.preventDefault();
      window.parent.postMessage({ type: 'tr1409:navigate-source', url: link.href }, '*');
    }
  },
  true,
);

import '../../vendor/1409/src/entrypoints/vocabulary/main';
import '../styles/iframe-mobile-polish.css';
