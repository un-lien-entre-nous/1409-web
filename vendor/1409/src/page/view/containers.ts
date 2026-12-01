/**
 * Ciclo de vida de los contenedores de traducción en la página:
 *
 *  - INYECCIÓN: palabra (nace mostrando el original y hace flip a la
 *    traducción) y frase "fluid" (nace mostrando la traducción, el whitespace
 *    original queda como text nodes hermanos fuera del span). Dentro de un
 *    shadow root abierto se instala además la hoja mínima de estilos
 *    (las custom properties cruzan la frontera por herencia).
 *  - FLIP: un click alterna original ↔ traducción con fundido.
 *  - REVERSIÓN: cuando existe anatomía preservada (view/host-preserve.ts) el
 *    original se re-escribe EN EL MISMO text node anfitrión que el framework
 *    mantiene referenciado — la siguiente actualización de datos del sitio
 *    renderiza donde siempre renderizó. Sin anatomía (ranges multi-nodo), el
 *    contenedor se reemplaza por un text node con su original y el padre se
 *    NORMALIZA — el sitio recupera UN text node íntegro.
 *  - FIRMAS DE HERMANOS (siblingSig): baseline sincrónica tras cada mutación
 *    propia; el vigía de mutaciones compara contra ella para distinguir
 *    re-renders DEL SITIO de nuestro propio trabajo (origin-aware).
 *
 * El set `activeContainers` es de LECTURA externa (vigía de mutaciones);
 * solo este módulo lo muta mediante sus funciones.
 */

import {
  preserveHostInsert,
  restoreHostText,
  setSupersedeHook,
  supersedeOverlapping,
} from './host-preserve';
import { ensureShadowStyles, shadowRootOf } from './roots';

// ---------------------------------------------------------------------------
// Reloj de acción de usuario (ventana de gracia del vigía de mutaciones)
// ---------------------------------------------------------------------------

let lastUserAction = 0;

export function getLastUserAction(): number {
  return lastUserAction;
}

export function touchLastUserAction(): void {
  lastUserAction = Date.now();
}

// ---------------------------------------------------------------------------
// Registro de contenedores vivos
// ---------------------------------------------------------------------------

/** Contenedores de traducción vivos (conectados o recién nacidos). */
export const activeContainers = new Set<HTMLElement>();

// Suplantación (host-preserve): un contenedor cuya región queda cubierta por
// una inyección nueva se suelta SIN escribir — salir de la población activa
// es responsabilidad de este módulo.
setSupersedeHook((el) => {
  activeContainers.delete(el);
  userRevertHook?.(el);
});

let userRevertHook: ((container: HTMLElement) => void) | null = null;

/** Registra un callback al revertir explícitamente una traducción (sin ciclos). */
export function setUserRevertHook(fn: ((container: HTMLElement) => void) | null): void {
  userRevertHook = fn;
}

/** Notifica a la capa de memoria que el usuario retiró o reemplazó este contenedor. */
export function notifyUserRevert(container: HTMLElement): void {
  userRevertHook?.(container);
}

const CONTAINER_WORD_CLASS = 'ext-trans-container';
const CONTAINER_FLUID_CLASS = 'ext-trans-fluid-container';
const FLIPPED_WORD_CLASS = 'ext-trans-flipped';
const FLIPPED_FLUID_CLASS = 'ext-trans-fluid-flipped';

// ---------------------------------------------------------------------------
// Firmas de hermanos (origin-aware) con lotes atómicos
// ---------------------------------------------------------------------------

let batchDepth = 0;
/** Alcances acumulados de las mutaciones propias dentro del lote abierto. */
let batchScopes: Set<Element> | null = null;

/** Inicia un lote: refreshSiblingSigs acumula alcances hasta endBatchInjection. */
export function beginBatchInjection(): void {
  if (batchDepth === 0) batchScopes = new Set();
  batchDepth++;
}

/** Cierra el lote; el último cierre anidado refresca firmas exactamente una vez. */
export function endBatchInjection(): void {
  if (batchDepth === 0) return;
  batchDepth--;
  if (batchDepth === 0) {
    const scopes = batchScopes;
    batchScopes = null;
    refreshSiblingSigs(scopes ? [...scopes] : undefined);
  }
}

/** Concatenación del texto de TODOS los hermanos del contenedor (excluido él). */
function siblingSignature(el: HTMLElement): string {
  const parent = el.parentElement;
  if (!parent) return '';
  let sig = '';
  for (const child of parent.childNodes) {
    if (child !== el) sig += child.textContent || '';
  }
  return sig;
}

/**
 * Re-baselinea la firma de los contenedores activos y conectados, SINCRÓNICA-
 * MENTE tras una mutación propia. MutationObserver corre asíncrono: al llegar,
 * la firma ya refleja el nuevo layout y no revierte por error.
 *
 * ALCANCE (anti-lavado): se re-baselinean SOLO los contenedores cuya firma
 * pudo cambiar por la mutación propia — y esa no es solo su padre directo:
 * mutar dentro de un elemento cambia su textContent, y el texto de un
 * hermano-elemento (un <a> de la selección, un <b>) forma parte de la firma
 * de cualquier contenedor colgado de un ANCESTRO. Por eso cada alcance se
 * expande a su CADENA DE ANCESTROS: el elemento y todos sus padres. Un
 * refresh global LAVARÍA las firmas rancias de contenedores cuyo entorno
 * mutó EL SITIO (la expansión "Mostrar más" de X) y el vigía jamás los
 * soltaría — la duplicación persistente; un refresh de padre-único dejaría
 * rancias por causa PROPIA las firmas de los tíos, y el vigía REVERTIRÍA
 * traducciones recién creadas (la selección de Wikipedia con links).
 * Dentro de un lote, los alcances se acumulan y el último cierre aplica
 * la unión expandida.
 */
export function refreshSiblingSigs(scope?: Element | Element[]): void {
  const scopes = scope === undefined ? null : Array.isArray(scope) ? scope : [scope];
  if (batchDepth > 0) {
    scopes?.forEach((s) => batchScopes?.add(s));
    return;
  }
  let affected: Set<Element> | null = null;
  if (scopes) {
    affected = new Set();
    for (const s of scopes) {
      let cur: Element | null = s;
      while (cur && !affected.has(cur)) {
        affected.add(cur);
        cur = cur.parentElement;
      }
    }
  }
  activeContainers.forEach((el) => {
    if (!el.isConnected || !el.parentElement) return;
    if (affected && !affected.has(el.parentElement)) return;
    el.dataset.siblingSig = siblingSignature(el);
  });
}

// ---------------------------------------------------------------------------
// Inyección
// ---------------------------------------------------------------------------

const FADE_MS = 150;
const TOTAL_FLIP_MS = 300;

/** Tras insertar en un shadow root abierto: la hoja mínima debe existir ahí. */
function provisionShadowStyles(el: HTMLElement): void {
  const root = shadowRootOf(el);
  if (root) ensureShadowStyles(root);
}

function buildContainer(
  className: string,
  shownText: string,
  originalText: string,
  translatedText: string,
  showing: 'front' | 'back',
): HTMLElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = shownText;
  el.dataset.originalText = originalText;
  el.dataset.translatedText = translatedText;
  el.dataset.showing = showing;
  return el;
}

/** Safe focus copy: metadata/text only, no site attributes or host anatomy. */
export function copyContainerForFocus(source: HTMLElement, visibleText: string): HTMLElement | null {
  const { originalText, translatedText, showing } = source.dataset;
  if (originalText === undefined || translatedText === undefined || !['front', 'back'].includes(showing ?? '')) return null;
  const complete = visibleText === (showing === 'front' ? originalText : translatedText);
  const word = complete && source.classList.contains(CONTAINER_WORD_CLASS);
  const el = document.createElement('span');
  el.className = word ? CONTAINER_WORD_CLASS : CONTAINER_FLUID_CLASS;
  el.textContent = visibleText;
  el.dataset.showing = showing;
  // A partial face has no known counterpart. Keep its marker/state without
  // inventing a translation or allowing a flip to an empty string.
  if (complete || showing === 'front') el.dataset.originalText = complete ? originalText : visibleText;
  if (complete || showing === 'back') el.dataset.translatedText = complete ? translatedText : visibleText;
  el.classList.toggle(word ? FLIPPED_WORD_CLASS : FLIPPED_FLUID_CLASS, showing === 'back');
  activeContainers.add(el);
  return el;
}

/** Discard a temporary reading surface before removing it (no revival). */
export function discardContainersWithin(root: Element): void {
  activeContainers.forEach(el => {
    if (root.contains(el)) activeContainers.delete(el);
  });
}

/** Fundido con desenfoque sutil (Emil Kowalski crossfade blur): oculta → swap → muestra. */
function fadeSwap(
  el: HTMLElement,
  flippedClass: string,
  nextText: string,
  nextShowing: 'front' | 'back',
  flipClassOn: boolean,
): void {
  const reduceMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  el.style.transition = reduceMotion
    ? 'opacity 0.14s ease'
    : 'opacity 0.15s cubic-bezier(0.23, 1, 0.32, 1), filter 0.15s ease';
  el.style.opacity = '0.12';
  if (!reduceMotion) el.style.filter = 'blur(1.8px)';

  setTimeout(() => {
    el.textContent = nextText;
    el.dataset.showing = nextShowing;
    el.classList.toggle(flippedClass, flipClassOn);
    el.style.opacity = '1';
    el.style.filter = 'blur(0px)';
    // Auto-mutación diferida: re-baselinear firmas de hermanos (contrato
    // origin-aware — el swap cambia el texto que otros contenedores ven).
    // Alcance: SOLO los hermanos de este contenedor.
    if (el.parentElement) refreshSiblingSigs(el.parentElement);
  }, FADE_MS);
  setTimeout(() => {
    el.style.transition = '';
    el.style.filter = '';
    el.style.opacity = '';
  }, TOTAL_FLIP_MS);
}

/**
 * Muestra el ORIGINAL (front) en un contenedor recién inyectado, SÍNCRONA-
 * MENTE y sin animación: el espejo del estado final de fadeSwap. La usa el
 * flujo cut sobre los fragmentos prefix/suffix — el usuario venía leyendo
 * esa zona en idioma original (por eso pudo hacer el corte), así que tras
 * traducir SOLO la pieza seleccionada el alrededor debe aparecer en original;
 * la traducción batch queda guardada en dataset para un flip posterior.
 * Sin fade: la traducción jamás se flashea en pantalla.
 */
export function showOriginalFace(container: HTMLElement): void {
  const original = container.dataset.originalText;
  if (original === undefined) return;
  container.textContent = original;
  container.dataset.showing = 'front';
  container.classList.remove(FLIPPED_FLUID_CLASS);
  // Auto-mutación propia: re-baselinear la firma de hermanos como fadeSwap.
  if (container.parentElement) refreshSiblingSigs(container.parentElement);
}

// ---------------------------------------------------------------------------
// Inyección
// ---------------------------------------------------------------------------

/**
 * Inyección de PALABRA: nace mostrando el ORIGINAL (front) y hace flip a la
 * traducción al siguiente frame — el usuario ve "su" palabra convertirse.
 */
export function injectAndFlip(
  range: Range,
  originalWord: string,
  translatedWord: string,
): HTMLElement {
  touchLastUserAction();

  const el = buildContainer(
    CONTAINER_WORD_CLASS,
    originalWord,
    originalWord,
    translatedWord,
    'front',
  );

  if (!preserveHostInsert(range, el)) {
    supersedeOverlapping(range);
    range.deleteContents();
    range.insertNode(el);
  }
  activeContainers.add(el);
  provisionShadowStyles(el);
  if (el.parentElement) refreshSiblingSigs(el.parentElement);

  requestAnimationFrame(() => {
    fadeSwap(el, FLIPPED_WORD_CLASS, translatedWord, 'back', true);
  });

  return el;
}

/**
 * Inyección de FRASE (fluid): nace mostrando la TRADUCCIÓN (back). El
 * whitespace leading/trailing queda fuera del contenedor — como nodos VIVOS
 * del host cuando hay anatomía preservada, como text nodes hermanos en la
 * vía clásica — para conservar la estructura del texto (y el revert exacto).
 */
export function injectPhraseFluid(
  range: Range,
  translatedText: string,
  cleanOriginalText?: string,
): HTMLElement {
  touchLastUserAction();
  const originalText = cleanOriginalText ?? range.toString();
  const match = originalText.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const leadingWS = match?.[1] ?? '';
  const trimmedOriginal = match?.[2] ?? originalText;
  const trailingWS = match?.[3] ?? '';

  const el = buildContainer(
    `${CONTAINER_FLUID_CLASS} ${FLIPPED_FLUID_CLASS}`,
    translatedText,
    trimmedOriginal,
    translatedText,
    'back',
  );

  if (!preserveHostInsert(range, el, { lead: leadingWS, trail: trailingWS })) {
    supersedeOverlapping(range);
    range.deleteContents();
    range.insertNode(el);
    if (leadingWS) el.before(document.createTextNode(leadingWS));
    if (trailingWS) el.after(document.createTextNode(trailingWS));
  }
  activeContainers.add(el);
  provisionShadowStyles(el);
  if (el.parentElement) refreshSiblingSigs(el.parentElement);

  return el;
}

/**
 * Inyección directa para restaurar traducciones guardadas al abrir la página:
 * nace ya mostrando la traducción ('back') sin animación de flip masiva.
 */
export function injectRestoredTranslation(
  range: Range,
  originalText: string,
  translatedText: string,
  kind: 'word' | 'phrase',
): HTMLElement {
  if (kind === 'word' && !/\s/.test(translatedText)) {
    touchLastUserAction();
    const el = buildContainer(
      `${CONTAINER_WORD_CLASS} ${FLIPPED_WORD_CLASS}`,
      translatedText,
      originalText,
      translatedText,
      'back',
    );
    if (!preserveHostInsert(range, el)) {
      supersedeOverlapping(range);
      range.deleteContents();
      range.insertNode(el);
    }
    activeContainers.add(el);
    provisionShadowStyles(el);
    if (el.parentElement) refreshSiblingSigs(el.parentElement);
    return el;
  }
  return injectPhraseFluid(range, translatedText, originalText);
}

// ---------------------------------------------------------------------------
// Flip manual (click)
// ---------------------------------------------------------------------------

/** Click sobre un contenedor de palabra: alterna original/traducción. */
export function toggleFlip(container: HTMLElement): void {
  touchLastUserAction();
  const showingBack = container.dataset.showing === 'back';
  const nextText = (showingBack
    ? container.dataset.originalText
    : container.dataset.translatedText);
  if (nextText === undefined) return;
  fadeSwap(container, FLIPPED_WORD_CLASS, nextText, showingBack ? 'front' : 'back', !showingBack);
}

/** Click sobre un contenedor fluid: alterna traducción/original. */
export function toggleFluid(container: HTMLElement): void {
  touchLastUserAction();
  const showingBack = container.dataset.showing === 'back';
  const nextText = (showingBack
    ? container.dataset.originalText
    : container.dataset.translatedText);
  if (nextText === undefined) return;
  fadeSwap(container, FLIPPED_FLUID_CLASS, nextText, showingBack ? 'front' : 'back', !showingBack);
}

// ---------------------------------------------------------------------------
// Cara GLOBAL (Ctrl+Shift+1 / Ctrl+Shift+2)
// ---------------------------------------------------------------------------

/**
 * Pone TODOS los contenedores vivos en la cara pedida — interruptor puntual
 * del usuario sobre las traducciones YA hechas (palabra, frase, cut y página:
 * todos comparten este registro). Swap SÍNCRONO sin fundido (precedente
 * showOriginalFace): cientos de contenedores del modo página no pueden
 * disparar cientos de timers de animación.
 *
 * Mutaciones PROPIAS en lote: los swaps dejan RANCA la firma de hermanos de
 * los contenedores vecinos (mismo padre), así que begin/endBatch re-baselinea
 * la unión de alcances UNA vez al final — sin eso el vigía revertiría el
 * lote entero al expirar la ventana de gracia. touchLastUserAction abre esa
 * ventana durante el swap.
 */
export function setAllContainersFace(face: 'front' | 'back', scope?: Element): void {
  touchLastUserAction();
  const pending = [...activeContainers].filter(
    (el) => el.isConnected && el.dataset.showing !== face && (!scope || scope.contains(el)),
  );
  if (pending.length === 0) return;
  beginBatchInjection();
  try {
    for (const el of pending) {
      const next = face === 'back' ? el.dataset.translatedText : el.dataset.originalText;
      if (next === undefined) continue;
      el.textContent = next;
      el.dataset.showing = face;
      const isWord = el.classList.contains(CONTAINER_WORD_CLASS);
      el.classList.toggle(FLIPPED_WORD_CLASS, face === 'back' && isWord);
      el.classList.toggle(FLIPPED_FLUID_CLASS, face === 'back' && !isWord);
    }
    // Registra los padres tocados; endBatchInjection aplica la unión expandida.
    refreshSiblingSigs(
      [...new Set(pending.map((el) => el.parentElement).filter((p): p is HTMLElement => !!p))],
    );
  } finally {
    endBatchInjection();
  }
}

// ---------------------------------------------------------------------------
// Reversión
// ---------------------------------------------------------------------------

/**
 * VEREDICTO de suelta silenciosa para la vía legacy — LECTURA PURA (fase 1,
 * antes de cualquier mutación propia). Tres causas de "soltar sin escribir":
 *
 *  1. El host, fuera del contenedor, ES EXACTAMENTE el original: el sitio
 *     re-estampó el mismo texto (guarda histórica, comparación exacta).
 *  2. La firma de hermanos está RANCIA (el sitio mutó los alrededores desde
 *     nuestro último baseline — solo mutaciones DEL SITIO la dejan rancia)
 *     Y el host ya CONTIENE el original en su texto fresco: el sitio
 *     re-proveyó el contenido (expansión "Mostrar más") — escribir el
 *     original lo duplicaría en medio del texto nuevo.
 *
 * Si la firma está rancia pero el original NO está en el texto fresco, el
 * veredicto es escribir: la recuperación es lo correcto (el re-render del
 * sitio dejó un hueco). Falso positivo residual aceptado (estrecho): hermano
 * no relacionado editado + palabra legítimamente repetida en el mismo padre.
 */
function legacySilentDrop(el: HTMLElement): boolean {
  const parent = el.parentElement;
  if (!parent) return false;
  const original = el.dataset.originalText ?? el.textContent ?? '';
  if (hostEqualsOriginal(parent, el, original)) return true;
  if (el.dataset.siblingSig === undefined) return false;
  if (siblingSignature(el) === el.dataset.siblingSig) return false;
  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
  const needle = norm(original);
  if (!needle) return false;
  const elText = el.textContent ?? '';
  const outside = elText ? (parent.textContent ?? '').replace(elText, '') : parent.textContent ?? '';
  return norm(outside).includes(needle);
}

/**
 * Restituye el original por la vía disponible, en orden de preferencia:
 *
 *  1. ANATOMÍA PRESERVADA (ranges de un solo text node): se re-escribe EN el
 *     mismo nodo anfitrión (la referencia del framework sobrevive). Si el
 *     framework ya escribió contenido fresco en su nodo, las vías silenciosas
 *     (dedupeAgainstHost) sueltan SIN escribir — nunca se pisa el contenido
 *     del sitio; la vía de usuario escribe siempre (su intención manda).
 *  2. VÍA CLÁSICA (multi-nodo): reemplazo por text node + normalize. Con
 *     `precomputedDrop` (fase 1 de releaseContainersSilently) o dedupe en
 *     vivo, el veredicto legacySilentDrop decide si soltar sin escribir.
 */
function restoreOriginalTextNode(
  el: HTMLElement,
  opts?: { dedupeAgainstHost?: boolean; precomputedDrop?: boolean },
): void {
  const preserved = restoreHostText(el, { force: !opts?.dedupeAgainstHost });
  if (preserved.kind === 'wrote' || preserved.kind === 'site') return;

  const drop = opts?.precomputedDrop ?? (opts?.dedupeAgainstHost ? legacySilentDrop(el) : false);
  if (drop) {
    el.remove();
    return;
  }
  const parent = el.parentElement;
  const original = el.dataset.originalText ?? el.textContent ?? '';
  el.replaceWith(document.createTextNode(original));
  parent?.normalize();
}

/** El host, fuera de nuestro contenedor, es EXACTAMENTE el original (normalizado). */
function hostEqualsOriginal(host: Element, el: HTMLElement, original: string): boolean {
  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
  const needle = norm(original);
  if (!needle) return false;
  const elText = el.textContent ?? '';
  const outside = elText ? (host.textContent ?? '').replace(elText, '') : (host.textContent ?? '');
  return norm(outside) === needle;
}

/**
 * Reversión SILENCIOSA (no iniciada por el usuario): la usa el vigía de
 * mutaciones cuando detecta un re-render DEL SITIO. Misma restauración con
 * normalize(), pero sin reloj de acción ni sello de enlace — no fue una
 * decisión del usuario, así que el motor de página puede re-traducir el
 * contenido nuevo en el siguiente escaneo.
 */
export function releaseContainer(container: HTMLElement): void {
  restoreOriginalTextNode(container, { dedupeAgainstHost: true });
  activeContainers.delete(container);
}

/**
 * Suelta silenciosa de UN LOTE en DOS FASES: primero se leen TODOS los
 * veredictos contra el DOM pre-mutación, después se aplican. Soltar un
 * contenedor muta los hermanos de los demás (sus firmas quedan rancias por
 * causa PROPIA); decidir en vivo durante la cascada llevaría a veredictos
 * falsos (p. ej. soltar sin escribir un contenedor cuyo original acababa de
 * ser restaurado por su vecino). El orden de aplicación (inverso al de
 * registro en los llamadores) funde los splits anidados de dentro hacia
 * afuera.
 */
export function releaseContainersSilently(containers: HTMLElement[]): void {
  const list = containers.filter((el) => el.isConnected);
  const verdicts = list.map((el) => legacySilentDrop(el));
  const scopes = list.map((el) => el.parentElement).filter((p): p is HTMLElement => !!p);
  list.forEach((el, i) => {
    restoreOriginalTextNode(el, { dedupeAgainstHost: true, precomputedDrop: verdicts[i] });
    activeContainers.delete(el);
  });
  // Solo los hermanos de lo liberado: un refresh global lavaría las firmas
  // rancias de contenedores que EL SITIO mutó en otros bloques.
  refreshSiblingSigs(scopes);
}

/**
 * Reversión explícita del usuario sobre una traducción dentro de un
 * hiperenlace: el anchor se sella data-ct-keep-original — el revert ES la
 * elección del usuario, y sin marca el texto restaurado es indistinguible de
 * contenido nuevo (el motor de página lo re-traduciría al siguiente escaneo).
 * El sello muere con el elemento: un re-render del sitio es contenido nuevo
 * y se traduce normal.
 */
export function revertContainer(container: HTMLElement): void {
  touchLastUserAction();
  const anchor = container.closest<HTMLElement>('a[href]');
  const scope = container.parentElement;
  restoreOriginalTextNode(container);
  if (anchor) anchor.dataset.ctKeepOriginal = '1';
  activeContainers.delete(container);
  notifyUserRevert(container);
  if (scope) refreshSiblingSigs(scope);
}

/**
 * Revuelve TODAS las traducciones a su texto original (navegación de
 * documento), en dos fases (ver releaseContainersSilently) y orden INVERSO
 * a la inyección: los splits anidados (varios contenedores nacidos del mismo
 * text node anfitrión) se funden de dentro hacia afuera.
 */
export function revertAllTranslations(): void {
  releaseContainersSilently([...activeContainers].reverse());
  activeContainers.clear();
}
