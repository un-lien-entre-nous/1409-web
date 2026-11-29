import { PAGE_TRANSLATION } from '~/core/config';
import type { AppConfig, ConnectionTestResult, ProviderId, TranslationResult } from '~/core/domain';
import { parseProxyProviderId } from '~/core/frontends';

import { TranslationCache } from '../translation-cache';
import { recordRoute } from '../route-store';
import { guardWordTranslation, tryWithFallback } from './fallback-policy';
import { getLastGoodInstance } from './frontends/provider';
import { getProvider } from './registry';

/**
 * Servicio de traducción del service worker: cachea (OpenAI nunca — privacidad
 * y variabilidad por contexto), aplica la política de fallback y ofrece las 4
 * operaciones públicas. El caché es instancia de módulo: compartido durante la
 * vida del worker, muere con su suspensión (las claves incorporan provider +
 * idiomas, así que la pérdida es barata).
 */
const cache = new TranslationCache();

/** El cacheo del LLM propio del usuario queda prohibido a propósito. */
const isCacheable = (provider: ProviderId): boolean => provider !== 'openai';

const phraseCacheKey = (text: string, target: string, provider: ProviderId, source: string): string =>
  `phrase::${text}::${target}::${provider}::${source}`;

export async function onTranslate(
  word: string,
  context: string,
  source: string,
  target: string,
  config: AppConfig,
): Promise<TranslationResult> {
  const cacheKey = `word::${word}::${context}::${target}::${config.provider}::${source}`;
  if (isCacheable(config.provider)) {
    const cached = cache.get('translate', cacheKey);
    if (cached) return { translated: cached };
  }
  const translated = await tryWithFallback(
    config.provider,
    (p) => p.translateWord(word, context, source, target, config),
    (effective) => void recordRoute(config.provider, effective),
  );
  const safe = guardWordTranslation(word, translated);
  if (isCacheable(config.provider)) cache.set('translate', cacheKey, safe);
  return { translated: safe };
}

export async function onTranslatePhrase(
  text: string,
  source: string,
  target: string,
  config: AppConfig,
  context = '',
): Promise<TranslationResult> {
  const cacheKey = phraseCacheKey(text, target, config.provider, source);
  if (isCacheable(config.provider)) {
    const cached = cache.get('translate-phrase', cacheKey);
    if (cached) return { translated: cached };
  }
  const translated = await tryWithFallback(
    config.provider,
    (p) => p.translatePhrase(text, source, target, config, context),
    (effective) => void recordRoute(config.provider, effective),
  );
  if (isCacheable(config.provider)) cache.set('translate-phrase', cacheKey, translated);
  return { translated };
}

/**
 * Ruta batch multi-segmento, escalada defensivamente:
 *  1. Dedupe por texto (las páginas reales repiten textos);
 *  2. Caché por texto con la MISMA clave que la ruta frase (comparten hits);
 *  3. Engine con batch array nativo → UNA request; el resto va por un pool de
 *     POOL_CONCURRENCY — nunca Promise.all desbocado (429s en free tiers);
 *  4. tryWithFallback envuelve el chunk ENTERO: un fallo nunca duplica la
 *     ráfaga con reintentos por ítem.
 */
export async function onTranslateBatch(
  texts: string[],
  source: string,
  target: string,
  config: AppConfig,
  contexts: string[] = [],
): Promise<{ translations: string[] }> {
  const translations = new Array<string>(texts.length).fill('');

  // LLM: el mismo texto puede tener significados distintos en cada contexto.
  // Los motores sin contexto siguen deduplicando y cacheando solo por texto.
  const entries = new Map<string, { text: string; context: string; positions: number[] }>();
  texts.forEach((text, i) => {
    const context = contexts[i] ?? '';
    const key = config.provider === 'openai' ? JSON.stringify([text, context]) : text;
    const entry = entries.get(key);
    if (entry) entry.positions.push(i);
    else entries.set(key, { text, context, positions: [i] });
  });

  const missingEntries: { text: string; context: string; positions: number[] }[] = [];
  for (const entry of entries.values()) {
    const cached = isCacheable(config.provider)
      ? cache.get('translate-phrase', phraseCacheKey(entry.text, target, config.provider, source))
      : undefined;
    if (cached) for (const i of entry.positions) translations[i] = cached;
    else missingEntries.push(entry);
  }
  const missing = missingEntries.map(entry => entry.text);

  if (missing.length > 0) {
    const results = await tryWithFallback(
      config.provider,
      async (p) => {
        if (p.translateBatch) return p.translateBatch(missing, source, target, config);
        const out = new Array<string>(missing.length).fill('');
        const queue = missing.map((t, i) => ({ t, i }));
        const workers = Array.from(
          { length: Math.min(PAGE_TRANSLATION.POOL_CONCURRENCY, queue.length) },
          async () => {
            while (queue.length > 0) {
              const item = queue.shift()!;
              out[item.i] = await p.translatePhrase(item.t, source, target, config, missingEntries[item.i]!.context);
            }
          },
        );
        await Promise.all(workers);
        return out;
      },
      (effective) => void recordRoute(config.provider, effective),
    );
    missing.forEach((text, mi) => {
      const translated = results[mi] ?? '';
      if (translated && isCacheable(config.provider)) {
        cache.set(
          'translate-phrase',
          phraseCacheKey(text, target, config.provider, source),
          translated,
        );
      }
      for (const i of missingEntries[mi]!.positions) translations[i] = translated;
    });
  }
  return { translations };
}

export async function onTestConnection(config: AppConfig): Promise<ConnectionTestResult> {
  const result = await getProvider(config.provider).testConnection(config);
  if (result.ok) {
    const parsed = parseProxyProviderId(config.provider as string);
    if (parsed) {
      const good = getLastGoodInstance(parsed.frontend);
      if (good) return { ...result, effectiveInstance: good };
    }
  }
  return result;
}

/** Reset del caché para aislar tests. */
export function _clearCacheForTest(): void {
  cache.clear();
}
