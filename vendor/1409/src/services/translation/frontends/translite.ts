import type { FrontendAdapter } from './types';

/**
 * TransLite — https://codeberg.org/gospodin/translite (pages/api.php).
 * GET {instancia}/api/translate?engine=E&sl=A&tl=B&text=T → TEXTO PLANO
 * (el parser imprime la traducción cruda, sin JSON). El engine viaja como
 * parámetro GET y config.php lo aplica por-request (google, deepl, yandex,
 * googleD, ddg, multi).
 */
export const transliteAdapter: FrontendAdapter = {
  id: 'translite',
  label: 'TransLite',

  buildUrl({ instance, engine, source, target, text }) {
    return (
      `${instance}/api/translate?engine=${encodeURIComponent(engine)}` +
      `&sl=${encodeURIComponent(source)}&tl=${encodeURIComponent(target)}` +
      `&text=${encodeURIComponent(text)}`
    );
  },

  parseTranslation(body, engine) {
    const translated = body.trim();
    if (!translated) {
      throw new Error(
        `TransLite (${engine}): empty translation (engine down on this instance?)`,
      );
    }
    return translated;
  },
};
