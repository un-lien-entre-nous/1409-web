import type { ProviderId } from '~/core/domain';
import { sanitizeTranslation } from '~/core/text';

import { getProvider } from './registry';

/**
 * Política de tolerancia a fallos del servicio de traducción (decisiones, sin
 * estado): qué errores merecen reintento, en qué orden saltar de engine y
 * cuándo una respuesta de palabra debe truncarse.
 */

/**
 * Cadena de fallback sin-key: el engine primario y luego el motor Google
 * sobre infraestructuras DIFERENTES (gtx directo → proxy Mozhi → proxy
 * SimplyTranslate). Cuando Google limita NUESTRA IP, los proxies siguen
 * respondiendo porque la llamada sale desde SUS servidores. Los eslabones
 * proxy usan ids compuestos '{frontend}:{engine}' con la instancia default
 * del catálogo (el usuario puede apuntar cada front-end a su instancia).
 */
export const FALLBACK_CHAIN: ProviderId[] = [
  'google-free',
  'mozhi:google',
  'simplytranslate:google',
];

const RETRY_DELAY_MS = 1000;

/** Errores 5xx/429/red/timeout: merecen UN reintento antes de avanzar. */
export function isTransient(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Error (5\d\d|429)|timed? ?out|failed to fetch|networkerror|aborterror/i.test(msg);
}

/**
 * Ejecuta `fn` siguiendo la cadena primario → fallbacks (deduplicada). Cada
 * eslabón tiene UN reintento si el error fue transitorio; el último error se
 * relanza cuando la cadena entera se agota (el dispatcher lo convierte en
 * `{ error }` y la capa de página avisa — nunca cuelga la respuesta).
 *
 * `report` (opcional) informa del eslabón GANADOR tras cada éxito — la vía
 * por la que el popup refleja la ruta efectiva cuando el fallback saltó.
 */
export async function tryWithFallback<T>(
  providerId: ProviderId,
  fn: (provider: ReturnType<typeof getProvider>) => Promise<T>,
  report?: (effective: ProviderId) => void,
): Promise<T> {
  const chain = [providerId, ...FALLBACK_CHAIN.filter((id) => id !== providerId)];
  let lastErr: unknown;
  for (const id of chain) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await fn(getProvider(id));
        report?.(id);
        return result;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && isTransient(err)) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }
        break;
      }
    }
    if (id !== chain[chain.length - 1]) {
      console.warn(`[1409] ${id} failed, trying next fallback:`, lastErr);
    }
  }
  throw lastErr;
}

/**
 * Red de seguridad de la ruta de palabra única: una palabra nunca debería
 * volver como un párrafo largo (LLMs divagando) — se trunca con la
 * sanitización agresiva de palabra.
 */
export function guardWordTranslation(word: string, translated: string): string {
  const isSingleWord = !/\s/.test(word.trim());
  if (!isSingleWord) return translated;
  const wordCount = translated.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 4) return sanitizeTranslation(translated);
  return translated;
}
