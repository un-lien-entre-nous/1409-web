/**
 * popup-entry.ts — Carga el popup estándar de 360px de 1409 intacto y adapta:
 *  - Rutas `/icons/...` → `./icons/...` para subrutas de GitHub Pages.
 *  - Enlace «Mi vocabulario» para abrir el panel deslizante en móvil/escritorio.
 *  - Auto-medición de altura para el contenedor flotante del lector.
 */

function rewriteRootIcons(root: ParentNode): void {
  for (const img of root.querySelectorAll<HTMLImageElement>('img[src^="/icons/"]')) {
    const attr = img.getAttribute('src');
    if (attr && attr.startsWith('/icons/')) {
      img.setAttribute('src', `.${attr}`);
    }
  }
}

const iconObserver = new MutationObserver((mutations) => {
  for (const m of mutations) {
    if (m.type === 'childList') {
      for (const n of m.addedNodes) {
        if (n instanceof HTMLImageElement) {
          const attr = n.getAttribute('src');
          if (attr?.startsWith('/icons/')) n.setAttribute('src', `.${attr}`);
        } else if (n instanceof Element) {
          rewriteRootIcons(n);
        }
      }
    } else if (m.type === 'attributes' && m.target instanceof HTMLImageElement) {
      const attr = m.target.getAttribute('src');
      if (attr?.startsWith('/icons/')) m.target.setAttribute('src', `.${attr}`);
    }
  }
});

if (document.documentElement) {
  rewriteRootIcons(document.documentElement);
  iconObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
}

document.addEventListener(
  'click',
  (event) => {
    const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('.history-link');
    if (!anchor) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    try {
      const topHost = window.top && window.top !== window ? window.top.__tr1409Host : null;
      if (topHost?.openPanel) {
        event.preventDefault();
        topHost.openPanel('vocabulary');
      }
    } catch {
      // Pestaña independiente: deja navegar normal
    }
  },
  true,
);

function setupHeightSync(): void {
  if (!window.parent || window.parent === window) return;
  const shell = document.getElementById('popupShell') ?? document.body;
  const notify = (): void => {
    // Considera menús desplegables abiertos dentro del popup
    let bottom = shell.getBoundingClientRect().height;
    for (const openMenu of document.querySelectorAll<HTMLElement>('.dropdown-container.open .dropdown-menu')) {
      const r = openMenu.getBoundingClientRect();
      if (r.bottom > bottom) bottom = r.bottom + 12;
    }
    const height = Math.ceil(Math.max(bottom, document.body.scrollHeight));
    window.parent.postMessage({ type: 'tr1409:popup-height', height }, '*');
  };
  const ro = new ResizeObserver(notify);
  ro.observe(shell);
  ro.observe(document.body);
  document.addEventListener('click', () => setTimeout(notify, 40));
  window.addEventListener('load', notify);
  setTimeout(notify, 60);
}

setupHeightSync();

// Importa el popup original de 1409 y aplica ajustes responsivos mobile-native
import '../../vendor/1409/src/entrypoints/popup/main';
import '../styles/iframe-mobile-polish.css';
