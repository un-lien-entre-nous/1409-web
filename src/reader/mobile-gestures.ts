/**
 * mobile-gestures.ts — Capa ergonómica táctil y de selección rápida que conecta
 * los gestos de iPhone / Android y escritorio a los motores de 1409 con cero
 * disparos duplicados:
 *
 *  1. Doble toque instantáneo (sin retrasos artificiales de triple-tap):
 *     - Modo «Palabra»: traduce ÚNICAMENTE la ocurrencia tocada (`translateWordAtPoint`).
 *     - Modo «Oración»: traduce la ORACIÓN COMPLETA bajo el dedo (`doTranslateSelection`).
 *     - Bloqueo cruzado touch ↔ dblclick para que un doble toque jamás dispare
 *       una segunda traducción sobre otra ocurrencia repetida de la misma palabra.
 *  2. Píldora flotante al seleccionar texto (1 palabra, frase, oración o párrafos):
 *     - «Traducir»: traduce exactamente la ocurrencia/rango seleccionado.
 *     - «Oración»: expande la selección a la oración completa y la traduce.
 *     - «Foco»: abre `Texto en foco` con controles táctiles superiores.
 *  3. Pulsación larga sobre una traducción activa: muestra «↺ Revertir».
 */

import { CONTAINER_SELECTOR } from '~/core/config';
import { WORD_RE } from '~/core/languages';
import { shouldRouteAsPhrase } from '~/core/text';
import type { AppConfig } from '~/core/domain';

import { planCut, startsInsideBackContainer, startsInsideLoading } from '~/page/engine/cut-planner';
import { doTranslateCut } from '~/page/engine/cut-flow';
import { doTranslate } from '~/page/engine/interactive-pipeline';
import { doTranslateSelection } from '~/page/engine/selection-flow';
import { translateWordAtPoint } from '~/page/gestures/word-gesture';
import { revertContainer, setAllContainersFace } from '~/page/view/containers';
import {
  cleanupRange,
  extractContext,
  findTextInBlock,
  getBlockParent,
  normalizeRange,
  siteCharOffsetWithin,
} from '~/page/view/dom-utils';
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

/**
 * Si una frontera de selección cae a mitad de un contenedor de PALABRA ya
 * traducido (`.ext-trans-container`), la ajusta para cubrir el contenedor
 * entero; así `extractCleanSelectionText` recupera el original limpio en vez de
 * abortar por desajuste entre el texto traducido y el original.
 */
export function snapRangeAroundWordContainers(rawRange: Range): Range {
  const range = rawRange.cloneRange();
  const startEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  const startWordHost = startEl?.closest<HTMLElement>('.ext-trans-container') ?? null;

  const endEl =
    range.endContainer.nodeType === Node.ELEMENT_NODE
      ? (range.endContainer as Element)
      : range.endContainer.parentElement;
  const endWordHost = endEl?.closest<HTMLElement>('.ext-trans-container') ?? null;

  // Si ambos extremos viven dentro del MISMO contenedor de palabra, no expandir a frase
  if (startWordHost && startWordHost === endWordHost) {
    return range;
  }
  if (startWordHost && startWordHost.parentNode) {
    range.setStartBefore(startWordHost);
  }
  if (endWordHost && endWordHost.parentNode) {
    range.setEndAfter(endWordHost);
  }
  return range;
}

/** Ejecuta de forma segura y con anclaje de offset exacto la traducción de un Range. */
export async function executeRangeTranslation(rawRange: Range, config: AppConfig): Promise<void> {
  if (!config.enabled) {
    showPageNotice('1409 está desactivado — actívalo en el botón 1409');
    return;
  }

  if (startsInsideLoading(rawRange)) {
    showPageNotice('Traducción en curso…');
    return;
  }

  const snapped = snapRangeAroundWordContainers(rawRange);
  const text = snapped.toString().trim();
  if (!text) return;

  const range = normalizeRange(snapped);

  if (WORD_RE.test(text) && !shouldRouteAsPhrase(text)) {
    const cut = planCut(range);
    if (cut) {
      getSelection()?.removeAllRanges();
      await doTranslateCut(cut, config, 'word');
      return;
    }
    if (startsInsideBackContainer(range)) {
      showPageNotice('Toca la palabra traducida para alternar al original');
      return;
    }
    const root = getBlockParent(range.commonAncestorContainer);
    const afterOffset = siteCharOffsetWithin(root, range.startContainer, range.startOffset);
    const touched = cleanupRange(range);
    const cleanRange = touched ? findTextInBlock(root, text, afterOffset) : range;
    getSelection()?.removeAllRanges();
    if (!cleanRange || !cleanRange.toString().trim()) return;
    const cleanWord = cleanRange.toString().trim();
    await doTranslate(
      cleanRange,
      cleanWord,
      extractContext(cleanRange, cleanWord),
      config,
      afterOffset,
    );
    return;
  }

  if (
    startsInsideBackContainer(range) &&
    range.startContainer.parentElement?.closest(CONTAINER_SELECTOR) ===
      range.endContainer.parentElement?.closest(CONTAINER_SELECTOR)
  ) {
    showPageNotice('Toca la oración traducida para alternar al original');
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

function installFocusModalTouchToolbar(): void {
  const attachToolbar = (dialog: HTMLDialogElement): void => {
    if (dialog.querySelector('[data-reader-focus-bar="1"]')) return;
    const bar = document.createElement('div');
    bar.dataset.readerFocusBar = '1';
    bar.dataset.ctKeepOriginal = '1';
    bar.className = 'reader-focus-touchbar';
    bar.innerHTML = `
      <button type="button" data-f-act="translate">Traducir</button>
      <button type="button" data-f-act="orig">Original</button>
      <button type="button" data-f-act="trad">Traducido</button>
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
          new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            bubbles: true,
            cancelable: true,
          }),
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

  // Bloqueos anti-doble-disparo entre eventos táctiles y dblclick sintético del navegador
  let lastTouchInteractionAt = 0;
  let lastDispatchedGestureAt = 0;

  installFocusModalTouchToolbar();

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
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    pillEl.classList.remove('is-hidden');

    const pillRect = pillEl.getBoundingClientRect();
    const pw = Math.min(pillRect.width || 244, vw - 16);
    const ph = pillRect.height || 42;

    // En iOS Safari el menú nativo (Copiar/Buscar) sale ARRIBA de la selección;
    // colocar nuestra píldora DEBAJO evita colisiones, incluso a 125% de zoom (331px).
    const safeBottomReserve = 78;
    const preferBelow = rect.bottom + ph + 14 < vh - safeBottomReserve;
    const top = preferBelow
      ? Math.min(vh - ph - safeBottomReserve, rect.bottom + 10)
      : Math.max(60, rect.top - ph - 10);
    const centerX = rect.left + rect.width / 2;
    const left = Math.max(8, Math.min(vw - pw - 8, centerX - pw / 2));

    pillEl.style.top = `${Math.round(top)}px`;
    pillEl.style.left = `${Math.round(left)}px`;
  };

  const updatePillFromSelection = (): void => {
    // Si acabamos de disparar una traducción por doble toque, no abrir píldora residual
    if (Date.now() - lastDispatchedGestureAt < 380) {
      hideSelectionPill();
      return;
    }

    const sel = getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (pillEl.dataset.mode !== 'revert') {
        hideSelectionPill();
      }
      return;
    }

    const range = selectedRange(sel);
    if (!range || startsInsideLoading(range)) {
      hideSelectionPill();
      return;
    }

    const ancEl =
      range.commonAncestorContainer instanceof Element
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    const inFocus = !!ancEl?.closest('[data-ct-focus]');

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

  const scheduleSelectionCheck = (delay = 120): void => {
    if (pillTimer !== undefined) clearTimeout(pillTimer);
    pillTimer = setTimeout(updatePillFromSelection, delay);
  };

  document.addEventListener('selectionchange', () => scheduleSelectionCheck(160));
  document.addEventListener('mouseup', (e) => {
    if (Date.now() - lastTouchInteractionAt < 600) return;
    if ((e.target as Element | null)?.closest('[data-reader-ui="1"]')) return;
    scheduleSelectionCheck(50);
  });
  document.addEventListener(
    'touchend',
    (e) => {
      if ((e.target as Element | null)?.closest('[data-reader-ui="1"]')) return;
      scheduleSelectionCheck(150);
    },
    { passive: true },
  );
  window.addEventListener(
    'scroll',
    () => {
      if (!pillEl.classList.contains('is-hidden')) {
        if (pillEl.dataset.mode === 'revert') hideSelectionPill();
        else scheduleSelectionCheck(70);
      }
    },
    { passive: true },
  );

  let tapCount = 0;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let longPressTimer: ReturnType<typeof setTimeout> | undefined;
  let touchMoved = false;

  const acquireGestureSlot = (): boolean => {
    const now = Date.now();
    if (now - lastDispatchedGestureAt < 280) return false;
    lastDispatchedGestureAt = now;
    return true;
  };

  const translateSentenceAt = async (x: number, y: number): Promise<void> => {
    const config = getConfig();
    if (!config.enabled) {
      showPageNotice('1409 está desactivado — actívalo en el botón 1409');
      return;
    }
    if (!acquireGestureSlot()) return;
    hideSelectionPill();
    const sentenceRange = findSentenceRangeAtPoint(x, y, config.sourceLang);
    if (!sentenceRange || !sentenceRange.toString().trim()) {
      await translateWordAtPoint(x, y, config);
      return;
    }
    await executeRangeTranslation(sentenceRange, config);
  };

  const translateWordAt = async (x: number, y: number): Promise<void> => {
    const config = getConfig();
    if (!config.enabled) {
      showPageNotice('1409 está desactivado — actívalo en el botón 1409');
      return;
    }
    if (!acquireGestureSlot()) return;
    hideSelectionPill();
    await translateWordAtPoint(x, y, config);
  };

  articleEl.addEventListener(
    'touchstart',
    (e) => {
      lastTouchInteractionAt = Date.now();
      if (e.touches.length !== 1) {
        if (longPressTimer !== undefined) clearTimeout(longPressTimer);
        return;
      }
      touchMoved = false;
      const target = e.target as HTMLElement | null;
      const existingContainer = target?.closest<HTMLElement>(CONTAINER_SELECTOR) ?? null;

      if (longPressTimer !== undefined) clearTimeout(longPressTimer);
      if (existingContainer) {
        longPressTimer = setTimeout(() => {
          if (touchMoved || !existingContainer.isConnected) return;
          revertTargetContainer = existingContainer;
          pillEl.dataset.mode = 'revert';
          positionPillNearRect(existingContainer.getBoundingClientRect());
        }, 480);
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
      lastTouchInteractionAt = Date.now();
      if (longPressTimer !== undefined) clearTimeout(longPressTimer);
      if (touchMoved || e.changedTouches.length !== 1) return;

      const target = e.target as HTMLElement | null;
      if (!target || !isInsideReaderArticle(target, articleEl)) return;

      const insideTranslated = !!target.closest(`${CONTAINER_SELECTOR}, .ext-trans-loading`);
      if (insideTranslated) {
        tapCount = 0;
        if (pillEl.dataset.mode !== 'revert') hideSelectionPill();
        return;
      }

      const touch = e.changedTouches[0]!;
      const now = Date.now();
      const dist = Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY);

      if (now - lastTapTime < 320 && dist < 32) {
        tapCount++;
      } else {
        tapCount = 1;
      }
      lastTapTime = now;
      lastTapX = touch.clientX;
      lastTapY = touch.clientY;

      if (tapCount === 2) {
        tapCount = 0;
        e.preventDefault(); // Suprime zoom y dblclick sintético del navegador móvil
        if (doubleTapMode === 'sentence') {
          void translateSentenceAt(touch.clientX, touch.clientY);
        } else {
          void translateWordAt(touch.clientX, touch.clientY);
        }
      }
    },
    { passive: false },
  );

  // Doble clic con ratón real (ignorado si proviene de un toque táctil reciente)
  articleEl.addEventListener('dblclick', (e) => {
    if (Date.now() - lastTouchInteractionAt < 650) {
      e.preventDefault();
      return;
    }
    if (e.altKey) return; // Alt+dblclick ya lo ejecuta orchestrator.ts de 1409
    const target = e.target as HTMLElement | null;
    if (!target || !isInsideReaderArticle(target, articleEl)) return;
    if (target.closest(`${CONTAINER_SELECTOR}, .ext-trans-loading`)) return;

    if (doubleTapMode === 'sentence') {
      e.preventDefault();
      getSelection()?.removeAllRanges();
      void translateSentenceAt(e.clientX, e.clientY);
    }
  });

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
    lastDispatchedGestureAt = Date.now();
    await executeRangeTranslation(range, getConfig());
  };

  const translateExpandedSentence = async (): Promise<void> => {
    const baseRange = resolveActiveRange();
    hideSelectionPill();
    if (!baseRange) return;
    lastDispatchedGestureAt = Date.now();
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
          ? 'Doble toque → Oración completa'
          : 'Doble toque → Palabra',
      );
      return next;
    },
    translateCurrentSelection,
    translateExpandedSentence,
    openFocusOnSelection,
    hideSelectionPill,
  };
}
