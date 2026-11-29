import type { AppConfig } from '~/core/domain';
import { TextFocus } from '~/page/focus/text-focus';

import { toggleFlip, toggleFluid, revertContainer } from '~/page/view/containers';

import { decideClickAction } from './click-decision';
import { handlePageShortcut } from './page-gesture';
import { handleSelectionShortcut } from './selection-gesture';
import { translateWordAtPoint } from './word-gesture';
import { handleViewToggleShortcut } from './view-toggle-gesture';

/**
 * Orquestador de gestos: handlers puros de eventos gestando sobre la config
 * viva por callback (sin objetos mutables compartidos).
 */

export interface GestureContext {
  getConfig: () => AppConfig;
}

const FLIP_DEBOUNCE_MS = 300;

/**
 * Click simple en capture: decisión pura + ejecución (translate/flip/revert/
 * suppress). composedPath()[0] resuelve el target REAL a través de shadow
 * roots abiertos (e.target vendría re-apuntado al host). Ver click-decision.
 */
function handleContainerClick(e: MouseEvent, config: AppConfig): void {
  if (!config.enabled) return;
  const target = (e.composedPath()[0] ?? e.target) as HTMLElement | null;
  if (!target) return;

  const anchor = target.closest<HTMLElement>('a[href]');
  const container = target.closest<HTMLElement>(
    '.ext-trans-container, .ext-trans-fluid-container',
  );
  const now = Date.now();
  const sel = getSelection();

  const action = decideClickAction({
    altKey: e.altKey,
    anchor,
    container,
    showing: container?.dataset.showing ?? '',
    alreadyTranslating: anchor
      ? !!anchor.querySelector('.ext-trans-loading, .ext-trans-container, .ext-trans-fluid-container')
      : false,
    recentlyFlipped: container ? now - Number(container.dataset.ctFlipAt ?? 0) < FLIP_DEBOUNCE_MS : false,
    recentlyReverted: anchor ? now - Number(anchor.dataset.ctRevertAt ?? 0) < FLIP_DEBOUNCE_MS : false,
    // Selección viva tocando el contenedor: el click ES el gesto de selección.
    selectingText: !!(
      sel &&
      !sel.isCollapsed &&
      container &&
      (container.contains(sel.anchorNode) || container.contains(sel.focusNode))
    ),
  });

  switch (action) {
    case 'translate':
      e.preventDefault();
      void translateWordAtPoint(e.clientX, e.clientY, config);
      break;
    case 'suppress':
      e.preventDefault();
      break;
    case 'flip':
      e.preventDefault();
      if (container) {
        container.dataset.ctFlipAt = String(now);
        if (container.classList.contains('ext-trans-container')) toggleFlip(container);
        else toggleFluid(container);
      }
      break;
    case 'revert':
      e.preventDefault();
      if (container) {
        if (anchor) anchor.dataset.ctRevertAt = String(now);
        revertContainer(container);
      }
      break;
    case 'none':
    default:
      break;
  }
}

/**
 * Doble click: Alt+dblclick en no-link traduce la palabra (la selección
 * nativa ya está formada); sin-Alt sobre un contenedor solo limpia la
 * selección (el flip va por click simple). Los links los cubre
 * handleContainerClick (dblclick no se genera sobre links con preventDefault).
 */
async function handleDoubleClick(e: MouseEvent, config: AppConfig): Promise<void> {
  if (!config.enabled) return;
  const target = (e.composedPath()[0] ?? e.target) as HTMLElement | null;

  const parentContainer = target?.closest<HTMLElement>(
    '.ext-trans-container, .ext-trans-fluid-container',
  );

  if (e.altKey) {
    if (target?.closest('input,textarea,[contenteditable]')) return;
    if (!target?.closest('a[href]')) {
      await translateWordAtPoint(e.clientX, e.clientY, config);
    }
    return;
  }

  if (parentContainer) {
    e.stopPropagation();
    getSelection()?.removeAllRanges();
  }
}

/** Instala los 5 listeners de gestos sobre el documento. */
export function installGestures(ctx: GestureContext): TextFocus {
  const focus = new TextFocus(ctx.getConfig);
  window.addEventListener('keydown', focus.handleKeydown, true);
  window.addEventListener('pagehide', () => focus.close(false));
  document.addEventListener('dblclick', (e) => void handleDoubleClick(e, ctx.getConfig()));
  document.addEventListener('keydown', (e) => handleSelectionShortcut(e, ctx.getConfig()));
  document.addEventListener('keydown', (e) => handlePageShortcut(e, ctx.getConfig(), ctx.getConfig));
  document.addEventListener('keydown', (e) => handleViewToggleShortcut(e, ctx.getConfig()));
  document.addEventListener('click', (e) => handleContainerClick(e, ctx.getConfig()), true);
  return focus;
}
