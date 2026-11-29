import type { FrontendAdapter } from './types';

/**
 * SimplyTranslate — https://codeberg.org/SimpleWeb/SimplyTranslate-Web (api.md).
 * GET {instancia}/api/translate/?engine=E&from=A&to=B&text=T → JSON con la
 * traducción en 'translated_text' (con UNDERSCORE). La ruta oficial lleva
 * BARRA FINAL ('/api/translate/') — las instancias la sirven igual sin ella,
 * pero el contrato documentado manda.
 */
export const simplytranslateAdapter: FrontendAdapter = {
  id: 'simplytranslate',
  label: 'SimplyTranslate',

  buildUrl({ instance, engine, source, target, text }) {
    return (
      `${instance}/api/translate/?engine=${encodeURIComponent(engine)}` +
      `&from=${encodeURIComponent(source)}&to=${encodeURIComponent(target)}` +
      `&text=${encodeURIComponent(text)}`
    );
  },

  parseTranslation(body, engine) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new Error(`SimplyTranslate (${engine}): respuesta no-JSON`);
    }
    const translated = data['translated_text'];
    if (typeof translated !== 'string' || !translated.trim()) {
      throw new Error(
        `SimplyTranslate (${engine}): empty translation (engine down on this instance?)`,
      );
    }
    return translated;
  },
};
