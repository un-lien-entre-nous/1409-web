import type { AppConfig } from '~/core/domain';
import type { ProviderStrategy } from '~/services/translation/types';

import { createHttpEngine } from '../engine-kit';
import { fetchWithTimeout } from '../http';

/**
 * Yandex Cloud Translate v2 (https://translate.api.cloud.yandex.net).
 * Autenticación por API KEY del catálogo del usuario vía header
 * 'Authorization: Api-Key ...' (alternativa a IAM token: no caduca). El
 * folderId es obligatorio para facturación. El idioma origen se omite con
 * 'auto' — el servicio detecta y reporta en la respuesta.
 */
async function callYandexCloud(
  text: string,
  source: string,
  target: string,
  config: AppConfig,
): Promise<string> {
  const body: Record<string, unknown> = {
    folderId: config.yandexFolderId,
    targetLanguageCode: target,
    texts: [text],
  };
  if (source !== 'auto') body.sourceLanguageCode = source;
  const response = await fetchWithTimeout(
    'https://translate.api.cloud.yandex.net/translate/v2/translate',
    {
      method: 'POST',
      headers: {
        Authorization: `Api-Key ${config.yandexKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 200);
    throw new Error(`Yandex Cloud Error ${response.status}: ${detail}`);
  }
  const data = (await response.json()) as { translations?: Array<{ text?: string }> };
  return data.translations?.[0]?.text ?? '';
}

export function createYandexCloudProvider(): ProviderStrategy {
  return createHttpEngine({
    label: '✅ Yandex Cloud Translate',
    call: callYandexCloud,
  });
}
