import type { AppConfig } from '~/core/domain';
import type { ProviderStrategy } from '~/services/translation/types';

import { createHttpEngine } from '../engine-kit';
import { fetchWithTimeout } from '../http';

/**
 * Microsoft Translator espera 'zh-Hans' / 'zh-Hant' para chino; el resto de
 * providers aceptan 'zh' / 'zh-TW'. Compartido por Azure y microsoft-free.
 */
export function normalizeAzureLang(code: string): string {
  if (code === 'zh') return 'zh-Hans';
  if (code === 'zh-TW') return 'zh-Hant';
  return code;
}

/** Microsoft Translator API oficial de Azure (requiere key y región). */
async function callAzureTranslator(
  text: string,
  source: string,
  target: string,
  config: AppConfig,
): Promise<string> {
  const fromParam =
    source !== 'auto' ? `&from=${encodeURIComponent(normalizeAzureLang(source))}` : '';
  const url =
    `https://api.cognitive.microsofttranslator.com/translate` +
    `?api-version=3.0&to=${encodeURIComponent(normalizeAzureLang(target))}${fromParam}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': config.microsoftKey,
      'Ocp-Apim-Subscription-Region': config.microsoftRegion,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([{ Text: text }]),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Microsoft API Error ${response.status}: ${body.slice(0, 200)}`);
  }
  const data = (await response.json()) as Array<{ translations?: Array<{ text?: string }> }>;
  return data[0]?.translations?.[0]?.text ?? '';
}

export function createAzureProvider(): ProviderStrategy {
  return createHttpEngine({
    label: '✅ Microsoft Translator (API)',
    call: callAzureTranslator,
  });
}
