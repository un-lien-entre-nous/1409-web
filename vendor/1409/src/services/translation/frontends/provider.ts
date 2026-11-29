import { FRONTEND_CATALOG, normalizeInstanceUrl } from '~/core/frontends';
import type { FrontendId } from '~/core/frontends';
import { PROXY } from '~/core/config';
import type { AppConfig } from '~/core/domain';

import { createHttpEngine } from '../engine-kit';
import { fetchWithTimeout } from '../http';
import { lingvaAdapter } from './lingva';
import { mozhiAdapter } from './mozhi';
import { simplytranslateAdapter } from './simplytranslate';
import { transliteAdapter } from './translite';
import type { FrontendAdapter } from './types';

/**
 * Provider de front-end proxy: cierra el círculo adaptador → estrategia.
 *
 * FAILOVER DE INSTANCIAS: la instancia configurada se prueba primero; si
 * falla con error TRANSITORIO (5xx/429/timeout/red) o traducción VACÍA
 * (motor caído en esa instancia), se rota automáticamente a las siguientes
 * del catálogo — hasta PROXY.INSTANCE_FAILOVER_MAX intentos por llamada.
 * Errores no transitorios (401/403 de API) cortan la rotación sin reintentos.
 * La instancia que respondió queda registrada por front-end para que el
 * popup muestre la RUTA EFECTIVA (route-store.ts).
 */
export const FRONTEND_ADAPTERS: Record<FrontendId, FrontendAdapter> = {
  mozhi: mozhiAdapter,
  simplytranslate: simplytranslateAdapter,
  lingva: lingvaAdapter,
  translite: transliteAdapter,
};

/** La instancia configurada manda; vacía/desconocida → default del catálogo. */
export function resolveInstance(frontend: FrontendId, config: AppConfig): string {
  const configured = normalizeInstanceUrl(config.proxyInstances?.[frontend] ?? '');
  return configured || FRONTEND_CATALOG[frontend].defaultInstance;
}

/**
 * Última instancia que respondió BIEN por front-end (estado de módulo del SW:
 * lectura solo informativa para el popup — la fuente de verdad de cada
 * llamada es siempre la config).
 */
const lastGoodInstance: Partial<Record<FrontendId, string>> = {};

export function getLastGoodInstance(frontend: FrontendId): string | undefined {
  return lastGoodInstance[frontend];
}

/** Aislamiento de tests: limpia el registro de instancias ganadoras. */
export function _resetLastGoodInstanceForTest(): void {
  for (const key of Object.keys(lastGoodInstance) as FrontendId[]) {
    delete lastGoodInstance[key];
  }
}

/** ¿El error merece rotar de instancia? (mismo criterio transitorio + vacío). */
function shouldRotate(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Error (5\d\d|429)|timed? ?out|failed to fetch|networkerror|aborterror|empty translation|no-JSON/i.test(
    msg,
  );
}

async function callInstanceOnce(
  adapter: FrontendAdapter,
  engine: string,
  instance: string,
  text: string,
  source: string,
  target: string,
): Promise<string> {
  const url = adapter.buildUrl({ instance: instance.replace(/\/+$/, ''), engine, source, target, text });
  const response = await fetchWithTimeout(url);
  if (!response.ok) {
    throw new Error(`${adapter.label} (${engine}) Error ${response.status}`);
  }
  return adapter.parseTranslation(await response.text(), engine);
}

export function createFrontendProvider(
  frontend: FrontendId,
  engine: string,
): ReturnType<typeof createHttpEngine> {
  const adapter = FRONTEND_ADAPTERS[frontend];
  return createHttpEngine({
    label: `✅ ${adapter.label} (${engine})`,
    call: async (text, source, target, config) => {
      // Candidatos: configurada primero, luego el resto del orden del
      // catálogo; tope INSTANCE_FAILOVER_MAX intentos por llamada.
      const configured = resolveInstance(frontend, config);
      const candidates = [
        configured,
        ...FRONTEND_CATALOG[frontend].instances.filter((u) => u !== configured),
      ].slice(0, Math.max(1, PROXY.INSTANCE_FAILOVER_MAX));

      let lastErr: unknown;
      for (const instance of candidates) {
        try {
          const translated = await callInstanceOnce(adapter, engine, instance, text, source, target);
          lastGoodInstance[frontend] = normalizeInstanceUrl(instance);
          return translated;
        } catch (err) {
          lastErr = err;
          if (!shouldRotate(err)) break;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    },
  });
}
