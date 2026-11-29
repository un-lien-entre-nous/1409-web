/**
 * Decisión pura y aislable: qué hacer con un click que aterriza sobre texto
 * fresco, sobre una traducción nuestra, o dentro de un hiperenlace.
 *
 * Reglas de contexto (empíricas):
 *  - `dblclick` NO se dispara sobre hiperenlaces si el primer click hace
 *    preventDefault (Chromium mata la generación del dblclick) — por eso los
 *    gestos sobre links usan clicks SIMPLES (Alt+click traduce; click sobre
 *    traducción de link la revuelve dejando el <a> pristino).
 *  - Debounces de 300 ms en flip y revert: un hábito de doble-click ni
 *    flippea dos veces ni navega el link recién revertido.
 *  - Un click que cierra/extiende una selección viva sobre la traducción es
 *    gesto de SELECCIÓN (copiar, etc.), nunca flip.
 */

export type ClickAction = 'none' | 'suppress' | 'translate' | 'flip' | 'revert';

export interface ClickDecisionInput {
  /** Alt pulsado durante el click. */
  altKey: boolean;
  /** El ancestro <a href> más cercano del target, o null (no-link). */
  anchor: Element | null;
  /** El ancestro contenedor-traducido más cercano, o null (texto fresco). */
  container: HTMLElement | null;
  /** `container.dataset.showing` ('front' = original, 'back' = traducido). */
  showing: string;
  /** El <a> ya aloja un contenedor cargando/traducido. */
  alreadyTranslating: boolean;
  /** El click cae dentro de la ventana de debounce de flip (300 ms). */
  recentlyFlipped: boolean;
  /** El <a> acaba de ver revertida su traducción (ventana de debounce). */
  recentlyReverted: boolean;
  /** El click cierra/extiende una selección de texto viva. */
  selectingText: boolean;
}

/**
 * Matriz (Alt primero; luego guardias de selección/debounce; luego estado):
 *  - Alt+click en link fresco → 'translate'; ya traduciéndose → 'suppress'
 *  - Alt+click en no-link → 'none' (lo cubre la vía Alt+dblclick)
 *  - selección viva sobre contenedor → 'suppress'
 *  - debounce de flip reciente → 'suppress'
 *  - sin contenedor: link recién revertido → 'suppress' (no navegar);
 *    resto → 'none' (default nativo: navegar, etc.)
 *  - contenedor en no-link → 'flip' (alterna libre)
 *  - contenedor en link: 'front' → 'none' (navega); 'back' → 'revert'
 *    (la traducción se elimina y el <a> queda pristino)
 */
export function decideClickAction(input: ClickDecisionInput): ClickAction {
  const {
    altKey,
    anchor,
    container,
    showing,
    alreadyTranslating,
    recentlyFlipped,
    recentlyReverted,
    selectingText,
  } = input;

  if (altKey) {
    if (!anchor) return 'none';
    return alreadyTranslating ? 'suppress' : 'translate';
  }

  if (selectingText) return 'suppress';
  if (recentlyFlipped) return 'suppress';
  if (!container) return anchor && recentlyReverted ? 'suppress' : 'none';
  if (!anchor) return 'flip';
  if (showing === 'front') return 'none';
  return 'revert';
}
