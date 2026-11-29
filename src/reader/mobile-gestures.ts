/**
 * mobile-gestures.ts — Capa ergonómica táctil (y de ratón sin modificadores)
 * que conecta los gestos de celular directamente a los motores reales de 1409:
 *
 *  1. Doble toque (touch) / doble clic (según modo rápido):
 *     - Modo «2× Palabra»: traduce la palabra tocada (`translateWordAtPoint`).
 *     - Modo «2× Oración»: traduce la ORACIÓN COMPLETA bajo el dedo (`doTranslateSelection`).
 *  2. Triple toque rápido: traduce siempre la ORACIÓN COMPLETA bajo el dedo.
 *  3. Píldora flotante al seleccionar texto (1 palabra, frase, oración o varios párrafos):
 *     - «Traducir»: traduce exactamente lo seleccionado (`Ctrl+Shift+K`).
 *     - «Oración»: expande la selección a la oración completa y la traduce.
 *     - «Foco»: abre `Texto en foco` (`Ctrl+Shift+F`) con controles táctiles en pantalla.
 *  4. Toque largo sobre una traducción activa: ofrece botón «Revertir» (equivalente móvil de `Alt + clic`).
 */

import { CONTAINER_SELECTOR } from '~/core/config';
import { WORD_RE } from '~/core/languages';
import { shouldRouteAsPhrase } from '~/core/text';
import type { AppConfig } from '~/core/domain';

import { planCut, startsInsideBackContainer } from '~/page/engine/cut-planner';
import { doTranslateCut } from '~/page/engine/cut-flow';
import { doTranslate } from '~/page/engine/interactive-pipeline';
import { doTranslateSelection } from '~/page/engine/selection-flow';
import { translateWordAtPoint } from '~/page/gestures/word-gesture';
import { revertContainer, setAllContainersFace } from '~/page/view/containers';
import { extractContext, normalizeRange } from '~/page/view/dom-utils';
import { showPageNotice } from '~/page/view/page-badge';
import { selectedRange } from '~/page/view/selection';

import { expandRangeToSentence, findSentenceRangeAtPoint } from './sentence-expander';

export type DoubleTapMode = 'word' | 'sentence';

const DOUBLE_TAP_MODE_KEY = '__tr1409_web_dbltap_mode';

export interface MobileGesturesController {
  getDoubleTapMode: () => DoubleTapMode;
  setDoubleTapMode: (mode: DoubleTapMode) => void;
  toggleDoubleTapMode: () => DoubleTapMode;
  translateCurrentSelection: () => Promise<void>;
  translateExpandedSentence: () => Promise<void>;
  openFocusOnSelection: () => void;
  hideSelectionPill: () => void;
}

export function readSavedDoubleTapMode(): DoubleTapMode {
  try {
    return localStorage.getItem(DOUBLE_TAP_MODE_KEY) === 'sentence' ? 'sentence' : 'word';
  } catch {
    return 'word';
  }
}

function isInsideReaderArticle(node: Node | null, articleEl: HTMLElement): boolean {
  if (!node) return false;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!el) return false;
  if (el.closest('[data-reader-ui="1"], [data-ct-keep-original]')) return false;
  return articleEl.contains(el);
}

/** Ejecuta exactamente la misma lógica de `Ctrl+Shift+K` de 1409 sobre un Range. */
export async function executeRangeTranslation(rawRange: Range, config: AppConfig): Promise<void> {
  if (!config.enabled) {
    showPageNotice('1409 está desactivado — actívalo en el botón 1409');
    return;
  }

  const text = rawRange.toString().trim();
  if (!text) return;

  const range = normalizeRange(rawRange);

  if (WORD_RE.test(text) && !shouldRouteAsPhrase(text)) {
    const cut = planCut(range);
    if (cut) {
      getSelection()?.removeAllRanges();
      await doTranslateCut(cut, config, 'word');
      return;
    }
    if (startsInsideBackContainer(range)) return;
    getSelection()?.removeAllRanges();
    await doTranslate(range, text, extractContext(range, text), config);
    return;
  }

  getSelection()?.removeAllRanges();
  const cut = planCut(range);
  if (cut) {
    await doTranslateCut(cut, config, 'phrase');
    return;
  }
  await doTranslateSelection(range, config);
}

/** Dispara un atajo sintético para reutilizar `TextFocus` de 1409 sin tocar su código. */
function dispatchSyntheticShortcut(key: string, code: string): void {
  const ev = new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(ev);
}

/**
 * Añade una barra táctil dentro/encima del `<dialog data-ct-focus>` cuando se
 * abre en móvil o escritorio, permitiendo traducir, alternar 1/2 y cerrar sin teclado.
 */
function installFocusModalTouchToolbar(): void {
  const attachToolbar = (dialog: HTMLDialogElement): void => {
    if (dialog.querySelector('[data-reader-focus-bar="1"]')) return;
    const bar = document.createElement('div');
    bar.dataset.readerFocusBar = '1';
    bar.dataset.ctKeepOriginal = '1';
    bar.className = 'reader-focus-touchbar';
    bar.innerHTML = `
      <button type="button" data-f-act="translate" title="Traducir selección o todo (Ctrl+Shift+K)">Traducir</button>
      <button type="button" data-f-act="orig" title="Ver originales (Ctrl+Shift+1)">Original</button>
      <button type="button" data-f-act="trad" title="Ver traducciones (Ctrl+Shift+2)">Traducido</button>
      <button type="button" data-f-act="close" class="reader-focus-close" aria-label="Cerrar foco">✕</button>
    `;
    bar.addEventListener('click', (e) => {
      const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('button[data-f-act]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const act = btn.dataset.fAct;
      if (act === 'translate') {
        dispatchSyntheticShortcut('K', 'KeyK');
      } else if (act === 'orig') {
        setAllContainersFace('front', dialog);
      } else if (act === 'trad') {
        setAllContainersFace('back', dialog);
      } else if (act === 'close') {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
        );
      }
    });
    dialog.prepend(bar);
  };

  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n instanceof HTMLDialogElement && n.hasAttribute('data-ct-focus')) {
          attachToolbar(n);
        }
      }
    }
  });
  if (document.body) {
    obs.observe(document.body, { childList: true });
  }
}

export function installMobileGestures(opts: {
  articleEl: HTMLElement;
  pillEl: HTMLElement;
  getConfig: () => AppConfig;
  onDoubleTapModeChange?: (mode: DoubleTapMode) => void;
}): MobileGesturesController {
  const { articleEl, pillEl, getConfig, onDoubleTapModeChange } = opts;
  let doubleTapMode: DoubleTapMode = readSavedDoubleTapMode();
  let savedSelectionRange: Range | null = null;
  let revertTargetContainer: HTMLElement | null = null;
  let pillTimer: ReturnType<typeof setTimeout> | undefined;

  installFocusModalTouchToolbar();

  // Proteger toda la interfaz propia del lector frente a clics/doble-clics accidentales de 1409
  document.addEventListener(
    'dblclick',
    (e) => {
      const t = e.target as Element | null;
      if (t?.closest('[data-reader-ui="1"]')) {
        e.stopImmediatePropagation();
      }
    },
    true,
  );

  const hideSelectionPill = (): void => {
    pillEl.classList.add('is-hidden');
    pillEl.dataset.mode = 'selection';
    revertTargetContainer = null;
  };

  const positionPillNearRect = (rect: DOMRect): void => {
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    pillEl.classList.remove('is-hidden');

    const pillRect = pillEl.getBoundingClientRect();
    const pw = pillRect.width || 250;
    const ph = pillRect.height || 44;

    // En móvil colocamos DEBAJO de la selección para no chocar con el menú Copiar de Android/iOS
    const preferBelow = rect.bottom + ph + 22 < vh - 58;
    const top = preferBelow
      ? Math.min(vh - ph - 64, rect.bottom + 12)
      : Math.max(58, rect.top - ph - 12);
    const centerX = rect.left + rect.width / 2;
    const left = Math.max(10, Math.min(vw - pw - 10, centerX - pw / 2));

    pillEl.style.top = `${Math.round(top)}px`;
    pillEl.style.left = `${Math.round(left)}px`;
  };

  const updatePillFromSelection = (): void => {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (pillEl.dataset.mode !== 'revert') {
        hideSelectionPill();
      }
      return;
    }

    const range = selectedRange(sel);
    if (!range) {
      hideSelectionPill();
      return;
    }

    // Permitir también dentro de Texto en foco o dentro del artículo del lector
    const inFocus = !!(
      (range.commonAncestorContainer instanceof Element
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement
      )?.closest('[data-ct-focus]')
    );

    if (!inFocus && !isInsideReaderArticle(range.commonAncestorContainer, articleEl)) {
      hideSelectionPill();
      return;
    }

    const text = range.toString().trim();
    if (!text || !/\p{L}/u.test(text)) {
      hideSelectionPill();
      return;
    }

    savedSelectionRange = range.cloneRange();
    revertTargetContainer = null;
    pillEl.dataset.mode = inFocus ? 'focus-selection' : 'selection';

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      const firstRect = range.getClientRects()[0];
      if (!firstRect) return;
      positionPillNearRect(firstRect);
      return;
    }
    positionPillNearRect(rect);
  };

  const scheduleSelectionCheck = (delay = 140): void => {
    if (pillTimer !== undefined) clearTimeout(pillTimer);
    pillTimer = setTimeout(updatePillFromSelection, delay);
  };

  document.addEventListener('selectionchange', () => scheduleSelectionCheck(180));
  document.addEventListener('mouseup', (e) => {
    if ((e.target as Element | null)?.closest('[data-reader-ui="1"]')) return;
    scheduleSelectionCheck(60);
  });
  document.addEventListener(
    'touchend',
    (e) => {
      if ((e.target as Element | null)?.closest('[data-reader-ui="1"]')) return;
      scheduleSelectionCheck(160);
    },
    { passive: true },
  );
  window.addEventListener(
    'scroll',
    () => {
      if (!pillEl.classList.contains('is-hidden')) {
        if (pillEl.dataset.mode === 'revert') hideSelectionPill();
        else scheduleSelectionCheck(80);
      }
    },
    { passive: true },
  );

  // --- Detector táctil de doble toque / triple toque y pulsación larga sobre traducciones ---
  let tapCount = 0;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let singleDoubleTimer: ReturnType<typeof setTimeout> | undefined;
  let longPressTimer: ReturnType<typeof setTimeout> | undefined;
  let touchMoved = false;

  const translateSentenceAt = async (x: number, y: number): Promise<void> => {
    const config = getConfig();
    if (!config.enabled) {
      showPageNotice('1409 está desactivado — actívalo en el botón 1409');
      return;
    }
    const sentenceRange = findSentenceRangeAtPoint(x, y, config.sourceLang);
    if (!sentenceRange || !sentenceRange.toString().trim()) {
      await translateWordAtPoint(x, y, config);
      return;
    }
    hideSelectionPill();
    await executeRangeTranslation(sentenceRange, config);
  };

  const translateWordAt = async (x: number, y: number): Promise<void> => {
    const config = getConfig();
    if (!config.enabled) {
      showPageNotice('1409 está desactivado — actívalo en el botón 1409');
      return;
    }
    hideSelectionPill();
    await translateWordAtPoint(x, y, config);
  };

  articleEl.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) {
        if (longPressTimer !== undefined) clearTimeout(longPressTimer);
        return;
      }
      touchMoved = false;
      const touch = e.touches[0]!;
      const target = e.target as HTMLElement | null;
      const existingContainer = target?.closest<HTMLElement>(CONTAINER_SELECTOR) ?? null;

      if (longPressTimer !== undefined) clearTimeout(longPressTimer);
      if (existingContainer) {
        longPressTimer = setTimeout(() => {
          if (touchMoved || !existingContainer.isConnected) return;
          revertTargetContainer = existingContainer;
          pillEl.dataset.mode = 'revert';
          positionPillNearRect(existingContainer.getBoundingClientRect());
        }, 520);
      }
    },
    { passive: true },
  );

  articleEl.addEventListener(
    'touchmove',
    () => {
      touchMoved = true;
      if (longPressTimer !== undefined) clearTimeout(longPressTimer);
    },
    { passive: true },
  );

  articleEl.addEventListener(
    'touchend',
    (e) => {
      if (longPressTimer !== undefined) clearTimeout(longPressTimer);
      if (touchMoved || e.changedTouches.length !== 1) return;

      const target = e.target as HTMLElement | null;
      if (!target || !isInsideReaderArticle(target, articleEl)) return;
      // Un toque sobre un contenedor ya traducido es flip normal de 1409 (salvo triple toque)
      const insideTranslated = !!target.closest(CONTAINER_SELECTOR);

      const touch = e.changedTouches[0]!;
      const now = Date.now();
      const dist = Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY);

      if (now - lastTapTime < 340 && dist < 34) {
        tapCount++;
      } else {
        tapCount = 1;
      }
      lastTapTime = now;
      lastTapX = touch.clientX;
      lastTapY = touch.clientY;

      if (tapCount === 2 && !insideTranslated) {
        e.preventDefault(); // Evita zoom de doble toque del navegador móvil
        const x = touch.clientX;
        const y = touch.clientY;
        if (singleDoubleTimer !== undefined) clearTimeout(singleDoubleTimer);
        singleDoubleTimer = setTimeout(() => {
          singleDoubleTimer = undefined;
          if (doubleTapMode === 'sentence') {
            void translateSentenceAt(x, y);
          } else {
            void translateWordAt(x, y);
          }
        }, 190);
      } else if (tapCount >= 3) {
        e.preventDefault();
        if (singleDoubleTimer !== undefined) {
          clearTimeout(singleDoubleTimer);
          singleDoubleTimer = undefined;
        }
        tapCount = 0;
        void translateSentenceAt(touch.clientX, touch.clientY);
      }
    },
    { passive: false },
  );

  // En escritorio también permitimos doble clic sin Alt cuando el usuario elige «2× Oración»
  // o cuando hace doble clic sin Alt en el lector (comodidad unificada móvil/PC)
  articleEl.addEventListener('dblclick', (e) => {
    if (e.altKey) return; // Alt+dblclick ya lo maneja nativamente 1409
    const target = e.target as HTMLElement | null;
    if (!target || !isInsideReaderArticle(target, articleEl)) return;
    if (target.closest(CONTAINER_SELECTOR)) return;

    if (doubleTapMode === 'sentence') {
      e.preventDefault();
      getSelection()?.removeAllRanges();
      void translateSentenceAt(e.clientX, e.clientY);
    } else if (window.matchMedia?.('(pointer: coarse)').matches) {
      e.preventDefault();
      void translateWordAt(e.clientX, e.clientY);
    }
  });

  // Acciones de la píldora flotante
  const resolveActiveRange = (): Range | null => {
    const live = selectedRange(getSelection());
    if (live && live.toString().trim()) return live.cloneRange();
    if (
      savedSelectionRange &&
      savedSelectionRange.startContainer.isConnected &&
      savedSelectionRange.endContainer.isConnected
    ) {
      return savedSelectionRange.cloneRange();
    }
    return null;
  };

  const translateCurrentSelection = async (): Promise<void> => {
    const range = resolveActiveRange();
    hideSelectionPill();
    if (!range) return;
    await executeRangeTranslation(range, getConfig());
  };

  const translateExpandedSentence = async (): Promise<void> => {
    const baseRange = resolveActiveRange();
    hideSelectionPill();
    if (!baseRange) return;
    const config = getConfig();
    const sentenceRange = expandRangeToSentence(baseRange, config.sourceLang) ?? baseRange;
    await executeRangeTranslation(sentenceRange, config);
  };

  const openFocusOnSelection = (): void => {
    const range = resolveActiveRange();
    hideSelectionPill();
    if (!range) return;
    const sel = getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    dispatchSyntheticShortcut('F', 'KeyF');
  };

  pillEl.addEventListener('pointerdown', (e) => {
    // Impide que tocar la píldora colapse la selección del navegador antes del click
    e.preventDefault();
  });

  pillEl.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('button[data-pill-action]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const action = btn.dataset.pillAction;
    if (action === 'translate') {
      void translateCurrentSelection();
    } else if (action === 'sentence') {
      void translateExpandedSentence();
    } else if (action === 'focus') {
      openFocusOnSelection();
    } else if (action === 'revert' && revertTargetContainer?.isConnected) {
      revertContainer(revertTargetContainer);
      hideSelectionPill();
    }
  });

  const setDoubleTapMode = (mode: DoubleTapMode): void => {
    doubleTapMode = mode;
    try {
      localStorage.setItem(DOUBLE_TAP_MODE_KEY, mode);
    } catch {
      // ignore
    }
    onDoubleTapModeChange?.(mode);
  };

  return {
    getDoubleTapMode: () => doubleTapMode,
    setDoubleTapMode,
    toggleDoubleTapMode: () => {
      const next: DoubleTapMode = doubleTapMode === 'word' ? 'sentence' : 'word';
      setDoubleTapMode(next);
      showPageNotice(
        next === 'sentence'
          ? 'Doble toque: Oración completa'
          : 'Doble toque: Palabra individual',
      );
      return next;
    },
    translateCurrentSelection,
    translateExpandedSentence,
    openFocusOnSelection,
    hideSelectionPill,
  };
}
