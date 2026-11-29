import { AUTO_PAGE, CONTAINER_SELECTOR, PAGE_BADGE_CLASS } from '~/core/config';
import type { AppConfig } from '~/core/domain';

import { collectVisibleSegments } from '~/page/resilience/collector';
import { showPageNotice } from '~/page/view/page-badge';
import { runPageTranslation } from '~/page/engine/page-runner';

/**
 * Motor de auto-traducción de página: lo arma el primer Ctrl+Shift+L y lo
 * desarma otra pulsación (o desactivar la extensión). Mientras está armado,
 * el contenido que APARECE sin recarga — secciones expandidas, acordeones,
 * vistas nuevas, infinite scroll — se traduce pulsando in situ.
 *
 * Triggers (ninguno basta solo):
 *  1. Mutaciones childList + characterData (texto nuevo y reescrituras en
 *     text nodes existentes).
 *  2. Cambios de atributos de visibilidad (class/style/hidden/aria-hidden/
 *     open): pestañas y acordeones revelan nodos EXISTENTES sin añadir nada.
 *  3. scroll/resize: contenido entrando al viewport no produce mutación y el
 *     colector está acotado al viewport.
 *  4. Escaneo periódico de red de seguridad: scrolls sin eventos observables
 *     (smooth scrollers por transform) también se traducen en segundos.
 *
 * Anti-bucle: las mutaciones cuyos nodos viven dentro de nuestros
 * contenedores/loading/badge se filtran antes de programar nada; las
 * mutaciones sin letras (relojes, contadores) igual. Los escaneos van con
 * debounce de cola + tope max-wait (las páginas vivas no pueden inanicionar
 * el timer), y pasadas de seguimiento coalescidas.
 */

const LETTER_RE = /\p{L}/u;
const OWN_SELECTOR = `${CONTAINER_SELECTOR}, .ext-trans-loading, .${PAGE_BADGE_CLASS}`;

/** Cota de pasadas de seguimiento cuando las mutaciones siguen llegando a mitad de escaneo. */
const MAX_SCAN_PASSES = 3;

let enabled = false;
let getConfig: (() => AppConfig) | null = null;
let observer: MutationObserver | null = null;
let scanTimer: number | undefined;
let maxWaitTimer: number | undefined;
let scrollTimer: number | undefined;
let periodicTimer: number | undefined;
let failRetryTimer: number | undefined;
let failRetryCount = 0;
let scanning = false;
let pending = false;
let suspended = false;

/** Keep the user's page-auto choice while a temporary modal owns reading. */
export function suspendAutoPage(value: boolean): void {
  suspended = value;
  clearScanTimers();
  if (!value && enabled) scheduleScan();
}

export function isAutoPageEnabled(): boolean {
  return enabled;
}

function isOwnNode(node: Node): boolean {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return !!el?.closest(OWN_SELECTOR);
}

function nodeHasLetters(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return LETTER_RE.test(node.nodeValue ?? '');
  return LETTER_RE.test((node as Element).textContent ?? '');
}

/**
 * True cuando un lote de mutaciones añade/cambia al menos un nodo ajeno con
 * letras. Las puras eliminaciones nunca necesitan traducción.
 */
function shouldScan(mutations: MutationRecord[]): boolean {
  for (const m of mutations) {
    if (m.type === 'characterData' || m.type === 'attributes') {
      // Atributos: visibilidad volteada sobre nodos EXISTENTES (pestañas,
      // acordeones) — la guarda de letras deja fuera los estados decorativos.
      if (!isOwnNode(m.target) && nodeHasLetters(m.target)) return true;
      continue;
    }
    for (const added of m.addedNodes) {
      if (!isOwnNode(added) && nodeHasLetters(added)) return true;
    }
  }
  return false;
}

async function runScan(): Promise<void> {
  clearScanTimers();
  const cfg = getConfig?.();
  if (!enabled || suspended || !cfg) return;
  if (scanning) {
    pending = true;
    return;
  }
  scanning = true;
  try {
    let passes = 0;
    do {
      pending = false;
      const segments = collectVisibleSegments();
      if (segments.length > 0) {
        // Cada segmento pendiente pulsa in situ; el badge flotante solo se
        // suma para deltas grandes (cambios de vista), donde el progreso
        // global importa.
        const result = await runPageTranslation(segments, cfg, {
          spans: true,
          badge: segments.length > AUTO_PAGE.BADGE_MIN_SEGMENTS,
          progressLabel: 'Actualizando traducción…',
          finishLabel: '✓ Traducción actualizada',
        });
        if (result.failed === 0) {
          failRetryCount = 0; // éxito total cierra el episodio de fallos
        } else {
          // Fallo TOTAL (flap del provider): aviso — el modo spans es por lo
          // demás silencioso — más re-conducción auto-sanadora con backoff.
          if (result.failed === result.total) {
            showPageNotice('⚠ Proveedor caído — reintentando en segundo plano…');
          }
          scheduleFailRetry();
        }
      }
      passes++;
    } while (pending && enabled && !suspended && passes < MAX_SCAN_PASSES);
  } finally {
    scanning = false;
  }
}

function clearScanTimers(): void {
  if (scanTimer !== undefined) {
    clearTimeout(scanTimer);
    scanTimer = undefined;
  }
  if (maxWaitTimer !== undefined) {
    clearTimeout(maxWaitTimer);
    maxWaitTimer = undefined;
  }
}

/** Debounce de cola + tope max-wait: las páginas que nunca dejan de mutar no inanicionan el timer. */
function scheduleScan(): void {
  if (!enabled || suspended) return;
  if (scanTimer !== undefined) clearTimeout(scanTimer);
  scanTimer = window.setTimeout(runScan, AUTO_PAGE.SCAN_DEBOUNCE_MS);
  if (maxWaitTimer === undefined) {
    maxWaitTimer = window.setTimeout(runScan, AUTO_PAGE.SCAN_MAX_WAIT_MS);
  }
}

function onViewportChange(): void {
  if (!enabled || suspended) return;
  if (scrollTimer !== undefined) clearTimeout(scrollTimer);
  scrollTimer = window.setTimeout(() => {
    scrollTimer = undefined;
    void runScan();
  }, AUTO_PAGE.SCROLL_DEBOUNCE_MS);
}

/**
 * Re-conducción auto-sanadora tras un run con chunks fallidos (p. ej. flap
 * 502): otro escaneo con delays crecientes, acotado por episodio para no
 * martillear un provider muerto; el contador se resetea al primer éxito.
 */
function scheduleFailRetry(): void {
  if (!enabled || failRetryCount >= AUTO_PAGE.MAX_FAIL_RETRIES) return;
  const delays = AUTO_PAGE.FAIL_RETRY_DELAYS_MS;
  const delay = delays[Math.min(failRetryCount, delays.length - 1)] ?? 60000;
  failRetryCount++;
  if (failRetryTimer !== undefined) clearTimeout(failRetryTimer);
  failRetryTimer = window.setTimeout(() => {
    failRetryTimer = undefined;
    void runScan();
  }, delay);
}

/**
 * Arma el autopilot con la config viva por callback: cada run lee idiomas y
 * provider VIGENTES (sin objetos mutables compartidos por referencia).
 */
export function enableAutoPage(configGetter: () => AppConfig): void {
  if (enabled) return;
  enabled = true;
  getConfig = configGetter;
  observer = new MutationObserver((mutations) => {
    if (enabled && shouldScan(mutations)) scheduleScan();
  });
  // Guard análogo al del sentinel: un frame sin <body> no debe reventar el
  // armado (observe(null) lanza TypeError). El escaneo ya es null-safe
  // (collectVisibleSegments retorna [] sin body).
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open'],
    });
  }
  // capture: el scroll NO burbujea — sin capture solo veríamos el scroll del
  // document y perderíamos layouts que scrollean un contenedor interno.
  window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
  window.addEventListener('resize', onViewportChange);
  periodicTimer = window.setInterval(() => {
    if (enabled) void runScan();
  }, AUTO_PAGE.PERIODIC_SCAN_MS);
}

export function disableAutoPage(): void {
  enabled = false;
  getConfig = null;
  observer?.disconnect();
  observer = null;
  clearScanTimers();
  if (scrollTimer !== undefined) {
    clearTimeout(scrollTimer);
    scrollTimer = undefined;
  }
  if (periodicTimer !== undefined) {
    clearInterval(periodicTimer);
    periodicTimer = undefined;
  }
  if (failRetryTimer !== undefined) {
    clearTimeout(failRetryTimer);
    failRetryTimer = undefined;
  }
  failRetryCount = 0;
  window.removeEventListener('scroll', onViewportChange, true);
  window.removeEventListener('resize', onViewportChange);
}
