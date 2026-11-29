/**
 * http-cors.ts — Reemplazo transparente de `~/services/translation/http` vía
 * alias de compilación (sin tocar `vendor/1409/`).
 *
 * 1. Siempre intenta primero `fetch` directo con el timeout oficial de 1409.
 * 2. Si el navegador lanza `TypeError` por bloqueo CORS *únicamente* en una
 *    petición GET pública sin credenciales ni API keys en query/headers (los
 *    front-ends gratuitos Mozhi / SimplyTranslate / Lingva / TransLite),
 *    reintenta por cascada CORS sin exponer secretos jamás.
 */

import { API } from '~/core/config';
import { getRawCorsHops } from './cors-proxies';

const SECRET_QUERY_RE = /(?:^|[?&])(key|api_key|apikey|token|access_token|secret|auth)=/i;

function hasSensitiveData(url: string, init: RequestInit): boolean {
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET') return true;
  if (init.body != null) return true;
  if (SECRET_QUERY_RE.test(url)) return true;

  // Google Translate directo (gtx) y APIs locales (localhost/127.0.0.1) no deben
  // pasar por proxies externos.
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'translate.googleapis.com'
    ) {
      return true;
    }
  } catch {
    return true;
  }

  const headers = init.headers;
  if (!headers) return false;
  const checkKey = (k: string): boolean =>
    /^(authorization|ocp-apim-subscription-key|x-api-key|api-key|cookie)$/i.test(k.trim());

  if (headers instanceof Headers) {
    let sensitive = false;
    headers.forEach((_v, k) => {
      if (checkKey(k)) sensitive = true;
    });
    return sensitive;
  }
  if (Array.isArray(headers)) {
    return headers.some(([k]) => checkKey(k));
  }
  return Object.keys(headers).some(checkKey);
}

function isLikelyCorsOrNetworkTypeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name ?? '';
  if (name === 'AbortError' || name === 'TimeoutError') return false;
  const msg = err instanceof Error ? err.message : String(err);
  return err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg);
}

export async function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  const timeoutMs = API.CONNECTION_TIMEOUT;
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (directErr) {
    if (!isLikelyCorsOrNetworkTypeError(directErr) || hasSensitiveData(url, init)) {
      throw directErr;
    }

    const hops = getRawCorsHops();
    let lastErr: unknown = directErr;
    for (const hop of hops) {
      try {
        const proxiedUrl = hop.buildUrl(url);
        const res = await fetch(proxiedUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(Math.min(timeoutMs, 9000)),
        });
        if (res.ok) return res;
        lastErr = new Error(`${hop.name} HTTP ${res.status}`);
      } catch (hopErr) {
        lastErr = hopErr;
      }
    }
    throw lastErr instanceof Error ? lastErr : directErr;
  }
}
