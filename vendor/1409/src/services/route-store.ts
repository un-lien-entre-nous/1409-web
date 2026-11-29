import { browser } from 'wxt/browser';

import { FRONTEND_CATALOG, parseProxyProviderId, proxyProviderId } from '~/core/frontends';
import type { FrontendId, ProxyProviderId } from '~/core/frontends';
import type { ProviderId } from '~/core/domain';

import { getLastGoodInstance } from './translation/frontends/provider';

/**
 * RUTA EFECTIVA: qué proveedor/instancia respondió la ÚLTIMA traducción.
 * La persiste el service worker en storage.local bajo una clave AJENA a
 * CONFIG_KEYS (estado de observación, no configuración — loadConfig la
 * ignora y saveConfig jamás la pisa). El popup la lee al abrir y observa
 * storage.onChanged para reflejar el fallback EN VIVO.
 *
 * Ejemplo: usuario configura mozhi:reverso en una instancia caída → la ruta
 * muestra "En uso: Mozhi · Google · mozhi.ducks.party" en rosa (fallback),
 * o "En uso: TransLite · Google · tl.bloat.cat" si Mozhi entero falló.
 */

export const EFFECTIVE_ROUTE_KEY = 'effectiveRoute';

export interface EffectiveRoute {
  /** Lo que el usuario tiene configurado. */
  requested: ProviderId;
  /** El eslabón que respondió (puede diferir si hubo fallback). */
  effective: ProviderId;
  /** Desglose legible cuando el ganador es un front-end proxy. */
  frontend?: FrontendId;
  engine?: string;
  instance?: string;
  ts: number;
}

/** ¿Hubo fallback? (requested ≠ effective, comparación de ids). */
export function isFallback(route: EffectiveRoute): boolean {
  return route.requested !== route.effective;
}

export function describeRoute(route: EffectiveRoute): string {
  const parsed = parseProxyProviderId(route.effective as string);
  if (!parsed) return route.effective as string;
  const spec = FRONTEND_CATALOG[parsed.frontend];
  const parts = [spec.name];
  if (route.engine) {
    parts.push(spec.engines.find((e) => e.id === route.engine)?.label ?? route.engine);
  }
  if (route.instance) parts.push(route.instance.replace(/^https?:\/\//, ''));
  return parts.join(' · ');
}

export async function recordRoute(requested: ProviderId, effective: ProviderId): Promise<void> {
  const route: EffectiveRoute = { requested, effective, ts: Date.now() };
  const parsed = parseProxyProviderId(effective as string);
  if (parsed) {
    route.frontend = parsed.frontend;
    route.engine = parsed.engine;
    route.instance = getLastGoodInstance(parsed.frontend);
  }
  try {
    await browser.storage.local.set({ [EFFECTIVE_ROUTE_KEY]: route });
  } catch (err) {
    console.warn('[1409] no se pudo registrar la ruta efectiva:', err);
  }
}

export async function readRoute(): Promise<EffectiveRoute | null> {
  const stored = await browser.storage.local.get(EFFECTIVE_ROUTE_KEY);
  return (stored[EFFECTIVE_ROUTE_KEY] as EffectiveRoute | undefined) ?? null;
}

/** Re-export para consumidores del popup. */
export { parseProxyProviderId, proxyProviderId };
export type { ProxyProviderId };
