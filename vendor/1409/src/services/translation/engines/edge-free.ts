import type { ProviderStrategy } from '~/services/translation/types';

import { createHttpEngine } from '../engine-kit';
import { fetchWithTimeout } from '../http';
import { normalizeAzureLang } from './azure';

/**
 * DORMANTE (ago-2026): Microsoft retiró el endpoint de auth del flujo Edge
 * (`edge.microsoft.com/translate/auth` → 404 para todo cliente). El provider
 * sigue registrado para compatibilidad de tipos y la migración de config
 * desvía las configuraciones guardadas a google-free. El código se conserva
 * por si la comunidad encuentra un flujo equivalente — y porque es el único
 * engine con batch array-nativo sobre la Translator API.
 */

let cachedToken = '';
let tokenExpiresAt = 0;

export function _resetTokenForTest(): void {
  cachedToken = '';
  tokenExpiresAt = 0;
}

/** Token JWT del flujo Edge, cacheado 25 s a nivel de módulo (SW stateful). */
async function fetchEdgeToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiresAt) return cachedToken;
  const response = await fetchWithTimeout('https://edge.microsoft.com/translate/auth');
  if (!response.ok) throw new Error(`Microsoft Free Token Error ${response.status}`);
  cachedToken = await response.text();
  tokenExpiresAt = Date.now() + 25000;
  return cachedToken;
}

/**
 * Request núcleo array-nativa: la Translator API acepta un body de elementos
 * {Text} y devuelve un resultado por elemento, EN ORDEN — un chunk entero de
 * modo página cuesta UNA llamada HTTP. Un 401 (token caducado) repide UNA vez
 * con token fresco.
 */
async function callEdgeBatch(texts: string[], source: string, target: string): Promise<string[]> {
  const token = await fetchEdgeToken();
  const fromParam =
    source !== 'auto' ? `&from=${encodeURIComponent(normalizeAzureLang(source))}` : '';
  const url =
    `https://api-edge.cognitive.microsofttranslator.com/translate` +
    `?api-version=3.0&to=${encodeURIComponent(normalizeAzureLang(target))}${fromParam}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'accept-language': 'en-US,en;q=0.9',
    },
    body: JSON.stringify(texts.map((text) => ({ Text: text }))),
  });
  if (response.status === 401) {
    cachedToken = '';
    tokenExpiresAt = 0;
    return callEdgeBatch(texts, source, target);
  }
  if (!response.ok) throw new Error(`Microsoft Free Error ${response.status}`);
  const data = (await response.json()) as Array<{ translations?: Array<{ text?: string }> }>;
  return texts.map((_, i) => data[i]?.translations?.[0]?.text ?? '');
}

export function createEdgeFreeProvider(): ProviderStrategy {
  return createHttpEngine({
    label: '✅ Microsoft Translator (free)',
    call: async (text, source, target) => {
      const [result = ''] = await callEdgeBatch([text], source, target);
      return result;
    },
    translateBatch: (texts, source, target) => callEdgeBatch(texts, source, target),
  });
}
