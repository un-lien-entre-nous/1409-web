import type { AppConfig, ExtractionBlock } from '~/core/domain';

import {
  charOffsetWithin,
  cleanupRange,
  extractCleanSelectionText,
  getBlockParent,
  rangeFromCharOffsets,
  splitRangeByBlocks,
  splitRangeByLinks,
  visibleRangeText,
} from '~/page/view/dom-utils';

import { cutEdgeContainers } from './cut-planner';
import { doTranslateBatch, doTranslatePhrase } from './interactive-pipeline';

/**
 * Ruta de frase para Ctrl+Shift+K (selecciones que no son palabras simples):
 *  1. captura la selección como OFFSETS DE CARACTER dentro del bloque raíz
 *     (inmunes a la divergencia de stringificación) y su texto en ESPACIO
 *     LIMPIO — los contenedores cubiertos aportan su ORIGINAL, porque…
 *  2. …se cortan los contenedores de borde PARCIALMENTE cubiertos (su resto
 *     no seleccionado se re-traduce como segmento propio) y cleanupRange
 *     revierte los cubiertos: capturar ANTES de esa limpieza dejaría los
 *     offsets rancios (la traducción mostrada y el original rara vez miden
 *     igual) y el guard abortaría SIEMPRE la re-traducción de una región ya
 *     traducida;
 *  3. reconstruye la selección por offsets — si el texto difiere del
 *     capturado, el texto CAMBIÓ bajo la selección y se aborta seguro;
 *  4. parte por bloques y por fronteras de enlace inline (los <a> sobreviven);
 *  5. un segmento → flujo frase; varios → batch.
 */
export async function doTranslateSelection(range: Range, config: AppConfig): Promise<void> {
  try {
    const root = getBlockParent(range.commonAncestorContainer);
    // null = geometría sin mapeo limpio (borde en contenedor de palabra o
    // back-showing): camino histórico con offsets vivos.
    const cleanText = extractCleanSelectionText(range);
    const rangeText = cleanText ?? range.toString();
    if (!rangeText.trim()) return;

    const startOff = charOffsetWithin(root, range.startContainer, range.startOffset);
    const endOff = startOff + rangeText.length;

    const edges = cutEdgeContainers(range);
    cleanupRange(range);

    const sourceRange = rangeFromCharOffsets(root, startOff, endOff);
    // Guard anti-stale: para la ruta limpia comparamos en espacio VISIBLE en
    // ambos lados (range.toString() de jsdom incluiría regiones display:none
    // que el espacio limpio jamás cosecha → falso aborto en tests y divergencia
    // de offsets en Chrome, donde toString las excluye y el guard era azaroso).
    const rebuilt = sourceRange
      ? cleanText !== null
        ? visibleRangeText(sourceRange)
        : sourceRange.toString()
      : null;
    if (!sourceRange || rebuilt !== rangeText) {
      console.debug('[1409] selection gesture: el texto cambió bajo la selección — abortado seguro');
      return;
    }

    const blocks = splitRangeByBlocks(sourceRange);
    const extractionMap: ExtractionBlock[] = [];
    if (edges.before) extractionMap.push(edges.before);
    const historyIndices: number[] = [];
    for (const blockRange of blocks) {
      for (const seg of splitRangeByLinks(blockRange)) {
        if (seg.range.toString().trim()) {
          historyIndices.push(extractionMap.length);
          extractionMap.push({ range: seg.range, text: seg.text });
        }
      }
    }
    if (edges.after) extractionMap.push(edges.after);

    if (extractionMap.length === 0) {
      console.debug('[1409] selection gesture: nada traducible en la selección');
      return;
    }
    if (extractionMap.length === 1) {
      await doTranslatePhrase(extractionMap[0]!.range, config);
    } else {
      await doTranslateBatch(extractionMap, config, historyIndices, rangeText);
    }
  } catch (err) {
    console.warn('[1409] translate-selection error:', err);
  }
}
