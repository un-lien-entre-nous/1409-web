/**
 * Datos de idiomas y clasificación de escrituras — SOLO datos.
 * La lógica que los consume vive en `core/text.ts`.
 *
 * NOTA DE SEGURIDAD: el soft hyphen (U+00AD) y los rangos de escritura van
 * SIEMPRE como escapes — nunca literales invisibles en el fuente.
 */
import type { Language, LanguageCode } from './domain';

/**
 * Una "palabra" traducible como unidad (alt-gesto, router palabra/frase):
 * letras Unicode (\p{L}) y marcas combinantes (\p{M}) en cualquier escritura,
 * más apóstrofos (', ’, ‘), guion intra-palabra ("well-known") y soft
 * hyphen (U+00AD). Separadores en bordes, dígitos y puntuación se rechazan.
 */
export const WORD_RE = /^[\p{L}\p{M}]+(?:['’‘\u00AD-][\p{L}\p{M}]+)*$/u;

/** Caracteres que expanden una "palabra" desde un caret o borde de selección. */
export const WORD_CHAR_RE = /[\p{L}\p{M}'’‘\u00AD-]/u;

/**
 * Soft hyphen (U+00AD): pista de separación silábica invisible insertada por
 * librerías de hyphenation. El DOM lo conserva crudo; los providers lo
 * reciben pelado (core/text.ts).
 */
export const SOFT_HYPHEN = '\u00AD';

/** Escrituras que no separan palabras con espacios (kana, Han, tai, jemer, lao, birmano). */
export const SPACELESS_SCRIPT_RE =
  /[぀-ヿ㐀-䶿一-鿿豈-﫿\u0E00-\u0E7E\u1780-\u17FF\u1000-\u109F\u0E80-\u0EFF]/u;

export const LANGUAGES: Language[] = [
  { code: 'auto', name: 'Auto-detectar', aliases: 'automatico detectar auto detect' },
  { code: 'es', name: 'Español', aliases: 'spanish espanol castellano' },
  { code: 'en', name: 'English', aliases: 'ingles english' },
  { code: 'fr', name: 'Français', aliases: 'frances french francais' },
  { code: 'de', name: 'Deutsch', aliases: 'aleman german' },
  { code: 'it', name: 'Italiano', aliases: 'italian italiano' },
  { code: 'pt', name: 'Português', aliases: 'portugues portuguese brasil' },
  { code: 'ja', name: '日本語', aliases: 'japones japanese nihongo' },
  { code: 'zh', name: '中文', aliases: 'chino chinese mandarin simplificado simplified' },
  { code: 'zh-TW', name: '繁體中文', aliases: 'chino tradicional chinese traditional taiwan' },
  { code: 'ko', name: '한국어', aliases: 'coreano korean hangul' },
  { code: 'ru', name: 'Русский', aliases: 'ruso russian' },
  { code: 'ar', name: 'العربية', aliases: 'arabe arabic' },
  { code: 'hi', name: 'हिन्दी', aliases: 'hindi indio' },
  { code: 'nl', name: 'Nederlands', aliases: 'neerlandes holandes dutch' },
  { code: 'pl', name: 'Polski', aliases: 'polaco polish' },
  { code: 'sv', name: 'Svenska', aliases: 'sueco swedish' },
  { code: 'tr', name: 'Türkçe', aliases: 'turco turkish turkce' },
  { code: 'uk', name: 'Українська', aliases: 'ucraniano ukrainian' },
  { code: 'cs', name: 'Čeština', aliases: 'checo czech cestina' },
  { code: 'da', name: 'Dansk', aliases: 'danes danish' },
  { code: 'fi', name: 'Suomi', aliases: 'fines finlandes finnish' },
  { code: 'el', name: 'Ελληνικά', aliases: 'griego greek' },
  { code: 'he', name: 'עברית', aliases: 'hebreo hebrew' },
  { code: 'hu', name: 'Magyar', aliases: 'hungaro hungarian' },
  { code: 'id', name: 'Bahasa Indonesia', aliases: 'indonesio indonesian' },
  { code: 'no', name: 'Norsk', aliases: 'noruego norwegian' },
  { code: 'ro', name: 'Română', aliases: 'rumano romanian romana' },
  { code: 'sk', name: 'Slovenčina', aliases: 'eslovaco slovak slovencina' },
  { code: 'th', name: 'ไทย', aliases: 'tailandes thai' },
  { code: 'vi', name: 'Tiếng Việt', aliases: 'vietnamita vietnamese tieng viet' },
  { code: 'bg', name: 'Български', aliases: 'bulgaro bulgarian' },
  { code: 'ca', name: 'Català', aliases: 'catalan catala' },
  { code: 'eu', name: 'Euskara', aliases: 'vasco euskera basque' },
  { code: 'gl', name: 'Galego', aliases: 'gallego galician' },
  { code: 'hr', name: 'Hrvatski', aliases: 'croata croatian' },
  { code: 'fa', name: 'فارسی', aliases: 'persa farsi persian' },
  { code: 'tl', name: 'Filipino', aliases: 'tagalo tagalog filipino' },
];

/**
 * Nombres en inglés para NOMBRAR el idioma destino dentro de prompts LLM:
 * los modelos pequeños resuelven "Spanish" con más fiabilidad que el
 * autónimo nativo; el modelo sigue PRODUCIENDO el idioma destino.
 */
export const LANGUAGE_NAMES_EN: Record<LanguageCode, string> = {
  auto: 'auto-detected language',
  es: 'Spanish',
  en: 'English',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ja: 'Japanese',
  zh: 'Chinese',
  'zh-TW': 'Traditional Chinese',
  ko: 'Korean',
  ru: 'Russian',
  ar: 'Arabic',
  hi: 'Hindi',
  nl: 'Dutch',
  pl: 'Polish',
  sv: 'Swedish',
  tr: 'Turkish',
  uk: 'Ukrainian',
  cs: 'Czech',
  da: 'Danish',
  fi: 'Finnish',
  el: 'Greek',
  he: 'Hebrew',
  hu: 'Hungarian',
  id: 'Indonesian',
  no: 'Norwegian',
  ro: 'Romanian',
  sk: 'Slovak',
  th: 'Thai',
  vi: 'Vietnamese',
  bg: 'Bulgarian',
  ca: 'Catalan',
  eu: 'Basque',
  gl: 'Galician',
  hr: 'Croatian',
  fa: 'Persian',
  tl: 'Filipino',
};
