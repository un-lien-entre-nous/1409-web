import { refreshSiblingSigs } from '~/page/view/containers';
import { isPreservedHostNode, restoreHostText, type HostRestore } from '~/page/view/host-preserve';
import { findTextInBlock } from '~/page/view/dom-utils';
import { trackInjection } from '~/page/resilience/self-healing';
import { isDiscardedFocus } from '~/page/focus/lifetime';

/**
 * Asienta una traducción interactiva cuyo loading span se insertó antes de
 * salir la request (flujos palabra/frase/batch).
 *
 * Span aún CONECTADO (el caso normal): restituye el texto original EN el
 * nodo anfitrión que el wrap preservó (la referencia del framework sobrevive
 * de punta a punta) y, si hay `inject`, corre la inyección sobre ese MISMO
 * nodo. Si el framework ya escribió contenido fresco con la request en
 * vuelo, se inyecta sin pisarlo; si el contenido ya no coincide, cae a la
 * re-localización. Sin anatomía (range multi-nodo), vía clásica con nodo
 * fresco.
 *
 * Span DETACHADO: el sitio re-renderizó el bloque con la request en vuelo —
 * la copia fresca del sitio ya muestra el texto original, así no hay nada que
 * restaurar; si hay `inject`, se re-localiza el texto original en el DOM VIVO
 * (el bloque superviviente; si no, la raíz de rescate capturada en el gesto)
 * y se inyecta ahí. Texto también desaparecido (navegación real): aviso y
 * drop — jamás inyectar en un árbol detachado ni en una página que siguió.
 */
export function settleInteractiveTranslation(
  loadingEl: HTMLElement,
  originalText: string,
  blockRoot: Node,
  rescueRoot: Node | null,
  inject: ((range: Range) => HTMLElement) | null,
  afterOffset?: number,
): HTMLElement | null {
  if (isDiscardedFocus(blockRoot)) return null;
  if (loadingEl.isConnected) {
    const restored = restoreHostText(loadingEl);
    const usable: Extract<HostRestore, { node: Text }> | null =
      restored.kind === 'wrote' ||
      (restored.kind === 'site' && restored.node.data.slice(restored.start, restored.end) === originalText)
        ? restored
        : null;

    if (usable) {
      if (usable.node.parentElement) refreshSiblingSigs(usable.node.parentElement);
      if (inject) {
        const r = document.createRange();
        r.setStart(usable.node, usable.start);
        r.setEnd(usable.node, usable.end);
        const el = inject(r);
        trackInjection(el, blockRoot, rescueRoot, afterOffset);
        return el;
      }
      return null;
    }

    if (restored.kind === 'absent') {
      const scope = loadingEl.parentElement;
      const textNode = document.createTextNode(originalText);
      loadingEl.replaceWith(textNode);
      if (scope) refreshSiblingSigs(scope);
      if (inject) {
        const r = document.createRange();
        r.setStart(textNode, 0);
        r.setEnd(textNode, originalText.length);
        const el = inject(r);
        trackInjection(el, blockRoot, rescueRoot, afterOffset);
        return el;
      }
      return null;
    }
    if (restored.kind === 'dead') {
      // El span NO se elimina aquí: aún sostiene la palabra. Si la
      // re-localización de abajo falla, materializarla es la última red —
      // eliminarlo antes sería perder la única copia (palabra borrada).
    }
    // 'site' con contenido distinto: el sitio re-renderizó — re-localizar abajo.
  }

  if (!inject) {
    // Request fallida sobre host muerto: el original vuelve como texto —
    // jamás un loading span huérfano pulsando eternamente ni palabra perdida.
    if (loadingEl.isConnected) {
      loadingEl.replaceWith(document.createTextNode(loadingEl.textContent ?? ''));
    }
    return null; // request fallida + re-render: la copia del sitio ya es el original
  }
  const root = blockRoot.isConnected
    ? blockRoot
    : rescueRoot && rescueRoot.isConnected
      ? rescueRoot
      : null;
  if (!root) {
    console.warn(
      '[1409] translation dropped: the site re-rendered the block mid-flight and no live host survived —',
      originalText.slice(0, 60),
    );
    return null;
  }
  const live = findTextInBlock(root, originalText, afterOffset);
  if (!live) {
    // ÚLTIMA RED anti-pérdida: sin aterrizaje vivo, el original vuelve como
    // texto plano — no traducida JAMÁS significa borrada.
    if (loadingEl.isConnected) {
      loadingEl.replaceWith(document.createTextNode(loadingEl.textContent ?? ''));
    }
    console.warn(
      '[1409] translation dropped: original text not found after the site re-rendered the block mid-flight —',
      originalText.slice(0, 60),
    );
    return null;
  }
  // Texto re-localizado bajo gestión de otro contenedor vivo: la región ya
  // tiene dueño — inyectar encima duplicaría la cobertura. El dueño sostiene
  // el texto (dataset): el span puede retirarse sin pérdida.
  if (isPreservedHostNode(live.startContainer) || isPreservedHostNode(live.endContainer)) {
    loadingEl.remove();
    return null;
  }
  const el = inject(live);
  trackInjection(el, blockRoot, rescueRoot, afterOffset);
  // La palabra quedó cubierta por el contenedor recién inyectado: un loading
  // huérfano (su root murió con un restore vecino) se RETIRA — sin esto queda
  // pegado eternamente junto a otros contenedores (parásito del video 3).
  if (loadingEl.isConnected) loadingEl.remove();
  return el;
}
