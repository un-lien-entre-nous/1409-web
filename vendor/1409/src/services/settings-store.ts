import { browser } from 'wxt/browser';

import { CONFIG_KEYS, DEFAULT_CONFIG } from '~/core/config';
import type { AppConfig, ProviderId } from '~/core/domain';
import type { ProxyProviderId } from '~/core/frontends';

/**
 * Migraciones EN MEMORIA de configs guardadas por versiones anteriores.
 * El storage no se reescribe salvo limpieza explícita de claves muertas.
 */

/** Retiro de microsoft-free (ago-2026): Microsoft cerró el endpoint de auth. */
const RETIRED_PROVIDERS: Record<string, ProviderId> = {
  'microsoft-free': 'google-free',
};

/**
 * Ids proxy planos pre-frontends (hasta R29) → ids compuestos
 * '{frontend}:{engine}'. 'mozhi-libre' enviaba el engine 'libre' (id de
 * SimplyTranslate) a Mozhi: se normaliza al literal real del catálogo.
 */
const LEGACY_PROXY_PROVIDERS: Record<string, ProxyProviderId> = {
  'simplytranslate-google': 'simplytranslate:google',
  'mozhi-google': 'mozhi:google',
  'mozhi-deepl': 'mozhi:deepl',
  'mozhi-duckduckgo': 'mozhi:duckduckgo',
  'mozhi-libre': 'mozhi:libretranslate',
};

/** Claves de URL legacy (hasta R29): se siembran en proxyInstances y se borran. */
const LEGACY_URL_KEYS = ['simplytranslateUrl', 'mozhiUrl'] as const;
const LEGACY_URL_TO_FRONTEND: Record<
  (typeof LEGACY_URL_KEYS)[number],
  'simplytranslate' | 'mozhi'
> = {
  simplytranslateUrl: 'simplytranslate',
  mozhiUrl: 'mozhi',
};
/** Defaults ANTIGUOS: solo una URL personalizada (≠ esto) merece migrar. */
const LEGACY_URL_DEFAULTS: Record<(typeof LEGACY_URL_KEYS)[number], string> = {
  simplytranslateUrl: DEFAULT_CONFIG.proxyInstances.simplytranslate,
  mozhiUrl: DEFAULT_CONFIG.proxyInstances.mozhi,
};

export function migrateConfig(config: AppConfig): AppConfig {
  const retired = RETIRED_PROVIDERS[config.provider as string];
  if (retired) {
    console.warn(`[1409] ${config.provider} was retired; falling back to ${retired}.`);
    config.provider = retired;
    return config;
  }
  const legacyProxy = LEGACY_PROXY_PROVIDERS[config.provider as string];
  if (legacyProxy) {
    console.warn(`[1409] provider "${config.provider}" migrated to "${legacyProxy}".`);
    config.provider = legacyProxy;
  }
  return config;
}

/**
 * Lee la config completa: merge sobre DEFAULT_CONFIG usando solo claves
 * conocidas + migración en memoria. Las URLs legacy de instancia (si hay)
 * siembran proxyInstances UNA vez y se limpian del storage para no pisar
 * ediciones futuras del usuario en cada carga.
 */
export async function loadConfig(): Promise<AppConfig> {
  const stored = await browser.storage.local.get([...CONFIG_KEYS, ...LEGACY_URL_KEYS]);
  const config = { ...DEFAULT_CONFIG };
  for (const key of CONFIG_KEYS) {
    const value = stored[key];
    if (value !== undefined) {
      (config as Record<string, unknown>)[key] = value;
    }
  }

  // Siembra única desde claves legacy personalizadas (≠ default antiguo).
  const legacyKeysToClean: string[] = [];
  for (const key of LEGACY_URL_KEYS) {
    legacyKeysToClean.push(key);
    const value = stored[key];
    if (
      typeof value === 'string' &&
      value.trim() &&
      value.trim() !== LEGACY_URL_DEFAULTS[key]
    ) {
      config.proxyInstances[LEGACY_URL_TO_FRONTEND[key]] = value.trim();
    }
  }
  if (legacyKeysToClean.length > 0) {
    await browser.storage.local.remove(legacyKeysToClean).catch(() => {});
  }

  return migrateConfig(config);
}

/** Persiste SOLO las claves declaradas (planas, nombres de campo). */
export async function saveConfig(config: AppConfig): Promise<void> {
  const entries = CONFIG_KEYS.map((key) => [key, config[key]] as const);
  await browser.storage.local.set(Object.fromEntries(entries));
}
