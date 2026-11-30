import { CONTAINER_SELECTOR } from '~/core/config';
import { SOFT_HYPHEN, SPACELESS_SCRIPT_RE, WORD_CHAR_RE } from '~/core/languages';

import { notifyUserRevert, releaseContainersSilently } from '~/page/view/containers';

/**
 * Utilidades DOM para traducir in-place: rangos, bloques, enlaces, offsets de
 * caracteres y extracción de contexto. Nada aquí conoce un hostname — todas
 * las decisiones se toman por estructura (tags de bloque, display computado,
 * custom elements por spec: siempre llevan guion en el tag).
 */

// ---------------------------------------------------------------------------
// Clasificación de bloques e inline-wrappers
// ---------------------------------------------------------------------------

/**
 * Tags de nivel bloque que acotan un segmento de traducción. Compartida por
 * splitRangeByBlocks (modo selección) y el colector del modo página (que
 * añade detección por display computado encima).
 */
export const blockTags = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DIV', 'LI', 'HR',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE',
  'NAV', 'BLOCKQUOTE', 'FIGURE', 'TD', 'TH', 'DL', 'DT', 'DD',
  'TR', 'UL', 'OL', 'TABLE', 'TBODY', 'THEAD', 'TFOOT',
]);

/**
 * Elementos inline cuyo wrapper debe preservarse cuando un rango contiene uno
 * entero en el borde: normalizeRange BAJA al text node del elemento para que
 * la inyección opere dentro del wrapper en vez de engullirlo (p. ej. un <a> —
 * sin esto, traducir una palabra con enlace destruía el hiperenlace).
 */
const inlineWrapperTags = new Set([
  'A', 'STRONG', 'EM', 'B', 'I', 'CODE', 'SPAN', 'SUB', 'SUP',
  'MARK', 'U', 'S', 'SMALL', 'Q', 'CITE', 'ABBR',
]);

function firstTextNode(root: Node): Text | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  return walker.nextNode() as Text | null;
}

function lastTextNode(root: Node): Text | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) last = node as Text;
  return last;
}

/** Ancestro de bloque conocido; el fallback nunca cruza una frontera shadow. */
export function getBlockParent(n: Node | null): Node {
  if (!n) return document.body;
  let parent: Node | null = n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement;
  let top: Node | null = null;
  while (parent) {
    if (
      parent.nodeType === Node.ELEMENT_NODE &&
      blockTags.has((parent as Element).tagName.toUpperCase())
    ) {
      return parent;
    }
    top = parent;
    parent = parent.parentElement;
  }
  const root = n.getRootNode();
  if (root instanceof ShadowRoot) return top ?? root;
  return n.parentElement || document.body;
}

/**
 * El ancestro con más probabilidades de SOBREVIVIR un re-render de framework:
 * el host de custom-element más cercano. Los componentes data-bound
 * re-estampan su DOM interior en actualizaciones de datos, pero el propio
 * elemento host persiste (los custom elements siempre llevan guion por spec).
 * Fallback: el padre del bloque; null cuando no hay nada a lo que agarrarse.
 */
export function rescueRootFor(blockRoot: Node): Node | null {
  const startEl =
    blockRoot.nodeType === Node.ELEMENT_NODE
      ? (blockRoot as Element)
      : blockRoot.parentElement;
  let el = startEl;
  while (el) {
    if (el.tagName.includes('-')) return el;
    el = el.parentElement;
  }
  return startEl?.parentElement ?? null;
}

// ---------------------------------------------------------------------------
// Búsqueda y contabilidad de texto
// ---------------------------------------------------------------------------

/** La UI propia (contenedores + loading spans) jamás es aterrizaje ni pista. */
const OWN_UI_SELECTOR = `${CONTAINER_SELECTOR}, .ext-trans-loading`;

function isOwnUiNode(node: Text): boolean {
  return !!node.parentElement?.closest(OWN_UI_SELECTOR);
}

const WORD_CHAR_UNICODE = /[\p{L}\p{M}\p{Nd}]/u;

/** ¿La ocurrencia en [idx, idx+len) está flanqueada por no-caracteres-de-palabra? */
function isWordBoundary(fullText: string, idx: number, len: number): boolean {
  const before = idx > 0 ? (fullText[idx - 1] ?? '') : '';
  const after = fullText[idx + len] ?? '';
  return !WORD_CHAR_UNICODE.test(before) && !WORD_CHAR_UNICODE.test(after);
}

/** Todas las ocurrencias de `text`, con fronteras de palabra si el script las usa. */
function findOccurrences(fullText: string, text: string): number[] {
  const wholeWord = !SPACELESS_SCRIPT_RE.test(text);
  const out: number[] = [];
  let idx = fullText.indexOf(text);
  while (idx >= 0) {
    if (!wholeWord || isWordBoundary(fullText, idx, text.length)) out.push(idx);
    idx = fullText.indexOf(text, idx + 1);
  }
  return out;
}

/**
 * Re-encuentra `text` dentro de los text nodes de root y devuelve un range
 * sobre él. `afterOffset` (pista de posición best-effort capturada antes de
 * una mutación) hace que la búsqueda empiece cerca del lugar esperado; si la
 * ventana falla, gana la primera ocurrencia. null cuando el texto está ausente.
 */
/**
 * Re-encuentra `text` dentro de los text nodes de root y devuelve un range
 * sobre él. `afterOffset` (pista de posición best-effort capturada antes de
 * una mutación) desempata ocurrencias repetidas: gana la VÁLIDA más cercana
 * a la pista — la cercanía absorbe la deriva de la pista cuando nuestra UI
 * creció entre el gesto y el settle. null cuando el texto está ausente.
 *
 * Dos garantías frente al salto de ocurrencia (bug «Netélrlands»: seleccionar
 * «he» y traducir el «he» de dentro de «Netherlands»):
 *  - la búsqueda EXCLUYE la UI propia (contenedores y loading spans: su texto
 *    es copia nuestra, inyectar dentro anidaría spans que el settle del
 *    anfitrión borraría juntos);
 *  - en escrituras CON espacios, una ocurrencia flanqueada por caracteres de
 *    palabra se RECHAZA (fronteras de palabra completa). Exento para escrituras
 *    sin espacios (SPACELESS_SCRIPT_RE): las palabras CJK viven dentro de
 *    corridas sin fronteras.
 */
export function findTextInBlock(
  root: Node,
  text: string,
  afterOffset?: number,
  maxDrift?: number,
): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const freeNodes: { node: Text; start: number; end: number }[] = [];
  const countedHosts = new WeakSet<HTMLElement>();
  let cleanPos = 0;

  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (isHiddenByAncestor(node)) continue;
    const host = node.parentElement?.closest<HTMLElement>(OWN_UI_SELECTOR) ?? null;
    if (host) {
      if (!countedHosts.has(host)) {
        countedHosts.add(host);
        const origLen = host.classList.contains('ext-trans-loading')
          ? (host.textContent?.length ?? 0)
          : (host.dataset.originalText?.length ?? 0);
        cleanPos += origLen;
      }
      continue;
    }
    const len = node.textContent?.length ?? 0;
    freeNodes.push({ node, start: cleanPos, end: cleanPos + len });
    cleanPos += len;
  }

  const wholeWord = !SPACELESS_SCRIPT_RE.test(text);
  const candidates: Array<{ cleanStart: number; range: Range }> = [];

  let group: typeof freeNodes = [];
  const flushGroup = (): void => {
    if (group.length === 0) return;
    const groupBase = group[0]!.start;
    const groupText = group.map((g) => g.node.textContent ?? '').join('');
    let idx = groupText.indexOf(text);
    while (idx >= 0) {
      if (!wholeWord || isWordBoundary(groupText, idx, text.length)) {
        const absStart = groupBase + idx;
        const absEnd = absStart + text.length;
        let startNode: Text | null = null;
        let startOffset = 0;
        let endNode: Text | null = null;
        let endOffset = 0;
        for (const n of group) {
          if (!startNode && absStart >= n.start && absStart < n.end) {
            startNode = n.node;
            startOffset = absStart - n.start;
          }
          if (!endNode && absEnd > n.start && absEnd <= n.end) {
            endNode = n.node;
            endOffset = absEnd - n.start;
          }
          if (startNode && endNode) break;
        }
        if (startNode && endNode) {
          const r = document.createRange();
          r.setStart(startNode, startOffset);
          r.setEnd(endNode, endOffset);
          candidates.push({ cleanStart: absStart, range: r });
        }
      }
      idx = groupText.indexOf(text, idx + 1);
    }
    group = [];
  };

  for (const n of freeNodes) {
    const prev = group[group.length - 1];
    if (prev && prev.end !== n.start) flushGroup();
    group.push(n);
  }
  flushGroup();

  if (candidates.length === 0) return null;

  let chosen = candidates[0]!;
  if (afterOffset !== undefined) {
    let bestDist = Infinity;
    for (const cand of candidates) {
      const dist = Math.abs(cand.cleanStart - afterOffset);
      if (dist < bestDist) {
        bestDist = dist;
        chosen = cand;
      }
    }
    const allowedDrift = maxDrift ?? Math.max(8, text.length);
    if (bestDist > allowedDrift) {
      return null;
    }
  }

  return chosen.range;
}

/**
 * Reconstruye un range desde OFFSETS DE CARACTER dentro del espacio de texto
 * VISIBLE de root (misma medida que visibleRangeText: los nodos display:none
 * no cuentan). Sirve para re-localizar una selección cuando la búsqueda por
 * string no es fiable (whitespace entre nodos). null cuando el final cae más
 * allá del texto visible de root.
 */
export function rangeFromCharOffsets(root: Node, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    if (isHiddenByAncestor(node)) continue;
    const len = node.textContent?.length ?? 0;
    if (!startNode && start <= pos + len) {
      startNode = node;
      startOffset = start - pos;
    }
    if (!endNode && end <= pos + len) {
      endNode = node;
      endOffset = end - pos;
      break;
    }
    pos += len;
  }
  if (!startNode || !endNode) return null;
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

/**
 * ¿Vive este nodo dentro de un subárbol display:none? Los text nodes de
 * regiones ocultas son cosechables por TreeWalker e intersectsNode AUNQUE el
 * usuario jamás pueda seleccionarlas (la previsualización truncada "…más" del
 * expander de YouTube es display:none en estado expandido y colaba como
 * segmento propio → la traducción duplicada). Toda la tubería de selección
 * filtra por este predicado para que el espacio de texto sea siempre el VISIBLE.
 */
export function isHiddenByAncestor(node: Node | null): boolean {
  let el = node
    ? node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement
    : null;
  while (el) {
    if (window.getComputedStyle(el).display === 'none') return true;
    el = el.parentElement;
  }
  return false;
}

/**
 * Texto VISIBLE del range, concatenado nodo a nodo con el filtro de arriba.
 * Selection.toString() EXCLUYE display:none en Chrome pero NO en jsdom —
 * construirlo a mano produce el mismo string en ambos mundos (el espacio de
 * offsets de la selección es así idéntico en página real y en tests).
 */
export function visibleRangeText(range: Range): string {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) {
    const tn = root as Text;
    const s = range.startContainer === tn ? range.startOffset : 0;
    const e = range.endContainer === tn ? range.endOffset : tn.length;
    return isHiddenByAncestor(tn) ? '' : tn.data.slice(s, e);
  }
  const doc = root.ownerDocument;
  if (!doc) return '';
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      return isHiddenByAncestor(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  let text = '';
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    let s = 0;
    let e = node.length;
    if (node === range.startContainer) s = range.startOffset;
    if (node === range.endContainer) e = range.endOffset;
    if (e > s) text += node.data.slice(s, e);
  }
  return text;
}

/**
 * Offset de caracteres de un boundary point dentro del espacio de texto
 * VISIBLE de root (misma medida que visibleRangeText: estable entre Chrome y
 * jsdom, inmune a regiones display:none intersectadas por la selección).
 */
export function charOffsetWithin(root: Node, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return visibleRangeText(range).length;
}

/**
 * Offset de un boundary point en el ESPACIO FILTRADO de findTextInBlock
 * (sin el texto de nuestra UI): la pista y la búsqueda deben hablar el MISMO
 * idioma — si la pista contara el texto de loading spans/contenedores que la
 * búsqueda salta, quedaría desplazada y el desempate elegiría otra
 * ocurrencia (bug «tradujo otro He que yo no seleccioné»). SOLO para pistas
 * de findTextInBlock: charOffsetWithin/visibleRangeText/rangeFromCharOffsets
 * forman OTRO sistema (consistente entre sí) que selection-flow usa.
 */
export function siteCharOffsetWithin(root: Node, node: Node, offset: number): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const countedHosts = new WeakSet<HTMLElement>();
  let pos = 0;
  while (walker.nextNode()) {
    const current = walker.currentNode as Text;
    if (isHiddenByAncestor(current)) continue;
    if (current === node) return pos + Math.min(offset, current.data.length);
    const host = current.parentElement?.closest<HTMLElement>(OWN_UI_SELECTOR) ?? null;
    if (host) {
      if (!countedHosts.has(host)) {
        countedHosts.add(host);
        const origLen = host.classList.contains('ext-trans-loading')
          ? (host.textContent?.length ?? 0)
          : (host.dataset.originalText?.length ?? 0);
        pos += origLen;
      }
      continue;
    }
    pos += current.data.length;
  }
  return 0;
}

/**
 * Texto limpio del fragmento clonado: nuestros contenedores se sustituyen por
 * su original y se eliminan elementos no-texto (script/style/noscript/
 * template/[type^=application/]/iframe/object).
 */
export function extractCleanText(range: Range): string {
  const fragment = range.cloneContents();
  fragment.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR).forEach((el) => {
    const ot = el.dataset.originalText;
    if (ot) el.replaceWith(document.createTextNode(ot));
  });
  fragment
    .querySelectorAll<HTMLElement>(
      'script, style, noscript, template, [type^="application/"], iframe, object',
    )
    .forEach((el) => el.remove());
  return fragment.textContent ?? '';
}

/**
 * Texto de la selección en ESPACIO LIMPIO: cada contenedor de traducción
 * TOTALMENTE cubierto por el range aporta su ORIGINAL (cleanupRange lo
 * revertirá antes de reconstruir el sourceRange, así el texto capturado y el
 * reconstruido hablan el mismo idioma y el guard anti-stale no aborta la
 * re-traducción de regiones ya traducidas); un contenedor fluid
 * front-showing CORTADO por un borde aporta solo su parte interna (ya
 * muestra el original: los espacios coinciden byte a byte). null cuando un
 * borde cae dentro de CUALQUIER OTRO contenedor (palabra, o fluid mostrando
 * la traducción): esa geometría no tiene mapeo limpio — el llamador sigue
 * el camino histórico (offsets vivos + aborto seguro del guard).
 */
export function extractCleanSelectionText(range: Range): string | null {
  const doc = range.commonAncestorContainer.ownerDocument;
  if (!doc) return null;

  const covered = new Set<HTMLElement>();
  let supported = true;
  const tree = range.commonAncestorContainer.getRootNode();
  const scope = tree instanceof ShadowRoot ? tree : doc;
  scope.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR).forEach((el) => {
    if (!range.intersectsNode(el)) return;
    const fully =
      range.comparePoint(el, 0) === 0 && range.comparePoint(el, el.childNodes.length) === 0;
    if (fully) {
      covered.add(el);
      return;
    }
    const fluidFront =
      el.classList.contains('ext-trans-fluid-container') && el.dataset.showing === 'front';
    if (!fluidFront) supported = false;
  });
  if (!supported) return null;

  const root = getBlockParent(range.commonAncestorContainer);
  let text = '';
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        // Contenedor cubierto: su ORIGINAL entra aquí (el texto hijo se salta
        // abajo). Cualquier otro elemento: SKIP (= seguir bajando sin contar).
        return covered.has(node as HTMLElement)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      }
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      // Texto oculto (display:none): jamás entra en el espacio limpio —
      // coincide con lo que post-limpieza reconstruirá rangeFromCharOffsets.
      if (isHiddenByAncestor(node)) return NodeFilter.FILTER_REJECT;
      const host = (node as Text).parentElement?.closest(CONTAINER_SELECTOR) ?? null;
      if (host && covered.has(host as HTMLElement)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      text += (node as HTMLElement).dataset.originalText ?? '';
      continue;
    }
    const tn = node as Text;
    let s = 0;
    let e = tn.length;
    if (tn === range.startContainer) s = range.startOffset;
    if (tn === range.endContainer) e = range.endOffset;
    if (e > s) text += tn.data.slice(s, e);
  }
  return text;
}

export function getTextWhitespace(originalText: string): {
  leading: string;
  trimmed: string;
  trailing: string;
} {
  const match = originalText.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return {
    leading: match?.[1] ?? '',
    trimmed: match?.[2] ?? originalText,
    trailing: match?.[3] ?? '',
  };
}

// ---------------------------------------------------------------------------
// Ajuste de bordes de selección
// ---------------------------------------------------------------------------

/**
 * Normaliza el range para que sus bordes caigan en text nodes, bajando a un
 * inline-wrapper completo cuando el borde lo contiene entero (preserva <a>,
 * <strong>, …). Si el final es un elemento fuera del bloque del inicio, lo
 * acota al final del bloque.
 */
export function normalizeRange(range: Range): Range {
  let sc = range.startContainer;
  let so = range.startOffset;
  let ec = range.endContainer;
  let eo = range.endOffset;

  if (sc.nodeType === Node.ELEMENT_NODE) {
    const child = sc.childNodes[so];
    if (child && child.nodeType === Node.TEXT_NODE) {
      sc = child;
      so = 0;
    } else if (
      child &&
      child.nodeType === Node.ELEMENT_NODE &&
      !(child as Element).matches(OWN_UI_SELECTOR) &&
      inlineWrapperTags.has((child as Element).tagName.toUpperCase())
    ) {
      const t = firstTextNode(child);
      if (t) {
        sc = t;
        so = 0;
      }
    }
  }

  if (ec.nodeType === Node.ELEMENT_NODE) {
    const index = eo > 0 ? eo - 1 : 0;
    const child = ec.childNodes[index];
    if (child && child.nodeType === Node.TEXT_NODE) {
      ec = child;
      eo = (child as Text).length;
    } else if (
      child &&
      child.nodeType === Node.ELEMENT_NODE &&
      !(child as Element).matches(OWN_UI_SELECTOR) &&
      inlineWrapperTags.has((child as Element).tagName.toUpperCase())
    ) {
      const t = lastTextNode(child);
      if (t) {
        ec = t;
        eo = t.length;
      }
    }
  }

  if (ec.nodeType !== Node.TEXT_NODE && sc.nodeType === Node.TEXT_NODE) {
    const scBlock = getBlockParent(sc);
    if (scBlock && !scBlock.contains(ec)) {
      const nr = document.createRange();
      nr.setStart(sc, so);
      nr.setEnd(scBlock, scBlock.childNodes.length);
      return nr;
    }
  }

  if (sc !== range.startContainer || ec !== range.endContainer) {
    const nr = document.createRange();
    nr.setStart(sc, so);
    nr.setEnd(ec, eo);
    return nr;
  }
  return range;
}

/**
 * Extiende un range de palabra a través de soft hyphens (U+00AD) sentados en
 * sus bordes: el navegador rompe la selección de doble-click en un soft
 * hyphen invisible, así "bevor­zugt" puede seleccionar solo "bevor" —
 * traducir la mitad sería silenciosamente INCORRECTO. Solo se cruzan soft
 * hyphens, nunca puntuación visible. No-op para ranges no acotados por textos.
 */
export function expandRangeAcrossSoftHyphens(range: Range): void {
  const sc = range.startContainer;
  if (sc.nodeType === Node.TEXT_NODE) {
    const text = sc.textContent ?? '';
    let so = range.startOffset;
    if (so > 0 && text.charAt(so - 1) === SOFT_HYPHEN) {
      so--;
      while (so > 0 && WORD_CHAR_RE.test(text.charAt(so - 1))) so--;
      range.setStart(sc, so);
    }
  }
  const ec = range.endContainer;
  if (ec.nodeType === Node.TEXT_NODE) {
    const text = ec.textContent ?? '';
    let eo = range.endOffset;
    if (eo < text.length && text.charAt(eo) === SOFT_HYPHEN) {
      eo++;
      while (eo < text.length && WORD_CHAR_RE.test(text.charAt(eo))) eo++;
      range.setEnd(ec, eo);
    }
  }
}

// ---------------------------------------------------------------------------
// Partición de rangos (bloques / enlaces)
// ---------------------------------------------------------------------------

/**
 * Divide el range en bloques por ancestro de bloque (tags o display computado
 * tipo bloque), visitando text nodes Y elementos <br>: un <br> parte el range
 * igual que un bloque (poesía, letras, líneas separadas) y nunca entra en
 * ningún segmento, así permanece intacto en el DOM.
 */
export function splitRangeByBlocks(originalRange: Range): Range[] {
  const blocks: Range[] = [];
  const root = originalRange.commonAncestorContainer;
  const container: Node =
    root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement ?? document.body;

  const iter = document.createNodeIterator(
    container,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    {
      acceptNode: (node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return (node as Element).tagName === 'BR' && originalRange.intersectsNode(node)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        }
        if (!originalRange.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
        if (isHiddenByAncestor(node)) return NodeFilter.FILTER_REJECT;
        return node.nodeValue?.trim() !== '' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    },
  );

  const styleCache = new Map<Node, boolean>();

  function getBlockAncestor(el: Node | null): Node {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return container;
    const extContainer = (el as Element).closest(CONTAINER_SELECTOR);
    let cur: Node | null = extContainer ? extContainer.parentElement : el;
    while (cur && cur !== container) {
      if (cur.nodeType === Node.ELEMENT_NODE && blockTags.has((cur as Element).tagName)) return cur;
      if (!styleCache.has(cur)) {
        const d = window.getComputedStyle(cur as Element).display;
        styleCache.set(cur, ['block', 'flex', 'grid', 'table', 'list-item'].includes(d));
      }
      if (styleCache.get(cur)) return cur;
      cur = cur.parentElement;
    }
    return container;
  }

  let currentBlock: Range | null = null;
  let currentParent: Node | null = null;
  let node: Node | null;
  let isFirstNode = true;

  while ((node = iter.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'BR') {
      if (currentBlock && currentBlock.toString().trim()) blocks.push(currentBlock);
      currentBlock = null;
      currentParent = null;
      isFirstNode = false;
      continue;
    }

    const parent = getBlockAncestor(node.parentElement);
    if (!currentBlock || parent !== currentParent) {
      if (currentBlock && currentBlock.toString().trim()) blocks.push(currentBlock);
      currentBlock = document.createRange();
      if (isFirstNode && node === originalRange.startContainer) {
        currentBlock.setStart(node, originalRange.startOffset);
      } else {
        currentBlock.setStart(node, 0);
      }
      currentParent = parent;
      isFirstNode = false;
    }
    if (node === originalRange.endContainer) {
      currentBlock.setEnd(node, originalRange.endOffset);
    } else {
      currentBlock.setEnd(node, node.nodeValue?.length ?? 0);
    }
  }

  if (currentBlock && currentBlock.toString().trim()) blocks.push(currentBlock);
  return blocks;
}

/**
 * Divide un range en segmentos en los bordes de hiperenlace inline: cada
 * segmento queda enteramente dentro de un único <a href> o enteramente fuera,
 * así la inyección por segmento mantiene el wrapper <a> y el hiperenlace
 * sobrevive. Un segmento si el range no cruza ningún <a>.
 */
export function splitRangeByLinks(
  originalRange: Range,
): { range: Range; text: string }[] {
  const segments: { range: Range; text: string }[] = [];
  const root = originalRange.commonAncestorContainer;
  const container: Node =
    root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement ?? document.body;

  const nearestAnchor = (n: Node | null): Element | null => {
    if (!n || n.nodeType !== Node.TEXT_NODE) return null;
    return n.parentElement?.closest('a[href]') ?? null;
  };

  const iter = document.createNodeIterator(container, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node: Text | null;
  while ((node = iter.nextNode() as Text | null)) {
    if (isHiddenByAncestor(node)) continue;
    if (originalRange.intersectsNode(node)) textNodes.push(node);
  }

  type Group = {
    anchor: Element | null;
    startNode: Text;
    startOffset: number;
    endNode: Text;
    endOffset: number;
  };
  let cur: Group | null = null;
  const flush = (g: Group): void => {
    const r = document.createRange();
    r.setStart(g.startNode, g.startOffset);
    r.setEnd(g.endNode, g.endOffset);
    const text = r.toString();
    if (text) segments.push({ range: r, text });
  };

  for (const tn of textNodes) {
    const anchor = nearestAnchor(tn);
    let s = 0;
    let e = tn.length;
    if (tn === originalRange.startContainer) s = originalRange.startOffset;
    if (tn === originalRange.endContainer) e = originalRange.endOffset;
    if (e <= s) continue;

    if (!cur || cur.anchor !== anchor) {
      if (cur) flush(cur);
      cur = { anchor, startNode: tn, startOffset: s, endNode: tn, endOffset: e };
    } else {
      cur.endNode = tn;
      cur.endOffset = e;
    }
  }
  if (cur) flush(cur);
  return segments;
}

// ---------------------------------------------------------------------------
// Limpieza de rangos con traducciones previas
// ---------------------------------------------------------------------------

/**
 * Devuelve a su texto original llano cada contenedor de traducción que
 * intersecte `range` (limpieza pre-gesto), por la vía de release de containers
 * (restaura la anatomía preservada del host cuando existe). Orden INVERSO al
 * de registro: los splits anidados se funden de dentro hacia afuera. Los
 * reemplazados quedan DES-registrados: un contenedor que permanezca en
 * activeContainers estando desconectado parecería destruido por el sitio
 * para el vigía de mutaciones.
 */
/**
 * Revierte los contenedores que intersecta el range. Devuelve true si tocó
 * algo — el llamador solo necesita RE-LOCALIZAR cuando el cleanup mutó: con
 * el range intacto, la selección del usuario ES la verdad y re-localizarla
 * solo introduce riesgo de salto de ocurrencia.
 */
export function cleanupRange(range: Range): boolean {
  const doc = range.commonAncestorContainer.ownerDocument;
  if (!doc) return false;
  const tree = range.commonAncestorContainer.getRootNode();
  const root = tree instanceof ShadowRoot ? tree : doc;
  const containers = [...root.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR)].filter(
    (el) => range.intersectsNode(el) && el.dataset.originalText !== undefined,
  );
  if (containers.length === 0) return false;
  containers.forEach((el) => notifyUserRevert(el));
  releaseContainersSilently(containers.reverse());
  return true;
}

// ---------------------------------------------------------------------------
// Contexto de oración (para providers/LLM)
// ---------------------------------------------------------------------------

/**
 * Divide texto en oraciones sensible al locale vía Intl.Segmenter (conoce 。！？
 * para CJK, ؟ para árabe/persa, reglas de abreviaturas). Fallback: regex .!?
 * latinos simple.
 */
type SentenceSegmenterCtor = new (
  locales?: undefined,
  options?: { granularity: 'sentence' },
) => { segment(text: string): Iterable<{ segment: string }> };

export function splitSentences(text: string): string[] {
  const Segmenter = (Intl as unknown as { Segmenter?: SentenceSegmenterCtor }).Segmenter;
  if (Segmenter) {
    const seg = new Segmenter(undefined, { granularity: 'sentence' });
    return Array.from(seg.segment(text), (s) => s.segment);
  }
  return text.match(/[^.!?]*[.!?]/g) || [text];
}

/**
 * Contexto de la ocurrencia seleccionada, cruzando wrappers inline y leyendo
 * originales de nuestras traducciones. No depende de alfabetos ni espacios.
 * La ventana conserva siempre la selección; el límite afecta al contexto.
 */
export function extractContext(range: Range, selected: string): string {
  const block = getBlockParent(range.commonAncestorContainer);
  const all = document.createRange();
  all.selectNodeContents(block);
  const prefix = all.cloneRange();
  prefix.setEnd(range.startContainer, range.startOffset);
  const clean = (r: Range) => extractCleanSelectionText(r) ?? visibleRangeText(r);
  const selection = clean(range);
  if (selection.trim() !== selected.trim()) return selected;
  const text = clean(all);
  const start = clean(prefix).length;
  const end = start + selection.length;
  if (!text || end > text.length) return selected;

  let offset = 0;
  let sentenceStart = 0;
  let sentenceEnd = text.length;
  for (const sentence of splitSentences(text)) {
    const next = offset + sentence.length;
    if (offset <= start && start < next) sentenceStart = offset;
    if (offset < end && end <= next) {
      sentenceEnd = next;
      break;
    }
    offset = next;
  }
  // Límite en codepoints, sin cortar pares sustitutos (emoji, Han extendido).
  const before = Array.from(text.slice(sentenceStart, start));
  const after = Array.from(text.slice(end, sentenceEnd));
  const available = Math.max(0, 600 - Array.from(selection).length);
  const beforeCount = Math.min(before.length, Math.floor(available / 2));
  const afterCount = Math.min(after.length, available - beforeCount);
  const leftCount = Math.min(before.length, available - afterCount);
  return [...before.slice(before.length - leftCount), selection, ...after.slice(0, afterCount)].join('').trim();
}
