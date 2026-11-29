/**
 * Funciones puras de texto: normalización en la frontera del provider,
 * sanitización de salidas, routing palabra/frase y presupuestos LLM.
 * Sin estado, sin DOM, sin browser APIs.
 */
import { TRANSLATION } from './config';
import { SPACELESS_SCRIPT_RE } from './languages';

// ---------------------------------------------------------------------------
// Frontera saliente
// ---------------------------------------------------------------------------

/** Quita soft hyphens (U+00AD) del texto a punto de cruzar al provider. */
export function stripSoftHyphens(text: string): string {
  return text.replace(/\u00AD/g, '');
}

/**
 * Normaliza texto saliente: compuesto NFC (acentos NFD se vuelven el único
 * codepoint que providers y cachés esperan) y libre de soft hyphens.
 * El DOM siempre conserva el texto CRUDO; esto aplica solo a payloads.
 */
export function normalizeForProvider(text: string): string {
  return stripSoftHyphens(text.normalize('NFC'));
}

/**
 * Colapsa espacios/tabs DENTRO de cada línea preservando los saltos: los
 * `\n` son contenido del bloque (párrafos de un post, descripciones con
 * saltos literales), no ruido de layout. Todo gesto que envíe texto de un
 * bloque multi-línea usa esto — colapsar `\s+` entero convertiría el bloque
 * en prosa y la traducción volvería sin su estructura.
 */
export function collapseInlineWhitespace(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())
    .join('\n')
    .trim();
}

/**
 * Router palabra/frase. En escrituras sin espacios una ristra de letras
 * puede ser una FRASE ENTERA ("我喜欢猫"): enviarla por la vía palabra hace
 * que el provider devuelva una frase que la sanitización de palabra truncaría.
 * Umbral >8 chars sin espacios en script sin espacios ⇒ frase (las palabras
 * CJK reales tienen 1-4). Los compuestos latinos largos quedan en palabra.
 */
export function shouldRouteAsPhrase(text: string): boolean {
  const t = text.trim();
  if (/\s/.test(t)) return true;
  if (t.length <= 8) return false;
  return SPACELESS_SCRIPT_RE.test(t);
}

// ---------------------------------------------------------------------------
// Sanitización de salidas
// ---------------------------------------------------------------------------

/**
 * Limpieza agresiva para la ruta PALABRA: la respuesta nunca debe ser un
 * párrafo. Quita comillas y bullets de bordes, se queda con la primera
 * línea, corta en la primera coma y barra, quita puntuación final, y si aún
 * quedan más de 4 palabras conserva la primera.
 */
export function sanitizeTranslation(text: string): string {
  let result = text.replace(/^["'‘’“”]+|["'‘’“”]+$/g, '').trim();
  const newlineIdx = result.indexOf('\n');
  if (newlineIdx >= 0) result = result.slice(0, newlineIdx);
  result = result.replace(/^[-*•·]+/, '').trim();
  const commaIdx = result.indexOf(',');
  if (commaIdx >= 0) result = result.slice(0, commaIdx);
  const slashIdx = result.indexOf('/');
  if (slashIdx >= 0) result = result.slice(0, slashIdx);
  result = result.replace(/[.,;!?]+$/, '').trim();
  const words = result.split(/\s+/);
  if (words.length > 4) {
    result = words[0] ?? result;
  }
  return result.trim();
}

/** Limpieza suave para frases: solo comillas de bordes y primera línea — nunca corta en comas. */
export function sanitizePhraseTranslation(text: string): string {
  const result = text.replace(/^["'‘’“”«»「」『』]+|["'‘’“”«»「」『』]+$/g, '').trim();
  return (result.split('\n')[0] ?? '').trim();
}

/**
 * Limpieza para BATCH de página: CONSERVA la estructura de líneas. El modo
 * página traduce bloques enteros cuyo formato es parte del contenido (saltos
 * de párrafo de un post, listas) — quedarse con la primera línea, como hace
 * la vía frase, amputaría la traducción. Solo se cepilla lo decorativo:
 * comillas de bordes, espacios de borde por línea y párrafos vacíos de más.
 */
export function sanitizeMultilineTranslation(text: string): string {
  const stripped = text.replace(/^["'‘’“”«»「」『』]+|["'‘’“”«»「」『』]+$/g, '').trim();
  return stripped
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/**
 * Parser para respuestas de PALABRA del LLM. Solo quita lo que los modelos
 * añaden cuando ignoran "output ONLY the translation": prefijo-etiqueta
 * multilingüe, una capa de comillas (latinas + fullwidth), líneas extra y
 * puntuación terminal — conservando comas internas y sin reglas por script
 * (la decisión de fallback por longitud vive en el provider LLM).
 */
const LLM_PREFIX_RE =
  /^(?:translation|traducci[oó]n|traduction|übersetzung|traduzione|tradução|vertaling|vertaal|訳文?|翻訳|翻译|譯文|перевод|μετάφραση|çeviri)\s*[:：]\s*/i;
const QUOTE_EDGE_RE = /^["'«»「」『』‘’“”]+|["'«»「」『』‘’“”]+$/g;
const TRAILING_PUNCT_RE = /[.,;:!?。！？…]+$/u;

export function parseLLMWordOutput(raw: string): string {
  let result = (raw ?? '').trim();
  const newlineIdx = result.indexOf('\n');
  if (newlineIdx >= 0) result = result.slice(0, newlineIdx);
  result = result.trim().replace(LLM_PREFIX_RE, '');
  // Comillas y puntuación terminal anidan en cualquier orden ("grúa". vs
  // "grúa."): se alternan los dos strippers.
  result = result.replace(QUOTE_EDGE_RE, '');
  result = result.replace(TRAILING_PUNCT_RE, '');
  result = result.replace(QUOTE_EDGE_RE, '');
  return result.trim();
}

/**
 * Replica el casing de la palabra original en la traducción. SOLO aplica a
 * escrituras bicamerales: en sistemas sin caso toUpperCase() es identidad,
 * y sin esta guarda cada traducción volvería GRITADA EN MAYÚSCULAS.
 */
export function preserveCase(original: string, translated: string): string {
  if (original.length === 0 || translated.length === 0) return translated;
  const hasCase = original.toLowerCase() !== original.toUpperCase();
  if (!hasCase) return translated;
  if (original === original.toUpperCase()) {
    return translated.toUpperCase();
  }
  if (original[0] === original[0]?.toUpperCase() && original[0] !== original[0]?.toLowerCase()) {
    return (translated[0]?.toUpperCase() ?? '') + translated.slice(1).toLowerCase();
  }
  return translated.toLowerCase();
}

/** Presupuesto de max_tokens del LLM según el largo del texto fuente. */
export function calculateMaxTokens(textLength: number): number {
  if (textLength <= 1) return TRANSLATION.MAX_TOKENS_WORD;
  return Math.min(
    Math.max(
      Math.ceil(textLength * TRANSLATION.PHRASE_TOKEN_MULTIPLIER),
      TRANSLATION.MAX_TOKENS_PHRASE_MIN,
    ),
    TRANSLATION.MAX_TOKENS_PHRASE_MAX,
  );
}
