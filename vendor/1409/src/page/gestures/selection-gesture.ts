import { WORD_RE } from '~/core/languages';
import { shouldRouteAsPhrase } from '~/core/text';
import type { AppConfig } from '~/core/domain';

import { doTranslateCut } from '~/page/engine/cut-flow';
import { planCut, startsInsideBackContainer } from '~/page/engine/cut-planner';
import { doTranslate } from '~/page/engine/interactive-pipeline';
import { doTranslateSelection } from '~/page/engine/selection-flow';
import { extractContext, normalizeRange } from '~/page/view/dom-utils';
import { selectedRange } from '~/page/view/selection';
import { showPageNotice } from '~/page/view/page-badge';

/**
 * Ctrl+Shift+K: traduce la selección. Router palabra/frase:
 *  - palabra simple → flujo palabra con contexto (o cut si cae dentro de una
 *    traducción propia front-showing);
 *  - frase → flujo frase (o cut); la ruta clásica re-localiza por offsets.
 */
export function handleSelectionShortcut(e: KeyboardEvent, config: AppConfig): void {
  if (!config.enabled || !e.ctrlKey || !e.shiftKey) return;
  if (e.key !== 'K' && e.key !== 'k') return;
  e.preventDefault();

  const sel = getSelection();
  const selected = selectedRange(sel);
  if (!selected) {
    if (sel?.toString().trim()) showPageNotice('No se pudo leer la selección');
    else console.debug('[1409] phrase shortcut: no hay nada seleccionado');
    return;
  }

  const text = selected.toString().trim();
  if (!text) {
    console.debug('[1409] phrase shortcut: la selección stringifica a vacío');
    return;
  }

  const range = normalizeRange(selected);

  if (WORD_RE.test(text) && !shouldRouteAsPhrase(text)) {
    const cut = planCut(range);
    if (cut) {
      getSelection()?.removeAllRanges();
      void doTranslateCut(cut, config, 'word');
      return;
    }
    // Nunca destruir una traducción visible para descubrir que no hay nada.
    if (startsInsideBackContainer(range)) return;
    void doTranslate(range, text, extractContext(range, text), config);
    return;
  }

  // Quita el highlight visible ANTES de mutar el DOM (sin parpadeo).
  getSelection()?.removeAllRanges();

  const cut = planCut(range);
  if (cut) {
    void doTranslateCut(cut, config, 'phrase');
    return;
  }

  void doTranslateSelection(range, config);
}
