/**
 * Contratos del dominio — ids literales, tipos compartidos y mensajería.
 * Fuente única consumida por core, services, page y entrypoints.
 */

import type { FrontendId, ProxyProviderId } from './frontends';

// ---------------------------------------------------------------------------
// Ids literales (arrays canónicos; el tipo se deriva del array)
// ---------------------------------------------------------------------------

/**
 * Providers de ID ESTÁTICO: APIs de pago y free directo. Los front-ends
 * proxy NO viven aquí — su id es compuesto '{frontend}:{engine}' (tipo
 * ProxyProviderId, core/frontends.ts) y el registry los resuelve contra
 * FRONTEND_CATALOG sin explosión combinatoria estática.
 */
export const PROVIDER_IDS = [
  'openai',
  'google',
  'google-free',
  'microsoft',
  'microsoft-free',
  'yandex-cloud',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number] | ProxyProviderId;

export const LANGUAGE_CODES = [
  'auto',
  'es',
  'en',
  'fr',
  'de',
  'it',
  'pt',
  'ja',
  'zh',
  'zh-TW',
  'ko',
  'ru',
  'ar',
  'hi',
  'nl',
  'pl',
  'sv',
  'tr',
  'uk',
  'cs',
  'da',
  'fi',
  'el',
  'he',
  'hu',
  'id',
  'no',
  'ro',
  'sk',
  'th',
  'vi',
  'bg',
  'ca',
  'eu',
  'gl',
  'hr',
  'fa',
  'tl',
] as const;
export type LanguageCode = (typeof LANGUAGE_CODES)[number];

export const ORIGINAL_MARKERS = ['none', 'dotted', 'dashed', 'underline', 'highlight'] as const;
export type OriginalMarker = (typeof ORIGINAL_MARKERS)[number];

// ---------------------------------------------------------------------------
// Tipos de dominio
// ---------------------------------------------------------------------------

export type StyleMode = 'manual' | 'native' | 'contrast';

export interface Language {
  code: LanguageCode;
  name: string;
  aliases?: string;
}

/**
 * Configuración de usuario persistida en storage.local con claves planas
 * (los propios nombres de campo). Todos los campos son obligatorios porque
 * toda lectura hace merge sobre DEFAULT_CONFIG.
 */
export interface AppConfig {
  enabled: boolean;
  sourceLang: string;
  targetLang: LanguageCode;
  provider: ProviderId;
  openaiKey: string;
  baseUrl: string;
  model: string;
  microsoftKey: string;
  microsoftRegion: string;
  googleKey: string;
  /** Google Cloud Translation: versión de API y proyecto (v3 exige projectId). */
  googleApiVersion: string;
  googleProjectId: string;
  /** Yandex Cloud Translate: API key + folderId del catálogo del usuario. */
  yandexKey: string;
  yandexFolderId: string;
  /** Instancia elegida por front-end proxy (clave = FrontendId). */
  proxyInstances: Record<FrontendId, string>;
  transColor: string;
  transHoverBg: string;
  transHoverRadius: string;
  transFontWeight: string;
  styleMode: StyleMode;
  originalMarker: OriginalMarker;
  /**
   * Panel visible del popup (switch Interfaz/Costo) — el switch CAMBIA TODO:
   * al alternar también reasigna `provider` al backend del panel elegido.
   * uiLastProxy recuerda el par '{frontend}:{engine}' para restaurarlo.
   * '' = configs de antes del panel: la pestaña se infiere del provider.
   */
  uiMode: string;
  uiCostProvider: string;
  uiLastProxy: string;
  /** Recordar traducciones de palabras y oraciones por página al volver a abrirla. */
  persistPageTranslations: boolean;
}

export interface TranslationResult {
  translated: string;
}

/** Bloque de extracción de selección: un rango contiguo con su texto crudo. */
export interface ExtractionBlock {
  range: Range;
  text: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  label: string;
  effectiveInstance?: string;
}

export interface CacheEntry {
  result: string;
  timestamp: number;
}

// ---------------------------------------------------------------------------
// Mensajería content ↔ background
// ---------------------------------------------------------------------------

export type ActionType =
  | 'translate'
  | 'translate-phrase'
  | 'translate-batch'
  | 'test-connection'
  | 'load-config'
  | 'save-config'
  | 'history-list'
  | 'history-delete'
  | 'history-clear'
  | 'page-memory-get'
  | 'page-memory-save'
  | 'page-memory-remove-item'
  | 'page-memory-list'
  | 'page-memory-delete-page'
  | 'page-memory-delete-host'
  | 'page-memory-clear';

export interface ExtensionMessage {
  action: ActionType;
  payload?: Record<string, unknown>;
}

export const ACTIONS = {
  TRANSLATE: 'translate',
  TRANSLATE_PHRASE: 'translate-phrase',
  TRANSLATE_BATCH: 'translate-batch',
  TEST_CONNECTION: 'test-connection',
} as const;
