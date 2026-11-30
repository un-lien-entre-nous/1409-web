import { CONTAINER_SELECTOR } from '~/core/config';

/**
 * Vigía genérico de navegación same-document (SPA) — ningún hostname conocido.
 *
 * Problema: las apps navegan sin recargar el documento y el framework re-estampa
 * regiones de la página. Nuestras traducciones inyectadas sustituyeron text
 * nodes que el framework considera suyos (bindings): si el framework estampa
 * ANTES de que restauremos el original, escribe en una referencia muerta (el
 * contenido nuevo NUNCA renderiza) y el contenido viejo se fragmenta.
 *
 * Por eso este vigía tiene DOS tiempos de defensa, ambos agnósticos de sitio:
 *
 *  TEMPRANO (revert ANTES de la navegación):
 *   - Navigation API `navigate`: dispara al INICIARSE la navegación SPA, antes
 *     de cualquier re-stamp del framework.
 *   - Click capture en anchors same-origin: la fase capture en document corre
 *     antes que los handlers bubble de cualquier framework. Solo botón
 *     izquierdo, sin modificadores (Alt es el gesto de traducir), mismo
 *     origin, sin target/download, no anclas locales — criterio 100%
 *     estructural.
 *
 *  TARDÍO (red de seguridad si las tempranas no existen):
 *   - `popstate` + `hashchange` (atrás/adelante, anclas);
 *   - Sonda de `location.pathname + location.search` cada PROBE_INTERVAL_MS
 *     (la única vía de ver pushState en navegadores sin Navigation API).
 *
 * El estado trackeado EXCLUYE el hash: saltar a un ancla del mismo documento
 * nunca revuelve traducciones (`/p#a` → `/p#b` es no-op; `/p` → `/q` dispara).
 * Todo señalamiento converge en UN check idempotente: tras disparar, la URL
 * queda registrada y señales redundantes del mismo cambio son no-op.
 */
export interface NavigationWatchOptions {
  /** Intervalo de la sonda universal. Default 750 ms. */
  probeIntervalMs?: number;
  /** Inyección de la Navigation API (tests); por defecto `window.navigation`. */
  navigationTarget?: EventTarget;
}

const DEFAULT_PROBE_INTERVAL_MS = 750;

/**
 * Instala el vigía. `onNavigate` corre SIN argumentos en dos tiempos: de
 * forma TEMPRANA (navigate/click) y TARDÍA (popstate/probe) — su efecto
 * (restaurar originales) es idempotente por naturaleza.
 * Devuelve la función de desmontaje.
 */
export function installNavigationWatch(
  onNavigate: () => void,
  opts?: NavigationWatchOptions,
  target: Window = window,
): () => void {
  let lastUrl = urlWithoutHash(target.location);
  const probeMs = opts?.probeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS;

  const check = (): void => {
    if (!target.location) return;
    const current = urlWithoutHash(target.location);
    if (current === lastUrl) return;
    lastUrl = current;
    onNavigate();
  };

  // --- Red TEMPRANA 1: Navigation API (navigate dispara ANTES del re-stamp).
  const nav: EventTarget | undefined =
    opts?.navigationTarget ?? (target as unknown as { navigation?: EventTarget }).navigation;
  const onNavigateEvent = (e: Event): void => {
    // Saltos a ancla del mismo documento NO son navegación real: no revertir.
    type NavEvent = { destination?: { url?: string } };
    const dest = (e as NavEvent).destination?.url;
    if (!dest) {
      onNavigate();
      return;
    }
    try {
      if (urlWithoutHash(new URL(dest)) === lastUrl) return; // solo cambió el hash
    } catch {
      return;
    }
    onNavigate();
  };
  nav?.addEventListener('navigate', onNavigateEvent);
  nav?.addEventListener('currententrychange', check);

  // --- Red TEMPRANA 2: click capture en anchors que navegan el mismo documento.
  const onClickCapture = (e: MouseEvent): void => {
    if (clickTriggersDocumentNavigation(e, target)) onNavigate();
  };
  target.document.addEventListener('click', onClickCapture, true);

  // --- Red TARDÍA: popstate/hashchange + sonda universal.
  target.addEventListener('popstate', check);
  target.addEventListener('hashchange', check);
  const probeTimer = target.setInterval(check, probeMs);

  return () => {
    nav?.removeEventListener('navigate', onNavigateEvent);
    nav?.removeEventListener('currententrychange', check);
    target.document.removeEventListener('click', onClickCapture, true);
    target.removeEventListener('popstate', check);
    target.removeEventListener('hashchange', check);
    target.clearInterval(probeTimer);
  };
}

/** Identidad del documento sin el fragmento: el ancla no es navegación. */
function urlWithoutHash(url: URL | Location): string {
  return url.pathname + url.search;
}

/**
 * ¿Navega este click el mismo documento? Filtros estrictos contra falsos
 * positivos (cada falso positivo destruiría traducciones sin navegación):
 *  - botón izquierdo y SIN modificadores (Alt es el gesto de traducir;
 *    Ctrl/Cmd/Shift abren en otra pestaña);
 *  - un <a href> en el composedPath (cruza shadow roots abiertos);
 *  - sin target distinto de _self, sin atributo download, href parseable;
 *  - mismo origin que la página;
 *  - NO un ancla dentro de la misma vista (mismo doc sin hash ≠ navegación);
 *  - NO clicks dentro de NUESTROS contenedores/loadings: ahí el click es
 *    flip/revert de traducción (gestión propia), no navegación.
 */
export function clickTriggersDocumentNavigation(e: MouseEvent, target: Window): boolean {
  if (e.button !== 0) return false;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
  const first = (path[0] ?? e.target) as HTMLElement | null;
  if (!first) return false;
  if (first.closest(`${CONTAINER_SELECTOR}, .ext-trans-loading`)) return false;
  const anchor = first.closest<HTMLAnchorElement>('a[href]');
  if (!anchor) return false;
  if (anchor.target && anchor.target.toLowerCase() !== '_self') return false;
  if (anchor.hasAttribute('download')) return false;
  let url: URL;
  try {
    url = new URL(anchor.href);
  } catch {
    return false;
  }
  if (url.origin !== target.location.origin) return false;
  // Ancla dentro de la MISMA vista: no hay re-stamp de framework que prevenir.
  if (url.hash && urlWithoutHash(url) === urlWithoutHash(target.location)) return false;
  return true;
}
