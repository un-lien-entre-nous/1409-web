import type { ProviderStrategy } from '~/services/translation/types';

import { createHttpEngine } from '../engine-kit';
import { fetchWithTimeout } from '../http';

/**
 * Google Translate gratuito: endpoint no-oficial "gtx" de translate_a
 * (scraping). Sin key, sin cuenta. Respuesta JSON anidada de segmentos de
 * frase que se concatenan por su primer campo:
 *   [ [ [ "traducción", "original", ... ], ... ], ... ]
 */
async function callGoogleFree(text: string, source: string, target: string): Promise<string> {
  const url =
    `https://translate.googleapis.com/translate_a/single` +
    `?client=gtx&dt=t` +
    `&sl=${encodeURIComponent(source)}` +
    `&tl=${encodeURIComponent(target)}` +
    `&q=${encodeURIComponent(text)}`;
  const response = await fetchWithTimeout(url);
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Google Free Error ${response.status}: ${body.slice(0, 200)}`);
  }
  const data = (await response.json()) as Array<unknown>;
  const sentences = data[0] as Array<unknown> | undefined;
  if (!sentences) return '';
  return sentences
    .map((segment) => (segment as Array<unknown>)[0])
    .filter(Boolean)
    .join('');
}

export function createGoogleFreeProvider(): ProviderStrategy {
  return createHttpEngine({
    label: '✅ Google Translate (free)',
    call: (text, source, target) => callGoogleFree(text, source, target),
  });
}
