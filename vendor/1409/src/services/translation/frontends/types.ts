import type { FrontendId } from '~/core/frontends';

/**
 * Contrato de ADAPTADOR de front-end: cada front-end declara CÓMO pedir y
 * CÓMO leer su API; el provider (provider.ts) aplica las invariantes comunes
 * (fetch con timeout, error HTTP → mensaje transitorio, vacío → throw para
 * que la cadena de fallback avance).
 */
export interface FrontendAdapter {
  id: FrontendId;
  /** Nombre visible en etiquetas y errores (p. ej. 'Mozhi'). */
  label: string;
  /**
   * URL EXACTA de la request GET. `instance` llega sin barra final; los
   * parámetros SIEMPRE encodeados — un drift aquí rompe el endpoint vivo.
   */
  buildUrl(spec: {
    instance: string;
    engine: string;
    source: string;
    target: string;
    text: string;
  }): string;
  /**
   * Extrae la traducción del body crudo. Lanza si la respuesta no porta una
   * traducción utilizable (motor caído en esta instancia, error upstream...).
   */
  parseTranslation(body: string, engine: string): string;
}
