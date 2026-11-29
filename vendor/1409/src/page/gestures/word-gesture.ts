import { WORD_CHAR_RE, WORD_RE } from '~/core/languages';
import { shouldRouteAsPhrase } from '~/core/text';
import type { AppConfig } from '~/core/domain';

import { planCut, startsInsideBackContainer, startsInsideLoading } from '~/page/engine/cut-planner';
import { doTranslateCut } from '~/page/engine/cut-flow';
import { doTranslate, doTranslatePhrase } from '~/page/engine/interactive-pipeline';
import {
  cleanupRange,
  expandRangeAcrossSoftHyphens,
  extractContext,
  findTextInBlock,
  getBlockParent,
  normalizeRange,
  siteCharOffsetWithin,
} from '~/page/view/dom-utils';
import { showPageNotice } from '~/page/view/page-badge';
import { selectedRange } from '~/page/view/selection';

/**
 * Aviso de aborto con cooldown: los gestos que se IGNORAN (palabra ya en
 * vuelo, ya traducida, no re-localizable) antes morían en console.debug —
 * el usuario veía el clic y cero reacción («la extensión ni se inmutó»).
 */
let lastAbortNoticeAt = 0;
const ABORT_NOTICE_COOLDOWN_MS = 2000;

function noticeAbort(text: string): void {
  const now = Date.now();
  if (now - lastAbortNoticeAt < ABORT_NOTICE_COOLDOWN_MS) return;
  lastAbortNoticeAt = now;
  showPageNotice(text);
}

/** Reset del cooldown para aislar tests. */
export function _resetAbortNoticeForTest(): void {
  lastAbortNoticeAt = 0;
}

/**
 * Gesto de palabra: Alt+doble-click (no-links, la selección nativa de palabra
 * ya está formada) y Alt+click (links, donde la selección se construye por
 * coordenadas por debajo). Ambos caen al mismo pipeline de palabra.
 */

function caretRangeFromPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => CaretPosition | null;
  };
  if (doc.caretRangeFromPoint) return doc.caretRangeFromPoint(x, y);
  if (doc.caretPositionFromPoint) {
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

/**
 * Construye una selección de palabra en coordenadas de viewport (para links,
 * donde el navegador no forma selección con Alt+click): del caret se expande
 * por caracteres-de-palabra hacia ambos lados.
 */
function selectWordAtPoint(x: number, y: number, sel: Selection): string | null {
  const caret = caretRangeFromPoint(x, y);
  if (!caret) return null;
  const node = caret.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent ?? '';
  let start = caret.startOffset;
  let end = caret.startOffset;
  while (start > 0 && WORD_CHAR_RE.test(text.charAt(start - 1))) start--;
  while (end < text.length && WORD_CHAR_RE.test(text.charAt(end))) end++;
  if (end <= start) return null;
  const wordRange = document.createRange();
  wordRange.setStart(node, start);
  wordRange.setEnd(node, end);
  sel.removeAllRanges();
  sel.addRange(wordRange);
  return text.slice(start, end);
}

/**
 * Traduce la palabra en las coordenadas dadas. El wrapper del link se
 * preserva: findTextInBlock re-acota el range dentro del text node del <a>
 * antes de inyectar.
 */
export async function translateWordAtPoint(
  x: number,
  y: number,
  config: AppConfig,
): Promise<void> {
  const sel = getSelection();
  if (!sel) return;

  let word = sel.toString().trim();
  if (!word) word = selectWordAtPoint(x, y, sel) ?? '';
  if (!word) {
    console.debug('[1409] word gesture: no hay palabra en el punto del click');
    return;
  }
  const selected = selectedRange(sel);
  if (!selected) {
    noticeAbort('No se pudo leer la selección');
    return;
  }

  // Un doble click junto a un soft hyphen (U+00AD) selecciona solo PARTE de
  // la palabra: expandir primero para traducirla entera.
  expandRangeAcrossSoftHyphens(selected);
  word = selected.toString().trim();
  if (!WORD_RE.test(word)) {
    console.debug('[1409] word gesture: no es una palabra —', word.slice(0, 60));
    return;
  }

  // Sobre una traducción visible (back) no hay nada útil que traducir.
  if (startsInsideBackContainer(selected)) {
    console.debug('[1409] word gesture: el objetivo ya es una traducción');
    noticeAbort('Ya muestra la traducción');
    return;
  }

  // Ya en vuelo (doble-clic repetido sobre la misma palabra): la primera
  // request sigue viva — anidar otro loading corruptaría el linaje. Los
  // loading spans MUESTRAN la palabra original: sin aviso, el usuario cree
  // que la extensión «ni se inmutó».
  if (startsInsideLoading(selected)) {
    console.debug('[1409] word gesture: la palabra ya está en vuelo (loading)');
    noticeAbort('Ya en vuelo — espera la traducción');
    return;
  }

  const range = normalizeRange(selected);

  // Gesto estrictamente dentro de una traducción propia mostrando el original.
  const cut = planCut(range);
  if (cut) {
    getSelection()?.removeAllRanges();
    await doTranslateCut(cut, config, shouldRouteAsPhrase(word) ? 'phrase' : 'word');
    return;
  }

  // Escrituras sin espacios: la "palabra" puede ser una frase entera → vía frase.
  if (shouldRouteAsPhrase(word)) {
    cleanupRange(range);
    await doTranslatePhrase(range, config);
    return;
  }

  const root = getBlockParent(range.commonAncestorContainer);
  // Pista en el MISMO espacio filtrado de findTextInBlock (sin texto de la
  // UI propia): si la pista contara lo que la búsqueda salta, quedaría
  // desplazada y el desempate elegiría OTRA ocurrencia de la palabra.
  const afterOffset = siteCharOffsetWithin(root, range.startContainer, range.startOffset);

  const touched = cleanupRange(range);

  // Sin contenedores revertidos, el range del usuario ES la verdad — la
  // re-localización solo introduce riesgo de salto de ocurrencia. Solo cuando
  // el cleanup mutó (la geometría cambió bajo la selección) se re-busca.
  const cleanRange = touched ? findTextInBlock(root, word, afterOffset) : range;
  if (!cleanRange || !cleanRange.toString().trim()) {
    console.debug('[1409] word gesture: palabra no re-localizada tras cleanup —', word.slice(0, 60));
    noticeAbort('No se re-localizó la palabra');
    return;
  }

  const cleanWord = cleanRange.toString().trim();
  const context = extractContext(cleanRange, cleanWord);
  await doTranslate(cleanRange, cleanWord, context, config, afterOffset);
}
