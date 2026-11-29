/**
 * sentence-expander.ts — Localizador de oraciones completas en el DOM vivo.
 *
 * Permite que en móvil (o escritorio) puedas traducir una ORACIÓN COMPLETA con:
 *  - Doble toque cuando el selector rápido está en «2× Oración»,
 *  - Triple toque rápido en cualquier momento, o
 *  - Botón «Oración» de la píldora flotante al tocar/seleccionar una palabra.
 *
 * Respeta etiquetas inline (`<a>`, `<strong>`, `<em>`, `<code>`), fórmulas
 * KaTeX (`[data-ct-keep-original]`) y palabras individuales que ya estuvieran
 * traducidas dentro de la oración (1409 las unifica limpiamente al traducir la
 * oración entera).
 */

import { CONTAINER_SELECTOR } from '~/core/config';
import { getBlockParent, isHiddenByAncestor } from '~/page/view/dom-utils';

interface CleanPiece {
  start: number;
  end: number;
  kind: 'text' | 'container' | 'atomic';
  textNode?: Text;
  element?: Element;
}

const ABBREV_TAIL_RE =
  /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St|Fig|Figs|Eq|Ref|Vol|No|Nos|pp|p|ch|sec|vs|etc|al|e\.g|i\.e|approx|ca|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.$/i;

function childIndexOf(el: Element): { parent: Node; index: number } | null {
  const parent = el.parentNode;
  if (!parent) return null;
  const idx = Array.prototype.indexOf.call(parent.childNodes, el);
  return idx >= 0 ? { parent, index: idx } : null;
}

function buildBlockMap(blockRoot: Node): { text: string; pieces: CleanPiece[] } {
  const doc = blockRoot.ownerDocument ?? document;
  const pieces: CleanPiece[] = [];
  let text = '';

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const tn = node as Text;
      if (isHiddenByAncestor(tn)) return;
      const val = tn.data;
      if (!val) return;
      pieces.push({
        start: text.length,
        end: text.length + val.length,
        kind: 'text',
        textNode: tn,
      });
      text += val;
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || el.hasAttribute('hidden')) {
      return;
    }
    if (tag === 'BR') {
      // Un <br> actúa como frontera suave de línea/oración
      pieces.push({
        start: text.length,
        end: text.length + 1,
        kind: 'atomic',
        element: el,
      });
      text += '\n';
      return;
    }
    if (el.matches(CONTAINER_SELECTOR)) {
      const orig = el.dataset.originalText ?? el.textContent ?? '';
      if (!orig) return;
      pieces.push({
        start: text.length,
        end: text.length + orig.length,
        kind: 'container',
        element: el,
      });
      text += orig;
      return;
    }
    if (el.hasAttribute('data-ct-keep-original')) {
      // Fórmulas KaTeX u objetos preservados: ocupan 1 marcador neutro sin partir oración
      pieces.push({
        start: text.length,
        end: text.length + 1,
        kind: 'atomic',
        element: el,
      });
      text += '◊';
      return;
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
  };

  walk(blockRoot);
  return { text, pieces };
}

export function segmentSentencesWithOffsets(
  text: string,
  locale = 'en',
): Array<{ start: number; end: number }> {
  if (!text.trim()) return [];

  let rawSegments: Array<{ start: number; end: number }> = [];

  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const seg = new Intl.Segmenter(locale === 'auto' ? 'en' : locale, {
        granularity: 'sentence',
      });
      for (const part of seg.segment(text)) {
        rawSegments.push({
          start: part.index,
          end: part.index + part.segment.length,
        });
      }
    } catch {
      rawSegments = [];
    }
  }

  if (rawSegments.length === 0) {
    // Respaldo universal para entornos sin Intl.Segmenter
    const re = /[^.!?\n。！？]+(?:[.!?。！？]+['"”’)\]]*|\n+|$)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      rawSegments.push({
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }

  // Unir falsos cortes tras abreviaturas académicas ("Fig. 2", "et al. show", "Dr. Smith")
  const merged: Array<{ start: number; end: number }> = [];
  for (const s of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevSlice = text.slice(prev.start, prev.end).trimEnd();
      if (!text.slice(prev.start, prev.end).includes('\n') && ABBREV_TAIL_RE.test(prevSlice)) {
        prev.end = s.end;
        continue;
      }
    }
    merged.push({ ...s });
  }

  // Recortar espacios y saltos sobrantes en los extremos de cada oración
  return merged
    .map(({ start, end }) => {
      let s = start;
      let e = end;
      while (s < e && /\s/.test(text[s]!)) s++;
      while (e > s && /\s/.test(text[e - 1]!)) e--;
      return { start: s, end: e };
    })
    .filter(({ start, end }) => end > start && /\p{L}/u.test(text.slice(start, end)));
}

function offsetOfDomPoint(
  pieces: CleanPiece[],
  targetNode: Node,
  targetOffset: number,
): number | null {
  if (targetNode.nodeType === Node.TEXT_NODE) {
    const direct = pieces.find((p) => p.kind === 'text' && p.textNode === targetNode);
    if (direct) {
      return direct.start + Math.min(targetOffset, direct.end - direct.start);
    }
    const hostContainer = targetNode.parentElement?.closest(CONTAINER_SELECTOR);
    if (hostContainer) {
      const cPiece = pieces.find((p) => p.element === hostContainer);
      if (cPiece) return cPiece.start;
    }
  }

  if (targetNode.nodeType === Node.ELEMENT_NODE) {
    const el = targetNode as Element;
    const child = el.childNodes[targetOffset] ?? el.childNodes[Math.max(0, targetOffset - 1)];
    if (child) {
      for (const p of pieces) {
        if (
          (p.textNode && (p.textNode === child || child.contains(p.textNode))) ||
          (p.element && (p.element === child || child.contains(p.element)))
        ) {
          return p.start;
        }
      }
    }
  }
  return null;
}

function domRangeFromSentenceOffsets(
  doc: Document,
  pieces: CleanPiece[],
  sentStart: number,
  sentEnd: number,
): Range | null {
  const startPiece = pieces.find((p) => sentStart >= p.start && sentStart < p.end);
  const endPiece = pieces.find((p) => sentEnd > p.start && sentEnd <= p.end);
  if (!startPiece || !endPiece) return null;

  const range = doc.createRange();

  if (startPiece.kind === 'text' && startPiece.textNode) {
    range.setStart(startPiece.textNode, sentStart - startPiece.start);
  } else if (startPiece.element) {
    const pos = childIndexOf(startPiece.element);
    if (!pos) return null;
    range.setStart(pos.parent, pos.index);
  }

  if (endPiece.kind === 'text' && endPiece.textNode) {
    range.setEnd(endPiece.textNode, sentEnd - endPiece.start);
  } else if (endPiece.element) {
    const pos = childIndexOf(endPiece.element);
    if (!pos) return null;
    range.setEnd(pos.parent, pos.index + 1);
  }

  return range;
}

/**
 * Dado un Range (palabra o selección parcial), lo expande a la oración
 * completa (o rango de oraciones) que lo contiene dentro del mismo bloque.
 */
export function expandRangeToSentence(sourceRange: Range, locale = 'en'): Range | null {
  const block = getBlockParent(sourceRange.commonAncestorContainer);
  if (!block) return null;

  const { text, pieces } = buildBlockMap(block);
  if (!text.trim() || pieces.length === 0) return null;

  const startOff = offsetOfDomPoint(pieces, sourceRange.startContainer, sourceRange.startOffset);
  const endOff = offsetOfDomPoint(pieces, sourceRange.endContainer, sourceRange.endOffset);
  if (startOff === null) return null;
  const effectiveEnd = endOff !== null && endOff > startOff ? endOff : startOff + 1;

  const sentences = segmentSentencesWithOffsets(text, locale);
  if (sentences.length === 0) return null;

  const firstSent =
    sentences.find((s) => startOff >= s.start && startOff <= s.end) ??
    sentences.find((s) => s.end >= startOff) ??
    sentences[sentences.length - 1]!;

  const lastSent =
    sentences.find((s) => effectiveEnd >= s.start && effectiveEnd <= s.end) ?? firstSent;

  const doc = block.ownerDocument ?? document;
  return domRangeFromSentenceOffsets(doc, pieces, firstSent.start, lastSent.end);
}

/** Obtiene un Range colapsado en las coordenadas de viewport `(x, y)`. */
export function caretRangeAtPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (cx: number, cy: number) => Range | null;
    caretPositionFromPoint?: (
      cx: number,
      cy: number,
    ) => { offsetNode: Node; offset: number } | null;
  };
  if (typeof doc.caretRangeFromPoint === 'function') {
    return doc.caretRangeFromPoint(x, y);
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      const r = document.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      r.collapse(true);
      return r;
    }
  }
  return null;
}

/** Localiza la oración completa bajo el toque/clic `(x, y)`. */
export function findSentenceRangeAtPoint(x: number, y: number, locale = 'en'): Range | null {
  const caret = caretRangeAtPoint(x, y);
  if (!caret) return null;
  return expandRangeToSentence(caret, locale);
}
