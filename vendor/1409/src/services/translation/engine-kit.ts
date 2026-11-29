import {
  preserveCase,
  sanitizeMultilineTranslation,
  sanitizePhraseTranslation,
  sanitizeTranslation,
} from '~/core/text';
import type { AppConfig } from '~/core/domain';
import type { ProviderStrategy } from '~/services/translation/types';

/**
 * Kit de construcción de engines HTTP "1 texto → 1 traducción" (la forma
 * dominante): cada engine declara CÓMO pedir al endpoint y el kit aplica las
 * envolturas invariantes — palabra con sanitize + preserveCase, frase con
 * sanitize suave y test de conexión 'hello' en→es con etiqueta.
 * El engine LLM (flujo de palabra con contexto y presupuestos de tokens) y el
 * batch array-nativo de edge-free NO pasan por el kit: declaran sus piezas.
 */
export interface HttpEngineSpec {
  /** Etiqueta del test de conexión (p. ej. '✅ Google Translate (free)'). */
  label: string;
  /** La llamada al endpoint; lanza Error con el texto formateado para la cadena. */
  call(text: string, source: string, target: string, config: AppConfig): Promise<string>;
  /** Pieza extra batch array-nativa (solo engines cuyo endpoint la soporta). */
  translateBatch?(
    texts: string[],
    source: string,
    target: string,
    config: AppConfig,
  ): Promise<string[]>;
}

export function createHttpEngine(spec: HttpEngineSpec): ProviderStrategy {
  const strategy: ProviderStrategy = {
    async translateWord(word, _context, source, target, config) {
      const raw = await spec.call(word, source, target, config);
      return preserveCase(word, sanitizeTranslation(raw));
    },

    async translatePhrase(text, source, target, config) {
      // Texto multilínea (modo página): LÍNEA A LÍNEA — la vía frase sólo
      // devuelve la primera línea (guarda anti-chatter de providers), así que
      // cada línea viaja sola y la re-unión conserva la estructura del bloque;
      // las líneas vacías (separadores de párrafo) pasan intactas. Secuencial
      // a propósito: los endpoints free viven al borde del rate-limit.
      if (text.includes('\n')) {
        const out: string[] = [];
        for (const line of text.split('\n')) {
          if (!line.trim()) {
            out.push(line);
            continue;
          }
          out.push(sanitizePhraseTranslation(await spec.call(line, source, target, config)));
        }
        return out.join('\n');
      }
      const raw = await spec.call(text, source, target, config);
      return sanitizePhraseTranslation(raw);
    },

    ...(spec.translateBatch
      ? {
          async translateBatch(texts: string[], source: string, target: string, config) {
            const raws = await spec.translateBatch!(texts, source, target, config);
            // Batch = página: los bloques conservan su estructura de líneas.
            return raws.map((raw) => sanitizeMultilineTranslation(raw));
          },
        }
      : {}),

    async testConnection(config) {
      const raw = await spec.call('hello', 'en', 'es', config);
      if (!raw.trim()) throw new Error('Respuesta vacía');
      return { ok: true, label: spec.label };
    },
  };
  return strategy;
}
