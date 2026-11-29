import type { ProviderId } from '~/core/domain';
import { isValidEngine, parseProxyProviderId } from '~/core/frontends';

import { createAzureProvider } from './engines/azure';
import { createEdgeFreeProvider } from './engines/edge-free';
import { createGoogleApiProvider } from './engines/google-api';
import { createGoogleFreeProvider } from './engines/google-free';
import { createLlmProvider } from './engines/llm';
import { createYandexCloudProvider } from './engines/yandex-cloud';
import { createFrontendProvider } from './frontends/provider';
import type { ProviderStrategy } from './types';

/**
 * Registro de engines con CAPACIDADES DECLARATIVAS: cada entrada dice si el
 * engine requiere key, así el popup deriva su validación de datos y no de
 * switches repartidos.
 *
 * DOS vías de resolución:
 *  - ESTÁTICA (REGISTRATIONS): APIs de pago y free directo, instanciadas una
 *    vez al cargar el módulo del SW (el estado interno — p. ej. el token
 *    edge-free — vive en el propio módulo del engine).
 *  - DINÁMICA (ids compuestos '{frontend}:{engine}'): resueltos contra
 *    FRONTEND_CATALOG vía los adaptadores de frontends/. La estrategia se
 *    memoiza por id — es stateless respecto a la instancia (que viaja por
 *    config en cada llamada), así que la memoización nunca ancla URLs.
 */
interface EngineRegistration {
  id: ProviderId;
  create: () => ProviderStrategy;
  requiresKey: boolean;
}

const REGISTRATIONS: EngineRegistration[] = [
  { id: 'openai', create: () => createLlmProvider(), requiresKey: true },
  { id: 'google', create: () => createGoogleApiProvider(), requiresKey: true },
  { id: 'google-free', create: () => createGoogleFreeProvider(), requiresKey: false },
  { id: 'microsoft', create: () => createAzureProvider(), requiresKey: false },
  { id: 'microsoft-free', create: () => createEdgeFreeProvider(), requiresKey: false },
  { id: 'yandex-cloud', create: () => createYandexCloudProvider(), requiresKey: true },
];

const registry = new Map<string, ProviderStrategy>(
  REGISTRATIONS.map(({ id, create }) => [id as string, create()]),
);

const proxyStrategies = new Map<string, ProviderStrategy>();

export function getProvider(id: ProviderId): ProviderStrategy {
  const parsed = parseProxyProviderId(id);
  if (parsed) {
    if (!isValidEngine(parsed.frontend, parsed.engine)) {
      throw new Error(`Unknown provider: ${id}`);
    }
    let strategy = proxyStrategies.get(id);
    if (!strategy) {
      strategy = createFrontendProvider(parsed.frontend, parsed.engine);
      proxyStrategies.set(id, strategy);
    }
    return strategy;
  }
  const provider = registry.get(id);
  if (!provider) throw new Error(`Unknown provider: ${id}`);
  return provider;
}

/** Solo estos tratan la falta de key como "no probar" en el popup. */
export function requiresKey(provider: ProviderId): boolean {
  return REGISTRATIONS.find((r) => r.id === provider)?.requiresKey ?? false;
}
