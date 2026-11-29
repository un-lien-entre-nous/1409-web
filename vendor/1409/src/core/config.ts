/**
 * Configuración y constantes operativas — SOLO datos.
 * Funciones puras de texto: core/text.ts. Contratos de dominio: core/domain.ts.
 */
import type { AppConfig } from './domain';
import { FRONTENDS } from './frontends';

export const DEFAULT_CONFIG: AppConfig = {
  enabled: true,
  sourceLang: 'auto',
  targetLang: 'es',
  provider: 'google-free',
  openaiKey: '',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  microsoftKey: '',
  microsoftRegion: 'global',
  googleKey: '',
  googleApiVersion: 'v2',
  googleProjectId: '',
  yandexKey: '',
  yandexFolderId: '',
  // Instancia default por front-end, derivada del catálogo (fuente única).
  proxyInstances: Object.fromEntries(FRONTENDS.map((f) => [f.id, f.defaultInstance])) as Record<
    (typeof FRONTENDS)[number]['id'],
    string
  >,
  transColor: '#0645ad',
  transHoverBg: 'rgba(0,0,0,0.05)',
  transHoverRadius: '3px',
  transFontWeight: '500',
  styleMode: 'manual',
  originalMarker: 'none',
  uiMode: '',
  uiCostProvider: 'openai',
  uiLastProxy: 'mozhi:google',
  persistPageTranslations: false,
};

/**
 * Todas las claves persistidas en storage.local (planas, nombres de campo):
 * carga y guardado iteran esta lista — una sola fuente, imposible olvidar una.
 */
export const CONFIG_KEYS = [
  'enabled',
  'sourceLang',
  'targetLang',
  'provider',
  'openaiKey',
  'baseUrl',
  'model',
  'microsoftKey',
  'microsoftRegion',
  'googleKey',
  'googleApiVersion',
  'googleProjectId',
  'yandexKey',
  'yandexFolderId',
  'proxyInstances',
  'transColor',
  'transHoverBg',
  'transHoverRadius',
  'transFontWeight',
  'styleMode',
  'originalMarker',
  'uiMode',
  'uiCostProvider',
  'uiLastProxy',
  'persistPageTranslations',
] as const satisfies readonly (keyof AppConfig)[];

/**
 * Presupuestos de la frontera LLM (ruta palabra/frase). Son TECHOS de primer
 * intento, no objetivos — el costo real solo acumula lo generado. Dimensionados
 * para modelos RAZONADORES (mayoría del parque): el thinking consume del mismo
 * presupuesto que la respuesta (deepseek-v4-flash: ~117 tokens de thinking solo
 * para "hello" — verificación en vivo crof.ai, ago-2026), así que techos de
 * 10-40 dejaban content vacío con finish_reason=length. Si aun así el modelo
 * corta por longitud, request() escala UNA vez hasta MAX_TOKENS_RETRY_CEILING.
 */
export const TRANSLATION = {
  MAX_CONTEXT_LENGTH: 200,
  MAX_TOKENS_WORD: 256,
  MAX_TOKENS_WORD_CONTEXT: 512,
  MAX_TOKENS_PHRASE_MIN: 512,
  MAX_TOKENS_PHRASE_MAX: 1024,
  MAX_TOKENS_RETRY_CEILING: 4096,
  PHRASE_TOKEN_MULTIPLIER: 1.5,
  TEMPERATURE: 0.1,
} as const;

export const API = {
  CONNECTION_TIMEOUT: 15000,
} as const;

/**
 * Failover de INSTANCIAS dentro de un front-end: si la instancia activa
 * falla (transitorio o traducción vacía) se prueba la siguiente del
 * catálogo — tope por llamada para acotar latencia peor-caso.
 */
export const PROXY = {
  INSTANCE_FAILOVER_MAX: 3,
} as const;

export const CACHE = {
  TTL_MS: 30 * 60 * 1000,
  MAX_ENTRIES: 500,
} as const;

/** Selector de cualquier contenedor de traducción inyectado en la página. */
export const CONTAINER_SELECTOR = '.ext-trans-container, .ext-trans-fluid-container';

/**
 * Traducción de página (Ctrl+Shift+L): acotación de coste/latencia. La
 * colección corta en MAX_SEGMENTS/MAX_CHARS; los segmentos viajan al
 * background en chunks (MAX_IN_FLIGHT en vuelo) para render progresivo y
 * fallos aislados; los providers sin batch nativo se llaman con un pool de
 * POOL_CONCURRENCY (nunca Promise.all desbocado → throttling 429).
 */
export const PAGE_TRANSLATION = {
  SHORTCUT_KEY: 'l',
  MAX_SEGMENTS: 300,
  MAX_CHARS: 20000,
  CHUNK_SIZE: 40,
  CHUNK_CHARS: 8000,
  MAX_IN_FLIGHT: 2,
  POOL_CONCURRENCY: 5,
  VIEWPORT_MARGIN_RATIO: 0.5,
} as const;

/**
 * Interruptores GLOBALES de vista (Ctrl+Shift+1 / Ctrl+Shift+2): ponen TODAS
 * las traducciones ya hechas en la cara ORIGINAL o en la TRADUCIDA. Cubren
 * palabra, frase (K), cut y página (L) porque todos los flujos comparten el
 * mismo registro de contenedores. Interruptor PUNTUAL — no hay modo
 * persistente: lo que se traduzca después se comporta normal. Dígitos porque
 * ninguna combinación Ctrl+Shift+dígito está reservada por navegador alguno
 * (T/N/W/P/J/I sí). Se empareja por e.code (Digit1/Numpad1): físico,
 * independiente del layout — con Shift, e.key sería '!', '¡' o '"' según mapa.
 */
export const VIEW_TOGGLE = {
  ORIGINAL_KEY: '1',
  TRANSLATED_KEY: '2',
} as const;

/**
 * Auto-traducción de página: armada por el primer Ctrl+Shift+L, desarmada
 * por otra pulsación o al desactivar la extensión. Triggers: mutaciones,
 * cambios de visibilidad por atributo, scroll/resize y un escaneo periódico
 * de red de seguridad. Tras chunks fallidos, re-conduce con backoff acotado.
 */
export const AUTO_PAGE = {
  SCAN_DEBOUNCE_MS: 800,
  SCAN_MAX_WAIT_MS: 4000,
  SCROLL_DEBOUNCE_MS: 600,
  BADGE_MIN_SEGMENTS: 40,
  PERIODIC_SCAN_MS: 10000,
  FAIL_RETRY_DELAYS_MS: [8000, 20000, 60000],
  MAX_FAIL_RETRIES: 5,
} as const;

/** Badge flotante de progreso durante los runs de traducción de página. */
export const PAGE_BADGE_CLASS = 'ext-page-trans-badge';
