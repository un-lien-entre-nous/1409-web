import { API } from '~/core/config';

/**
 * Único punto de entrada HTTP de los providers: toda request sale con el
 * timeout de conexión compartido (15 s) para que un servidor lento nunca
 * deje colgada una traducción. El formateo de errores es responsabilidad de
 * cada provider — su texto engancha con el regex de errores transitorios de
 * la cadena de fallback (`Error 5xx|429|timeout|failed to fetch|...`).
 */
export function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(API.CONNECTION_TIMEOUT) });
}
