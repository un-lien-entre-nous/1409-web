/**
 * Catálogo de FRONT-ENDS proxy de traducción gratuita — SOLO datos.
 *
 * Un front-end es un servicio web autoalojable que expone una API GET abierta
 * sobre uno o varios MOTORS de traducción (Google, DeepL, Yandex...). La
 * extensión habla directamente con la API de cada instancia, sin key ni cuenta.
 * Fuente de verdad por front-end:
 *   - Mozhi           https://codeberg.org/aryak/mozhi            (/swagger)
 *   - SimplyTranslate https://codeberg.org/SimpleWeb/SimplyTranslate-Web (api.md)
 *   - Lingva          https://github.com/thedaviddelta/lingva-translate
 *   - TransLite       https://codeberg.org/gospodin/translite     (pages/api.php)
 *
 * Convenciones del catálogo:
 *  - Solo instancias HTTPS normales: las .onion/.i2p exigen proxy dedicado y
 *    no funcionan en un fetch de extensión sin configuración extra.
 *  - El orden de instancias es el orden de preferencia (primera = default).
 *  - Los ids de engine son los LITERALES que cada API espera en su parámetro
 *    (p. ej. Mozhi usa 'libretranslate', SimplyTranslate usa 'libre').
 */

// ---------------------------------------------------------------------------
// Ids literales
// ---------------------------------------------------------------------------

export const FRONTEND_IDS = ['mozhi', 'simplytranslate', 'lingva', 'translite'] as const;
export type FrontendId = (typeof FRONTEND_IDS)[number];

export interface ProxyEngine {
  /** Id literal que el front-end espera en su parámetro de engine. */
  id: string;
  label: string;
}

export interface FrontendSpec {
  id: FrontendId;
  name: string;
  engines: readonly ProxyEngine[];
  defaultEngine: string;
  defaultInstance: string;
  instances: readonly string[];
}

// ---------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------

export const FRONTEND_CATALOG: Record<FrontendId, FrontendSpec> = {
  mozhi: {
    id: 'mozhi',
    name: 'Mozhi',
    engines: [
      { id: 'google', label: 'Google Translate' },
      { id: 'reverso', label: 'Reverso' },
      { id: 'deepl', label: 'DeepL' },
      { id: 'libretranslate', label: 'LibreTranslate' },
      { id: 'yandex', label: 'Yandex' },
      { id: 'mymemory', label: 'MyMemory' },
      { id: 'duckduckgo', label: 'DuckDuckGo' },
    ],
    defaultEngine: 'google',
    defaultInstance: 'https://mozhi.adminforge.de',
    // Orden = preferencia; las 8 primeras verificadas vivas (ago-2026),
    // las degradadas/muertas al final. r4fo usa su dominio FINAL real:
    // mozhi.r4fo.com redirige a translate.r4fo.com y el redirect rompía
    // el host_permission.
    instances: [
      'https://mozhi.adminforge.de',
      'https://mozhi.ducks.party',
      'https://mozhi.pussthecat.org',
      'https://translate.privacyredirect.com',
      'https://mozhi.canine.tools',
      'https://mzh.dc09.xyz',
      'https://mozhi.bloat.cat',
      'https://mozhi.catsarch.com',
      'https://mozhi.aryak.me',
      'https://translate.projectsegfau.lt',
      'https://translate.r4fo.com',
      'https://translate.nerdvpn.de',
    ],
  },

  simplytranslate: {
    id: 'simplytranslate',
    name: 'SimplyTranslate',
    engines: [
      { id: 'google', label: 'Google Translate' },
      { id: 'libre', label: 'LibreTranslate' },
      { id: 'deepl', label: 'DeepL' },
      { id: 'iciba', label: 'ICIBA' },
      { id: 'reverso', label: 'Reverso' },
    ],
    defaultEngine: 'google',
    defaultInstance: 'https://simplytranslate.org',
    // Verificación en vivo (ago-2026): las 4 primeras responden; el resto
    // por timeout o upstream roto — se mantienen listadas (reviven) al final.
    instances: [
      'https://simplytranslate.org',
      'https://st.privacydev.net',
      'https://simplytranslate.ducks.party',
      'https://translate.privacyredirect.com',
      'https://translate.projectsegfau.lt',
      'https://simplytranslate.pussthecat.org',
      'https://st.tiekoetter.com',
      'https://translate.bus-hit.me',
      'https://simplytranslate.manerakai.com',
      'https://translate.jae.fi',
    ],
  },

  lingva: {
    id: 'lingva',
    name: 'Lingva',
    // Lingva solo scrapea Google Translate: un engine, sin matriz.
    engines: [{ id: 'google', label: 'Google Translate' }],
    defaultEngine: 'google',
    defaultInstance: 'https://lingva.ml',
    instances: [
      'https://lingva.ml',
      'https://lingva.lunar.icu',
      'https://translate.plausibility.cloud',
      'https://translate.projectsegfau.lt',
      'https://translate.dr460nf1r3.org',
      'https://lingva.garudalinux.org',
      'https://translate.jae.fi',
      'https://translate.igna.wtf',
    ],
  },

  translite: {
    id: 'translite',
    name: 'TransLite',
    engines: [
      { id: 'google', label: 'Google Translate' },
      { id: 'deepl', label: 'DeepL' },
      { id: 'yandex', label: 'Yandex' },
      { id: 'googleD', label: 'Google Dictionary' },
      { id: 'ddg', label: 'DuckDuckGo' },
      { id: 'multi', label: 'Multi-engine' },
    ],
    defaultEngine: 'google',
    defaultInstance: 'https://tl.bloat.cat',
    // Verificación en vivo (ago-2026): las 4 primeras traducen limpio;
    // tl2 sirve HTML de error y fedi.run no responde.
    instances: [
      'https://tl.bloat.cat',
      'https://tl.dc09.xyz',
      'https://tl.maid.zone',
      'https://t.opnxng.com',
      'https://tl2.bloat.cat',
      'https://translite.fedi.run',
    ],
  },
};

/** Lista plana de specs (iteración estable en UI). */
export const FRONTENDS: readonly FrontendSpec[] = FRONTEND_IDS.map((id) => FRONTEND_CATALOG[id]);

// ---------------------------------------------------------------------------
// Ids de provider compuestos: '{frontend}:{engine}'
// ---------------------------------------------------------------------------

export type ProxyProviderId = `${FrontendId}:${string}`;

export function proxyProviderId(frontend: FrontendId, engine: string): ProxyProviderId {
  return `${frontend}:${engine}`;
}

export function parseProxyProviderId(id: string): { frontend: FrontendId; engine: string } | null {
  const sep = id.indexOf(':');
  if (sep <= 0) return null;
  const frontend = id.slice(0, sep);
  if (!FRONTEND_IDS.includes(frontend as FrontendId)) return null;
  return { frontend: frontend as FrontendId, engine: id.slice(sep + 1) };
}

/** ¿El engine existe en el catálogo del front-end? */
export function isValidEngine(frontend: FrontendId, engine: string): boolean {
  return FRONTEND_CATALOG[frontend].engines.some((e) => e.id === engine);
}

/**
 * Normaliza la URL de instancia escrita por el usuario: esquema implícito
 * https, sin barra final. Devuelve '' si no queda nada utilizable.
 */
export function normalizeInstanceUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, '');
}
