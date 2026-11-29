/**
 * Identidad del producto — fuente única de la marca.
 * Manifest (wxt.config.ts), popup, UI in-page y prompt del LLM consumen esto.
 */
export const PRODUCT_NAME = '1409';

export const PRODUCT_TAGLINE = 'Traducción contextual con IA';

export const PRODUCT_DESCRIPTION =
  'Traduce palabras y frases con IA contextual directamente en la página.';

/** Aviso visible cuando la extensión se actualiza y la pestaña queda huérfana. */
export function reloadNoticeText(): string {
  return `⚠ ${PRODUCT_NAME} se actualizó — recarga la página (F5) para seguir traduciendo`;
}
