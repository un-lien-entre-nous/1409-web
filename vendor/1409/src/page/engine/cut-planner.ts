import { CONTAINER_SELECTOR } from '~/core/config';

import {
  activeContainers,
  notifyUserRevert,
  refreshSiblingSigs,
  touchLastUserAction,
} from '~/page/view/containers';
import { restoreHostText } from '~/page/view/host-preserve';

/**
 * Flujo "cut": un gesto de traducción aterrizando ESTRICTAMENTE DENTRO de un
 * contenedor fluid de frase que muestra el ORIGINAL (showing='front') no
 * debería destruir la traducción envolvente (cleanupRange revolvería los
 * fragmentos a texto original llano y se quedarían sin traducir). En vez de
 * eso el contenedor se CORTA alrededor de la selección: prefix/suffix se
 * vuelven segmentos independientes que se re-traducen por su cuenta, así el
 * texto circundante CONSERVA traducción y la selección consigue su propio
 * contenedor.
 */

export interface CutPlan {
  /** El contenedor fluid siendo cortado (mostrando el texto original). */
  container: HTMLElement;
  /** container.dataset.originalText — el texto sobre el que opera el corte. */
  original: string;
  /** Offsets de inicio/fin de la selección dentro de `original`. */
  start: number;
  end: number;
}

/**
 * Valida si `range` califica para el flujo cut y, si sí, captura el plan.
 * Requisitos TODOS:
 *  - acotado por UN text node cuyo ancestro contenedor más cercano es FLUID
 *    (los de palabra alojan una sola palabra: cortar dentro es mera
 *    re-traducción → flujo clásico);
 *  - el contenedor muestra el ORIGINAL ('front'): solo entonces los offsets
 *    del range mapean 1:1 sobre dataset.originalText;
 *  - el contenedor aloja exactamente ese text node (invariante fluid) y su
 *    contenido ES el original;
 *  - la selección no es vacía y NO es el texto entero (eso lo hace el flujo
 *    clásico sin corte).
 */
export function planCut(range: Range): CutPlan | null {
  const sc = range.startContainer;
  if (sc !== range.endContainer || sc.nodeType !== Node.TEXT_NODE) return null;
  const container = sc.parentElement?.closest<HTMLElement>(CONTAINER_SELECTOR) ?? null;
  if (!container || !container.classList.contains('ext-trans-fluid-container')) return null;
  if (container.dataset.showing !== 'front') return null;
  const original = container.dataset.originalText;
  if (original === undefined) return null;
  if (container.childNodes.length !== 1 || container.firstChild !== sc) return null;
  if (sc.textContent !== original) return null;
  const start = range.startOffset;
  const end = range.endOffset;
  if (end <= start) return null;
  if (original.slice(0, start).trim() === '' && original.slice(end).trim() === '') return null;
  return { container, original, start, end };
}

export interface CutSegments {
  /** Text nodes independientes para cada pieza del corte; null si un lado está vacío. */
  prefix: Text | null;
  selection: Text;
  suffix: Text | null;
}

/**
 * Reclama el text node anfitrión de un contenedor fluid front-showing: funde
 * la anatomía preservada de vuelta (el nodo ORIGINAL del framework recupera
 * su texto íntegro) y aísla el núcleo — el tramo que equivale EXACTAMENTE a
 * `original` — como nodo propio listo para partir. Sin anatomía (vía
 * clásica), crea el nodo fresco como siempre.
 */
function reclaimCoreNode(container: HTMLElement, original: string): Text {
  const reclaimed = restoreHostText(container, { force: true });
  if (reclaimed.kind !== 'wrote') {
    const fresh = document.createTextNode(original);
    container.replaceWith(fresh); // no-op si el reclaim ya soltó el contenedor
    return fresh;
  }
  const host = reclaimed.node;
  let core: Text = reclaimed.coreStart > 0 ? host.splitText(reclaimed.coreStart) : host;
  if (core.data.length > original.length) core.splitText(original.length);
  if (core.data !== original) {
    const fresh = document.createTextNode(original);
    core.replaceWith(fresh);
    return fresh;
  }
  return core;
}

/**
 * Ejecuta la mitad DOM del corte: reclama el nodo anfitrión (o crea uno
 * fresco en la vía clásica) y lo parte en los offsets de la selección, así
 * prefix/selection/suffix se vuelven INDEPENDIENTES — mutar uno nunca
 * invalida los ranges de los demás. Sincrónico a propósito: el llamador
 * envuelve cada pieza en un loading span dentro de la misma tarea.
 */
export function restoreAndSplit(plan: CutPlan): CutSegments {
  touchLastUserAction();
  notifyUserRevert(plan.container);
  const scope = plan.container.parentElement;
  const full = reclaimCoreNode(plan.container, plan.original);
  activeContainers.delete(plan.container);
  if (full.parentElement) refreshSiblingSigs(full.parentElement);
  else if (scope) refreshSiblingSigs(scope);

  const selection = full.splitText(plan.start);
  const suffix = selection.splitText(plan.end - plan.start);
  return {
    prefix: plan.start > 0 ? full : null,
    selection,
    suffix: plan.end < plan.original.length ? suffix : null,
  };
}

const LETTER_RE = /\p{L}/u;

/**
 * True cuando el range del gesto empieza dentro de un contenedor que muestra
 * la TRADUCCIÓN ('back'): el texto visible ya está en el idioma destino, así
 * no hay nada que traducir — y las rutas clásicas destruirían la traducción
 * envolvente antes de descubrirlo. Los llamadores abortan sin tocar nada
 * (también cubre landings a mitad de flip: el usuario re-gesticula al asentar).
 */
export function startsInsideBackContainer(range: Range): boolean {
  const sc = range.startContainer;
  const el = sc.nodeType === Node.ELEMENT_NODE ? (sc as Element) : sc.parentElement;
  const host = el?.closest<HTMLElement>(CONTAINER_SELECTOR) ?? null;
  return host?.dataset.showing === 'back';
}

/**
 * True cuando el range del gesto TOCA un loading span propio (inicio o fin
 * dentro): la palabra YA está en vuelo hacia el proveedor. Re-envolverla
 * anidaría spans y pondría dos anatomías a luchar por el mismo linaje
 * (corrupción en ráfagas rápidas); el segundo clic se ignora con aviso —
 * la primera request ya trabaja.
 */
export function startsInsideLoading(range: Range): boolean {
  const inside = (node: Node): boolean => {
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    return !!el?.closest('.ext-trans-loading');
  };
  return inside(range.startContainer) || inside(range.endContainer);
}

/**
 * Parte un contenedor fluid front-showing en un offset de texto: reclama el
 * nodo anfitrión (o crea uno fresco en la vía clásica) y lo corta en dos —
 * la parte FUERA de la frontera de selección puede re-traducirse por su
 * cuenta.
 */
export function splitContainerAtOffset(
  container: HTMLElement,
  cutOffset: number,
): { prefix: Text | null; suffix: Text | null } {
  const original = container.dataset.originalText ?? '';
  touchLastUserAction();
  notifyUserRevert(container);
  const scope = container.parentElement;
  const full = reclaimCoreNode(container, original);
  activeContainers.delete(container);
  if (full.parentElement) refreshSiblingSigs(full.parentElement);
  else if (scope) refreshSiblingSigs(scope);
  const suffix = full.splitText(cutOffset);
  return {
    prefix: cutOffset > 0 ? full : null,
    suffix: cutOffset < original.length ? suffix : null,
  };
}

export interface EdgeFragment {
  range: Range;
  text: string;
}

export interface EdgeFragments {
  /** Resto del contenedor donde la selección EMPIEZA (texto anterior). */
  before: EdgeFragment | null;
  /** Resto del contenedor donde la selección TERMINA (texto posterior). */
  after: EdgeFragment | null;
}

/**
 * Corte de bordes para selección: cuando una frontera aterriza DENTRO de un
 * contenedor fluid front-showing, ese contenedor queda solo PARCIALMENTE
 * cubierto — revertirlo entero tiraría la traducción del resto no
 * seleccionado. En cambio se corta en la frontera: la parte de dentro se une
 * a la selección, la de fuera se devuelve aquí como fragmento para
 * re-traducir como segmento propio.
 *
 * Contenedores totalmente cubiertos, back-showing y no-fluid los absorbe
 * cleanupRange por la vía clásica. Los planes se recolectan ANTES de cualquier
 * corte (el ajuste de boundary-point del spec tras un split no debe corromper
 * la detección del otro borde). A lo sumo un fragmento por frontera.
 */
export function cutEdgeContainers(range: Range): EdgeFragments {
  const result: EdgeFragments = { before: null, after: null };
  const doc = range.commonAncestorContainer.ownerDocument;
  if (!doc) return result;

  type EdgePlan = { container: HTMLElement; cutOffset: number; keepPrefix: boolean };
  const plans: EdgePlan[] = [];
  const tree = range.commonAncestorContainer.getRootNode();
  const scope = tree instanceof ShadowRoot ? tree : doc;
  scope.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR).forEach((el) => {
    if (!range.intersectsNode(el)) return;
    if (range.comparePoint(el, 0) === 0 && range.comparePoint(el, el.childNodes.length) === 0) {
      return; // totalmente cubierto: el texto entero se une a la selección
    }
    if (!el.classList.contains('ext-trans-fluid-container') || el.dataset.showing !== 'front') {
      return;
    }
    const original = el.dataset.originalText;
    if (original === undefined) return;
    if (el.childNodes.length !== 1 || el.firstChild?.nodeType !== Node.TEXT_NODE) return;
    const textNode = el.firstChild as Text;
    if (range.startContainer === textNode && range.startOffset > 0) {
      plans.push({ container: el, cutOffset: range.startOffset, keepPrefix: true });
    } else if (range.endContainer === textNode && range.endOffset < original.length) {
      plans.push({ container: el, cutOffset: range.endOffset, keepPrefix: false });
    }
    // Frontera exactamente en el borde del contenedor: cubierto en la práctica.
  });

  for (const plan of plans) {
    const { prefix, suffix } = splitContainerAtOffset(plan.container, plan.cutOffset);
    const outside = plan.keepPrefix ? prefix : suffix;
    if (!outside || !LETTER_RE.test(outside.textContent ?? '')) continue;
    const r = document.createRange();
    r.setStart(outside, 0);
    r.setEnd(outside, outside.length);
    const fragment = { range: r, text: outside.textContent ?? '' };
    if (plan.keepPrefix) result.before = fragment;
    else result.after = fragment;
  }
  return result;
}
