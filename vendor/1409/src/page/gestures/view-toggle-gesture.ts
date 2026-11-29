import { VIEW_TOGGLE } from '~/core/config';
import type { AppConfig } from '~/core/domain';

import { setAllContainersFace } from '~/page/view/containers';
import { showPageNotice } from '~/page/view/page-badge';

/**
 * Ctrl+Shift+1 / Ctrl+Shift+2 — interruptores globales de vista sobre las
 * traducciones YA hechas: todas a la cara ORIGINAL o todas a la TRADUCIDA.
 * Cubren palabra (Alt+doble-clic), frase (Ctrl+Shift+K), cut y página
 * (Ctrl+Shift+L) porque todos comparten el registro de contenedores.
 * Interruptor puntual, sin modo persistente.
 *
 * Se empareja por e.code (Digit1/Digit2/Numpad): físico y layout-agnóstico —
 * con Shift pulsado, e.key sería '!' o '"' según el mapa del teclado.
 */
export function handleViewToggleShortcut(e: KeyboardEvent, config: AppConfig): void {
  if (!config.enabled || !e.ctrlKey || !e.shiftKey) return;
  const digit = /^Digit[12]$/.test(e.code) || /^Numpad[12]$/.test(e.code) ? e.code.slice(-1) : '';
  if (digit !== VIEW_TOGGLE.ORIGINAL_KEY && digit !== VIEW_TOGGLE.TRANSLATED_KEY) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.('input, textarea, [contenteditable]')) return;
  e.preventDefault();

  const translated = digit === VIEW_TOGGLE.TRANSLATED_KEY;
  setAllContainersFace(translated ? 'back' : 'front');
  showPageNotice(translated ? 'Traducciones visibles' : 'Originales visibles');
}
