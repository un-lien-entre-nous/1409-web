import {
  activeContainers,
  getLastUserAction,
  releaseContainersSilently,
} from '~/page/view/containers';
import { findOpenShadowRoots } from '~/page/view/roots';
import { reviveContainer } from './self-healing';

/**
 * Vigía de mutaciones — la defensa GENERAL contra re-renders de CUALQUIER
 * sitio (SPAs, componentes data-bound, hidrataciones). Dos clases de daño,
 * dos respuestas:
 *
 *  - CONTENEDOR CONECTADO con firma de hermanos rancia (descuadre): el sitio
 *    re-renderizó ALREDEDOR de él. Reversión silenciosa al texto original con
 *    normalize() — el host queda íntegro para el siguiente re-stamp.
 *  - CONTENEDOR DESCONECTADO: el sitio destruyó el nodo directamente. Se
 *    REVIVE sobre su texto original re-localizado (self-healing.ts); solo se
 *    suelta si no hay nada seguro contra lo que re-localizar.
 *
 * Robustez temporal:
 *  - Ventana de gracia de 500 ms tras la última acción de usuario: nuestras
 *    propias animaciones diferidas no provocan falsos positivos. La
 *    desconexión es inequívocamente externa y no la consume.
 *  - Debounce de 150 ms: las ráfagas de mutaciones (inyección de página,
 *    SPAs ocupadas) se coalescen en UN chequeo.
 *  - Dos fases JAMÁS entrelazadas: se evalúa CADA contenedor contra el DOM
 *    pre-revert y solo después se aplica — un revert es a su vez una mutación
 *    propia y decidir mientras se revierte cascaba (un hermano sano moría por
 *    el revert de su vecino).
 */
export function createMutationSentinel(): MutationObserver {
  let scheduled = false;

  const OBSERVE_OPTS: MutationObserverInit = { childList: true, subtree: true, characterData: true };
  const observedRoots = new Set<Node>();

  /** Observa una raíz nueva UNA vez (documento, shadow roots abiertos). */
  const observeRoot = (observer: MutationObserver, root: Node): void => {
    if (observedRoots.has(root)) return;
    observedRoots.add(root);
    observer.observe(root, OBSERVE_OPTS);
  };

  /** Registra shadow roots abiertos dentro de un subárbol recién añadido. */
  const scanForNewHosts = (observer: MutationObserver, added: Node): void => {
    if (added.nodeType !== Node.ELEMENT_NODE) return;
    const el = added as Element;
    if (el.shadowRoot) observeRoot(observer, el.shadowRoot);
    for (const child of el.querySelectorAll('*')) {
      if (child.shadowRoot) observeRoot(observer, child.shadowRoot);
    }
  };

  const checkContainers = (): void => {
    scheduled = false;
    const graceActive = Date.now() - getLastUserAction() <= 500;
    let graceBlocked = false;

    // FASE 1 — evaluar contra el DOM actual, sin tocar nada.
    const doomed: HTMLElement[] = [];
    const orphaned: HTMLElement[] = [];
    activeContainers.forEach((el) => {
      if (!el.isConnected) {
        // Traqueado pero desconectado: lo destruyó el SITIO (todas nuestras
        // vías de revert des-registran primero). Se revive en la fase 2.
        orphaned.push(el);
        return;
      }
      const parent = el.parentElement;
      if (!parent) return;
      let currentSig = '';
      for (const child of parent.childNodes) {
        if (child !== el) currentSig += child.textContent || '';
      }
      if (el.dataset.siblingSig === undefined) {
        el.dataset.siblingSig = currentSig;
      } else if (el.dataset.siblingSig !== currentSig) {
        // La gracia POSPONE, no cancela: la señal se re-evalúa al expirar.
        if (graceActive) graceBlocked = true;
        else doomed.push(el);
      }
    });

    if (doomed.length > 0) {
      // FASE 2 — aplicar en DOS fases (veredictos leídos contra el DOM
      // pre-mutación) y orden inverso al de registro: los splits anidados se
      // funden de dentro hacia afuera y una suelta no contamina el veredicto
      // de la siguiente. El refresh interno va CON ALCANCE (padres liberados)
      // — un refresh global lavaría la firma rancia de los que la gracia
      // pospuso y jamás se liberarían.
      releaseContainersSilently(doomed.reverse());
    }
    for (const el of orphaned) {
      if (!reviveContainer(el)) activeContainers.delete(el);
    }

    // Re-agendar lo que la gracia pospuso: ninguna reconciliación debe
    // esperar a la próxima mutación ajena para suceder.
    if (graceBlocked && !scheduled) {
      scheduled = true;
      setTimeout(checkContainers, 600);
    }
  };

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        for (const added of m.addedNodes) scanForNewHosts(observer, added);
      }
    }
    if (scheduled) return;
    scheduled = true;
    setTimeout(checkContainers, 150);
  });

  // Frames sin <body> (about:blank, srcdoc, XML/RSS — el script corre con
  // allFrames): observar null lanza TypeError y mataba el arranque COMPLETO
  // de la sesión en ese frame. Sin body no hay nada que vigiar aquí; los
  // shadow roots abiertos siguen observándose y el observer queda operativo.
  if (document.body) observeRoot(observer, document.body);
  for (const root of findOpenShadowRoots()) observeRoot(observer, root);
  return observer;
}
