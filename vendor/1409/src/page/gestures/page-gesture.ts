import { PAGE_TRANSLATION } from '~/core/config';
import type { AppConfig } from '~/core/domain';

import { doTranslatePage, isPageRunActive } from '~/page/engine/page-runner';
import { disableAutoPage, enableAutoPage, isAutoPageEnabled } from '~/page/autopilot/page-auto';
import { showPageNotice } from '~/page/view/page-badge';

/**
 * Ctrl+Shift+L: toggle de auto-traducción de página. La primera pulsación
 * traduce cada bloque visible Y ARMA el autopilot; la segunda en reposo lo
 * desarma (las traducciones existentes permanecen y siguen flipeándose); una
 * pulsación a mitad de run se ignora. Campos editables ignorados.
 */
export function handlePageShortcut(
  e: KeyboardEvent,
  config: AppConfig,
  getConfig: () => AppConfig,
): void {
  if (!config.enabled || !e.ctrlKey || !e.shiftKey) return;
  if (e.key.toLowerCase() !== PAGE_TRANSLATION.SHORTCUT_KEY) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.('input, textarea, [contenteditable]')) return;
  e.preventDefault();

  if (isAutoPageEnabled()) {
    if (isPageRunActive()) return;
    disableAutoPage();
    showPageNotice('Auto-traducción desactivada');
    return;
  }
  enableAutoPage(getConfig);
  void doTranslatePage(getConfig(), {
    spans: true,
    finishLabel: '✓ Página traducida · auto activada',
  });
}
