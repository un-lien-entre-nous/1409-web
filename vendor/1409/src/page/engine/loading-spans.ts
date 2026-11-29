import {
  beginBatchInjection,
  endBatchInjection,
  injectPhraseFluid,
  refreshSiblingSigs,
  touchLastUserAction,
} from '~/page/view/containers';
import {
  isPreservedHostNode,
  preserveHostInsert,
  restoreHostText,
  supersedeOverlapping,
} from '~/page/view/host-preserve';
import { getBlockParent, findTextInBlock, rescueRootFor } from '~/page/view/dom-utils';
import { trackInjection } from '~/page/resilience/self-healing';
import { ensureShadowStyles, shadowRootOf } from '~/page/view/roots';

/**
 * Loading spans pulsantes (.ext-trans-loading): el marcador in-situ de
 * "traduciendo" compartido por page-runner, cut-flow y los flujos de palabra.
 * Un span muestra el texto ORIGINAL en su sitio mientras la request vuela;
 * el settle posterior lo intercambia por la traducción o por el original.
 *
 * El wrap PRESERVA el text node anfitrión (view/host-preserve.ts): el nodo
 * del framework se deja vivo y en blanco — si el sitio actualiza sus datos
 * con la request en vuelo, su escritura renderiza como siempre.
 */

export interface LoadingSegment {
  range: Range;
  text: string;
}

/** Envuelve `range` en un span pulsante; null si el range no admite la mutación. */
function wrapRangeWithLoading(range: Range, text: string): HTMLElement | null {
  const el = document.createElement('span');
  el.className = 'ext-trans-loading';
  el.textContent = text;
  try {
    if (!preserveHostInsert(range, el)) {
      supersedeOverlapping(range);
      range.deleteContents();
      range.insertNode(el);
    }
    const root = shadowRootOf(el);
    if (root) ensureShadowStyles(root);
  } catch {
    return null;
  }
  return el;
}

/** Envuelve un segmento pendiente en su span pulsante ANTES de la request. */
export function showLoadingSpan(range: Range, text: string): HTMLElement | null {
  touchLastUserAction();
  const el = wrapRangeWithLoading(range, text);
  if (el?.parentElement) refreshSiblingSigs(el.parentElement);
  return el;
}

/**
 * Envuelve cada segmento pendiente en su span pulsante en UN lote atómico
 * (una sola re-baseline de firmas al final); null donde un segmento no pudo
 * envolverse — su original queda intacto.
 */
export function wrapSegmentsWithLoading(
  segments: LoadingSegment[],
): (HTMLElement | null)[] {
  touchLastUserAction();
  beginBatchInjection();
  const els: (HTMLElement | null)[] = [];
  try {
    for (const seg of segments) {
      if (!seg.range.startContainer.isConnected || !seg.range.endContainer.isConnected) {
        els.push(null);
        continue;
      }
      const el = wrapRangeWithLoading(seg.range, seg.text);
      // Registrar el alcance aunque el wrap no toque contenedores: el split
      // del nodo anfitrión cambia el texto que los hermanos ven (origen
      // propio), y el cierre del lote debe re-baselinearlos.
      if (el?.parentElement) refreshSiblingSigs(el.parentElement);
      els.push(el);
    }
  } finally {
    endBatchInjection();
  }
  return els;
}

/** Reemplaza cada loading span aún conectado por su texto original. */
export function unwrapLoadingSpans(loadingEls: (HTMLElement | null)[], rawTexts: string[]): void {
  touchLastUserAction();
  beginBatchInjection();
  try {
    loadingEls.forEach((el, i) => {
      if (!el) return;
      const scope = el.parentElement;
      const restored = restoreHostText(el);
      if ((restored.kind === 'absent' || restored.kind === 'dead') && el.isConnected) {
        el.replaceWith(document.createTextNode(rawTexts[i]!));
      }
      if (scope) refreshSiblingSigs(scope);
    });
  } finally {
    endBatchInjection();
  }
}

/**
 * Intercambia un loading span por la traducción inyectada sobre el MISMO
 * nodo anfitrión que el wrap preservó (identidad del framework intacta de
 * punta a punta). Las raíces de rescate se capturan ANTES del intercambio
 * (el loading aún vive en el bloque vivo). Devuelve el contenedor creado
 * (null si no hubo dónde inyectar): el flujo cut lo usa para dejar los
 * fragmentos mostrando el original.
 */
export function injectFromLoadingSpan(el: HTMLElement, original: string, translated: string): HTMLElement | null {
  const block = getBlockParent(el);
  const restored = restoreHostText(el);
  let range: Range | null = null;

  if (restored.kind === 'wrote') {
    range = document.createRange();
    range.setStart(restored.node, restored.start);
    range.setEnd(restored.node, restored.end);
  } else if (restored.kind === 'site' && restored.node.data.slice(restored.start, restored.end) === original) {
    range = document.createRange();
    range.setStart(restored.node, restored.start);
    range.setEnd(restored.node, restored.end);
  } else if (el.isConnected) {
    const textNode = document.createTextNode(original);
    el.replaceWith(textNode);
    range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, original.length);
  } else {
    range = findTextInBlock(block, original);
    // Región con dueño vivo: la nueva inyección duplicaría la cobertura.
    if (
      range &&
      (isPreservedHostNode(range.startContainer) || isPreservedHostNode(range.endContainer))
    ) {
      range = null;
    }
  }

  if (!range) {
    // ÚLTIMA RED anti-pérdida: sin aterrizaje vivo, el original vuelve como
    // texto plano — no traducida JAMÁS significa borrada.
    if (el.isConnected) el.replaceWith(document.createTextNode(original));
    return null;
  }
  const container = injectPhraseFluid(range, translated, original);
  trackInjection(container, block, rescueRootFor(block));
  return container;
}
