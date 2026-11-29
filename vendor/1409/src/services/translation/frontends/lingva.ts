import type { FrontendAdapter } from './types';

/**
 * Lingva — https://github.com/thedaviddelta/lingva-translate (REST API v1).
 * GET {instancia}/api/v1/{source}/{target}/{query} → JSON { translation }.
 * El texto viaja en la RUTA (encodeado), no en query params. Solo scrapea
 * Google Translate: el catálogo le fija un único engine. Un error del
 * upstream llega como 200 con { error: string } → se lanza igual.
 */
export const lingvaAdapter: FrontendAdapter = {
  id: 'lingva',
  label: 'Lingva',

  buildUrl({ instance, source, target, text }) {
    return `${instance}/api/v1/${encodeURIComponent(source)}/${encodeURIComponent(target)}/${encodeURIComponent(text)}`;
  },

  parseTranslation(body, engine) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new Error(`Lingva (${engine}): respuesta no-JSON`);
    }
    if (typeof data['error'] === 'string' && data['error']) {
      throw new Error(`Lingva (${engine}): ${data['error']}`);
    }
    const translated = data['translation'];
    if (typeof translated !== 'string' || !translated.trim()) {
      throw new Error(`Lingva (${engine}): empty translation`);
    }
    return translated;
  },
};
