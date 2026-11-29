import type { AppConfig } from '~/core/domain';
import type { ProviderStrategy } from '~/services/translation/types';

import { createHttpEngine } from '../engine-kit';
import { fetchWithTimeout } from '../http';

/**
 * Google Cloud Translation — DOS versiones según config.googleApiVersion:
 *  - v2 (clásica, solo key): GET /language/translate/v2?key=...
 *  - v3 (Cloud): POST /v3/projects/{projectId}/locations/global:translateText
 *    con la MISMA API key como query param; exige googleProjectId.
 */
async function callGoogleV2(
  text: string,
  source: string,
  target: string,
  key: string,
): Promise<string> {
  const url =
    `https://translation.googleapis.com/language/translate/v2` +
    `?q=${encodeURIComponent(text)}` +
    `&source=${encodeURIComponent(source)}` +
    `&target=${encodeURIComponent(target)}` +
    `&key=${encodeURIComponent(key)}`;
  const response = await fetchWithTimeout(url);
  if (!response.ok) {
    throw new Error(`Google API Error ${response.status}: ${response.statusText}`);
  }
  const data = (await response.json()) as {
    data?: { translations?: { translatedText?: string }[] };
  };
  return data.data?.translations?.[0]?.translatedText ?? '';
}

async function callGoogleV3(
  text: string,
  source: string,
  target: string,
  config: AppConfig,
): Promise<string> {
  const url =
    `https://translation.googleapis.com/v3/projects/` +
    `${encodeURIComponent(config.googleProjectId)}/locations/global:translateText` +
    `?key=${encodeURIComponent(config.googleKey)}`;
  const body: Record<string, unknown> = {
    targetLanguageCode: target,
    contents: [text],
  };
  if (source !== 'auto') body.sourceLanguageCode = source;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Google API Error ${response.status}: ${response.statusText}`);
  }
  const data = (await response.json()) as {
    translations?: { translatedText?: string }[];
  };
  return data.translations?.[0]?.translatedText ?? '';
}

async function callGoogleApi(
  text: string,
  source: string,
  target: string,
  config: AppConfig,
): Promise<string> {
  if (config.googleApiVersion === 'v3') return callGoogleV3(text, source, target, config);
  return callGoogleV2(text, source, target, config.googleKey);
}

export function createGoogleApiProvider(): ProviderStrategy {
  return createHttpEngine({
    label: '✅ Google Cloud Translation',
    call: callGoogleApi,
  });
}
