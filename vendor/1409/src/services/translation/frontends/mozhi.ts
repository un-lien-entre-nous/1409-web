import type { FrontendAdapter } from './types';

/**
 * Mozhi — https://codeberg.org/aryak/mozhi (API documentada en /swagger).
 * GET {instancia}/api/translate?engine=E&from=A&to=B&text=T → JSON con la
 * traducción en 'translated-text' (con GUION, no underscore: drift histórico
 * frecuente entre forks).
 */
export const mozhiAdapter: FrontendAdapter = {
  id: 'mozhi',
  label: 'Mozhi',

  buildUrl({ instance, engine, source, target, text }) {
    return (
      `${instance}/api/translate?engine=${encodeURIComponent(engine)}` +
      `&from=${encodeURIComponent(source)}&to=${encodeURIComponent(target)}` +
      `&text=${encodeURIComponent(text)}`
    );
  },

  parseTranslation(body, engine) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new Error(`Mozhi (${engine}): respuesta no-JSON`);
    }
    const translated = data['translated-text'];
    if (typeof translated !== 'string' || !translated.trim()) {
      throw new Error(
        `Mozhi (${engine}): empty translation (engine down on this instance?)`,
      );
    }
    return translated;
  },
};
