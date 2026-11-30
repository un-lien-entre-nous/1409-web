import { CONTAINER_SELECTOR } from '~/core/config';

import { refreshSiblingSigs } from '~/page/view/containers';
import { isPreservedHostNode, preserveHostInsert } from '~/page/view/host-preserve';
import { findTextInBlock } from '~/page/view/dom-utils';

/**
 * Auto-sanación de traducciones destruidas por el sitio DESPUÉS de la
 * inyección: los componentes data-bound de cualquier framework re-estampan
 * su DOM en actualizaciones de datos y matan nuestros contenedores sin
 * avisar. El vigía de mutaciones detecta la desconexión (solo el sitio puede
 * causarla: todas nuestras vías de revert des-registran primero) y aquí se
 * re-inserta EL MISMO elemento sobre su texto original re-localizado en el
 * DOM vivo — estado de flip, datasets y estilo sobreviven intactos.
 *
 * Raíces de rescate: al inyectar se registra el bloque donde nació el
 * contenedor y el host con más probabilidades de sobrevivir el re-stamp
 * (el custom-element ancestro más cercano — ver view/dom-utils.ts).
 *
 * Seguridad anti-bucle: si el sitio (o OTRA extensión de traducción) restaura
 * activamente el texto original, cada revive nuestro dispara un borrado
 * fresco suyo — una guerra de parpadeo visible. Dos sanaciones cubren
 * borrados honestos puntuales; un tercero demuestra un oponente reactivo y
 * la jugada correcta es dejar de alimentar la guerra: soltar con UN aviso.
 */
interface RevivalRoots {
  block: Node;
  rescue: Node | null;
  afterOffset?: number;
  revives: number;
}

const revivalRoots = new WeakMap<HTMLElement, RevivalRoots>();

/** Máximo de sanaciones por contenedor antes de la rendición honesta. */
const MAX_CONTAINER_REVIVALS = 2;

/**
 * Registra dónde nació un contenedor recién inyectado. Llamar justo tras la
 * inyección, con las raíces capturadas ANTES de que ella mutara el range.
 */
export function trackInjection(
  container: HTMLElement,
  blockRoot: Node,
  rescueRoot: Node | null,
  afterOffset?: number,
): void {
  revivalRoots.set(container, { block: blockRoot, rescue: rescueRoot, afterOffset, revives: 0 });
}

/**
 * Re-inserta un contenedor destruido por el sitio sobre su texto original en
 * el DOM VIVO. Devuelve false — el llamador lo suelta del tracking — cuando
 * no hay nada seguro contra lo que re-localizar: no traqueado, sin texto
 * original, ambas raíces muertas (navegación real), el texto desaparecido, la
 * única ocurrencia dentro de otro contenedor nuestro (nunca anidar), o tope
 * de sanaciones alcanzado.
 */
export function reviveContainer(el: HTMLElement): boolean {
  const entry = revivalRoots.get(el);
  if (!entry) return false;
  const original = el.dataset.originalText;
  if (!original) return false;

  const root = entry.block.isConnected
    ? entry.block
    : entry.rescue && entry.rescue.isConnected
      ? entry.rescue
      : null;
  if (!root) return false;

  const range = findTextInBlock(root, original, entry.afterOffset);
  if (!range) return false;
  if (range.startContainer.parentElement?.closest(CONTAINER_SELECTOR)) return false;
  // Texto re-localizado bajo gestión de OTRO contenedor vivo: la región ya
  // tiene dueño — revivir encima duplicaría la cobertura.
  if (isPreservedHostNode(range.startContainer) || isPreservedHostNode(range.endContainer)) {
    return false;
  }

  if (entry.revives >= MAX_CONTAINER_REVIVALS) {
    console.warn(
      '[1409] translation dropped: the site keeps restoring the original text here (hostile re-renderer or a conflicting extension) —',
      original.slice(0, 60),
    );
    return false;
  }

  entry.revives++;
  // El texto re-localizado vive en el nodo FRESCO del sitio: preservarlo
  // (vivo y en blanco) para no recrear la referencia muerta que este módulo
  // existe para sanar.
  const scope = el.parentElement;
  if (!preserveHostInsert(range, el)) {
    range.deleteContents();
    range.insertNode(el);
  }
  if (el.parentElement) refreshSiblingSigs(el.parentElement);
  else if (scope) refreshSiblingSigs(scope);
  return true;
}
