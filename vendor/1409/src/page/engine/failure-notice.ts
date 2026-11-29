import { showPageNotice } from '~/page/view/page-badge';

/**
 * Visibilidad honesta de fallos de la cadena de fallback: cuando el service
 * worker responde `{ error }` (cadena entera agotada), el gesto restaura el
 * original Y muestra un aviso transitorio — el usuario siempre sabe por qué.
 *
 * NO se avisa cuando: message-link devolvió null (extensión muerta: el reload
 * badge de safeSend ya informa), fallos parciales por ítem de batch (cada
 * ítem restaura su original), ni en autopilot (tiene su propio aviso).
 *
 * El cooldown evita duplicar el aviso cuando un mismo gesto falla en varias
 * piezas (p. ej. cut: selección + fragmentos a la vez).
 */
const PROVIDER_DOWN_NOTICE = '⚠ No se pudo traducir — proveedor caído';
const NOTICE_COOLDOWN_MS = 5000;

let lastNoticeAt = 0;

/** Devuelve true si `res` era una respuesta de error del SW (cadena agotada). */
export function noticeChainFailure(res: unknown): boolean {
  if (!res || typeof res !== 'object' || !('error' in res)) return false;
  const now = Date.now();
  if (now - lastNoticeAt < NOTICE_COOLDOWN_MS) return true;
  lastNoticeAt = now;
  showPageNotice(PROVIDER_DOWN_NOTICE);
  return true;
}

/** Reset para aislar tests. */
export function _resetFailureNoticeForTest(): void {
  lastNoticeAt = 0;
}
