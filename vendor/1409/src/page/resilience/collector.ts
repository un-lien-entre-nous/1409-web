import { CONTAINER_SELECTOR, PAGE_BADGE_CLASS, PAGE_TRANSLATION } from '~/core/config';

import { isPreservedHostNode } from '~/page/view/host-preserve';
import { blockTags, extractCleanText } from '~/page/view/dom-utils';
import { findOpenShadowRoots } from '~/page/view/roots';

/**
 * Colector de la traducción de página (Ctrl+Shift+L): cosecha el texto
 * VISIBLE del viewport (± margen de altura) como segmentos de traducción.
 * Todo criterio es estructural — visibilidad computada, tags de bloque,
 * fronteras de enlace — sin conocer hostnames ni frameworks.
 */

export interface PageSegment {
  range: Range;
  text: string;
}

export interface CollectorLimits {
  maxSegments: number;
  maxChars: number;
  viewportMarginRatio: number;
}

/**
 * Subárboles cuyo texto nunca se cosecha: no-contenido (script/style/
 * noscript/template), documentos embebidos (iframe/object), SVG (inyectar
 * <span> HTML rompería el render) y SELECT (<option> solo renderiza texto
 * llano — un span contenedor podría renderizarse vacío).
 */
const SKIP_TAG_SELECTOR = 'script, style, noscript, template, iframe, object, svg, select';

/**
 * Contextos saltados: nuestros propios contenedores (un segundo gesto solo
 * cosecha lo NUEVO — amigable con infinite-scroll), loadings en vuelo, el
 * badge de progreso, campos editables y anchors [data-ct-keep-original] (el
 * usuario restauró explícitamente ese original; re-cosecharlo desharía su
 * decisión).
 */
const SKIP_CONTEXT_SELECTOR = `${CONTAINER_SELECTOR}, .ext-trans-loading, .${PAGE_BADGE_CLASS}, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [data-ct-keep-original]`;

function isSkippedContext(parent: Element, scope?: Element): boolean {
  const focus = parent.closest('[data-ct-focus]');
  if (focus && focus !== scope) return true;
  if (parent.closest(SKIP_TAG_SELECTOR) || parent.closest(SKIP_CONTEXT_SELECTOR)) return true;
  // Un <details> cerrado oculta su contenido salvo el <summary>.
  const closedDetails = parent.closest('details:not([open])');
  return !!(closedDetails && !parent.closest('summary'));
}

/** Sube un nivel en el árbol; en la frontera de un shadow root abierto cruza al host. */
function nextAncestor(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/**
 * Un elemento es visible salvo que algún ancestro hasta <body> sea
 * display:none, visibility:hidden/collapse, aria-hidden o [hidden] — el paseo
 * cruza hosts de shadow (un componente oculto oculta su contenido sombra).
 * Cacheado por elemento: un pase visita miles de text nodes que comparten
 * unos pocos cientos de ancestros.
 */
function isSubtreeVisible(el: Element, cache: Map<Element, boolean>): boolean {
  let cur: Element | null = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    let visible = cache.get(cur);
    if (visible === undefined) {
      const style = window.getComputedStyle(cur);
      visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        style.visibility !== 'collapse' &&
        cur.getAttribute('aria-hidden') !== 'true' &&
        !cur.hasAttribute('hidden');
      cache.set(cur, visible);
    }
    if (!visible) return false;
    cur = nextAncestor(cur);
  }
  return true;
}

/** Ancestro de bloque por tag o display computado, cruzando hosts shadow; fallback <body>. */
function getBlockAncestor(el: Element, displayCache: Map<Element, boolean>): Element {
  let cur: Element | null = el;
  while (cur && cur !== document.body) {
    if (blockTags.has(cur.tagName)) return cur;
    let isBlock = displayCache.get(cur);
    if (isBlock === undefined) {
      const d = window.getComputedStyle(cur).display;
      isBlock = ['block', 'flex', 'grid', 'table', 'list-item', 'flow-root'].includes(d);
      displayCache.set(cur, isBlock);
    }
    if (isBlock) return cur;
    cur = nextAncestor(cur);
  }
  return document.body;
}

/** El rect del elemento intersecta el viewport, expandido `margin` px verticales. */
function isNearViewport(el: Element, margin: number): boolean {
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  return r.bottom >= -margin && r.top <= vh + margin && r.right >= 0 && r.left <= vw;
}

/**
 * Cosecha segmentos: ristras de text nodes consecutivos que comparten el
 * mismo ancestro de bloque y el mismo ancestro <a[href]> (o ninguno) — así un
 * segmento nunca cruza una frontera de bloque (inyección layout-segura) y
 * nunca destruye un hiperenlace. Un <br> parte segmentos.
 *
 * Todo nodo SALTADO vacía el grupo actual: el range de un segmento nunca debe
 * abarcar algo que nos negamos a cosechar (el deleteContents de la inyección
 * lo destruiría junto con el texto).
 *
 * La cosecha recorre el documento Y cada shadow root ABIERTO (recursiva), con
 * contadores y cachés compartidos: un segmento jamás cruza raíces. Los shadow
 * roots cerrados son inalcanzables por diseño de la plataforma.
 *
 * La cosecha se detiene en maxSegments / maxChars (cota de coste y latencia).
 */
export function collectVisibleSegments(overrides?: Partial<CollectorLimits>, scope?: Element): PageSegment[] {
  const limits: CollectorLimits = {
    maxSegments: PAGE_TRANSLATION.MAX_SEGMENTS,
    maxChars: PAGE_TRANSLATION.MAX_CHARS,
    viewportMarginRatio: PAGE_TRANSLATION.VIEWPORT_MARGIN_RATIO,
    ...overrides,
  };
  if (!document.body) return [];

  const vh = window.innerHeight || document.documentElement.clientHeight;
  const margin = vh * limits.viewportMarginRatio;

  const caches = {
    visibility: new Map<Element, boolean>(),
    display: new Map<Element, boolean>(),
    viewport: new Map<Element, boolean>(),
  };

  const segments: PageSegment[] = [];
  let totalChars = 0;
  for (const root of scope ? [scope] : [document.body, ...findOpenShadowRoots()]) {
    for (const seg of collectRootSegments(root, caches, margin, scope)) {
      // Texto LIMPIO: los contenedores que el segmento atraviesa aportan su
      // ORIGINAL (el texto que el sitio tenía), no la traducción mostrada.
      const text = extractCleanText(seg.range);
      // Exigir al menos una letra: números/puntuación puros ("·", "12:30")
      // desperdician una request y vuelven sin cambios.
      if (!/\p{L}/u.test(text)) continue;
      segments.push({ range: seg.range, text });
      totalChars += text.length;
      if (segments.length >= limits.maxSegments || totalChars >= limits.maxChars) {
        return segments;
      }
    }
  }
  return segments;
}

interface CollectorCaches {
  visibility: Map<Element, boolean>;
  display: Map<Element, boolean>;
  viewport: Map<Element, boolean>;
}

/**
 * La pasada sobre UNA raíz: text nodes y <br> agrupados por (bloque, anchor).
 * Devuelve los ranges candidatos (el filtro de letra y los límites se
 * aplican en el llamador, compartidos entre raíces).
 */
function collectRootSegments(
  root: Node,
  caches: CollectorCaches,
  margin: number,
  scope?: Element,
): { range: Range }[] {
  // Visita text nodes Y elementos <br> (un <br> parte el segmento actual).
  // FILTER_REJECT sobre un elemento excluye solo el propio nodo: el iterador
  // sigue descendiendo a sus hijos.
  const iter = document.createNodeIterator(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        return (node as Element).tagName === 'BR'
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      }
      return node.nodeValue && node.nodeValue.trim() !== ''
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    },
  });

  type Group = { block: Element; anchor: Element | null; nodes: Text[] };
  const groups: Group[] = [];
  let cur: Group | null = null;
  const flush = (): void => {
    if (cur && cur.nodes.length > 0) groups.push(cur);
    cur = null;
  };

  let node: Node | null;
  while ((node = iter.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      flush(); // <br>
      continue;
    }
    const textNode = node as Text;
    const parent = textNode.parentElement;
    if (!parent) {
      flush();
      continue;
    }
    // Text node DENTRO de un contenedor nuestro: se salta SIN vaciar el
    // grupo — el segmento resultante ATRAVIESA el contenedor viejo, así la
    // inyección nueva lo SUPLANTA (una sola cobertura convergente) en vez de
    // crear una segunda traducción a su lado. El texto del segmento se lee
    // vía extractCleanText, que sustituye cada contenedor por su original.
    if (parent.closest(CONTAINER_SELECTOR)) continue;
    // Nodo anfitrión bajo gestión activa (núcleo de una anatomía viva): la
    // región ya tiene dueño — cosecharla crearía una SEGUNDA traducción al
    // lado de la vieja. El vigía de mutaciones reconcilia la región y el
    // próximo escaneo la cosecha limpia.
    if (
      isSkippedContext(parent, scope) ||
      isPreservedHostNode(textNode) ||
      !isSubtreeVisible(parent, caches.visibility)
    ) {
      flush();
      continue;
    }
    const block = getBlockAncestor(parent, caches.display);
    let near = caches.viewport.get(block);
    if (near === undefined) {
      near = isNearViewport(block, margin);
      caches.viewport.set(block, near);
    }
    if (!near) {
      flush();
      continue;
    }
    const anchor = parent.closest('a[href]');
    if (!cur || cur.block !== block || cur.anchor !== anchor) {
      flush();
      cur = { block, anchor, nodes: [] };
    }
    cur.nodes.push(textNode);
  }
  flush();

  return groups
    .filter((g) => g.nodes.length > 0)
    .map((g) => {
      const first = g.nodes[0]!;
      const last = g.nodes[g.nodes.length - 1]!;
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.length);
      return { range };
    });
}
