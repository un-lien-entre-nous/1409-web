/**
 * iframe-theme-sync.ts — Sincroniza el tema activo del lector (Claro / Sepia /
 * Noche) y el modo embebido antes del primer pintado en popup, vocabulario y
 * opciones, evitando destellos blancos y unificando el lenguaje visual.
 */

const TYPO_PREFS_KEY = '__tr1409_web_typo_v1';

export function installIframeThemeSync(): void {
  const root = document.documentElement;
  const isEmbedded = Boolean(window.parent && window.parent !== window);
  root.dataset.embedded = isEmbedded ? '1' : '0';

  const applySavedTheme = (): void => {
    try {
      const raw = localStorage.getItem(TYPO_PREFS_KEY);
      if (!raw) {
        root.dataset.readerTheme = 'light';
        return;
      }
      const parsed = JSON.parse(raw) as { theme?: string };
      root.dataset.readerTheme =
        parsed.theme === 'sepia' || parsed.theme === 'dark' ? parsed.theme : 'light';
    } catch {
      root.dataset.readerTheme = 'light';
    }
  };

  applySavedTheme();

  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; theme?: string } | null;
    if (data?.type === 'tr1409:reader-theme' && typeof data.theme === 'string') {
      root.dataset.readerTheme =
        data.theme === 'sepia' || data.theme === 'dark' ? data.theme : 'light';
    }
  });

  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === TYPO_PREFS_KEY) applySavedTheme();
  });
}
