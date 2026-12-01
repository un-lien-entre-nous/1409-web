/**
 * popup-entry.ts — Monta el popup de 1409 y añade:
 *  - Sincronización inmediata de tema (Claro / Sepia / Noche).
 *  - Menús desplegables y tooltips táctiles por clic (`data-menu-open` /
 *    `data-tip-open`) para evitar hovers pegados en iPhone Safari.
 *  - Auto-medición de altura para el Bottom Sheet móvil y Popover de escritorio.
 */

import { installIframeThemeSync } from '../reader/iframe-theme-sync';

installIframeThemeSync();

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

let notifyHeightNow = (): void => {};

function closeAllPopupMenus(except?: Element | null): void {
  for (const el of document.querySelectorAll<HTMLElement>('.dropdown-container[data-menu-open="true"]')) {
    if (el !== except) delete el.dataset.menuOpen;
  }
  for (const tip of document.querySelectorAll<HTMLElement>('.tooltip-container[data-tip-open="true"]')) {
    if (tip !== except) delete tip.dataset.tipOpen;
  }
  setTimeout(notifyHeightNow, 25);
}

// Control táctil explícito para menús desplegables y tooltips (evita sticky :hover en iOS)
document.addEventListener(
  'click',
  (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 1. Enlace «Mi vocabulario» -> abre hoja deslizante en el lector padre
    const anchor = target.closest<HTMLAnchorElement>('.history-link');
    if (anchor && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
      try {
        const topHost = window.top && window.top !== window ? window.top.__tr1409Host : null;
        if (topHost?.openPanel) {
          event.preventDefault();
          closeAllPopupMenus();
          topHost.openPanel('vocabulary');
          return;
        }
      } catch {
        // Pestaña independiente
      }
    }

    // 2. Selección de opción dentro de un menú desplegable -> cierra el menú limpio
    const chosenItem = target.closest<HTMLElement>('.dropdown-menu .dropdown-item');
    if (chosenItem) {
      setTimeout(() => {
        closeAllPopupMenus();
        (document.activeElement as HTMLElement | null)?.blur?.();
      }, 15);
      return;
    }

    // 3. Clic dentro del buscador de idiomas -> mantener abierto el menú
    if (target.closest('.search-sticky-container')) {
      return;
    }

    // 4. Botón de información (Front-end ⓘ / Costo ⓘ)
    const tipWrap = target.closest<HTMLElement>('.tooltip-container');
    if (tipWrap && target.closest('.info-label')) {
      event.preventDefault();
      const willOpen = tipWrap.dataset.tipOpen !== 'true';
      closeAllPopupMenus(tipWrap);
      if (willOpen) tipWrap.dataset.tipOpen = 'true';
      else delete tipWrap.dataset.tipOpen;
      setTimeout(notifyHeightNow, 25);
      return;
    }

    // 5. Trigger de un dropdown (Origen, Mi idioma, Proveedor, Motor, Instancia, Versión)
    const dropWrap = target.closest<HTMLElement>('.dropdown-container');
    if (dropWrap) {
      const isTextInput = target.matches('input.field-value');
      const willOpen = isTextInput ? true : dropWrap.dataset.menuOpen !== 'true';
      closeAllPopupMenus(dropWrap);
      if (willOpen) {
        dropWrap.dataset.menuOpen = 'true';
        if (window.matchMedia('(pointer: fine)').matches) {
          dropWrap.querySelector<HTMLInputElement>('.lang-search-input')?.focus();
        }
      } else {
        delete dropWrap.dataset.menuOpen;
      }
      setTimeout(notifyHeightNow, 25);
      return;
    }

    // 6. Clic fuera -> cerrar cualquier menú o tooltip abierto
    closeAllPopupMenus();
  },
  false,
);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAllPopupMenus();
});

function setupHeightSync(): void {
  if (!window.parent || window.parent === window) return;
  const shell = document.getElementById('popupShell') ?? document.body;
  const notify = (): void => {
    let bottom = shell.getBoundingClientRect().height;
    for (const openMenu of document.querySelectorAll<HTMLElement>(
      '.dropdown-container[data-menu-open="true"] .dropdown-menu',
    )) {
      const r = openMenu.getBoundingClientRect();
      if (r.bottom > bottom) bottom = r.bottom + 14;
    }
    const height = Math.ceil(bottom + 4);
    window.parent.postMessage({ type: 'tr1409:popup-height', height }, '*');
  };
  notifyHeightNow = notify;

  const ro = new ResizeObserver(notify);
  ro.observe(shell);
  document.addEventListener('click', () => setTimeout(notify, 35));
  window.addEventListener('load', notify);
  setTimeout(notify, 60);
}

setupHeightSync();

import '../../vendor/1409/src/entrypoints/popup/main';
import '../styles/iframe-mobile-polish.css';
