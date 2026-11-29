/**
 * Preservación del text node ANFITRIÓN — la cura estructural de la clase
 * "el título del nuevo video desaparece".
 *
 * Los frameworks con data-binding (Polymer/Lit en YouTube, Angular, Vue,
 * hydration de React) NO re-crean sus text nodes al actualizar datos:
 * sostienen una REFERENCIA al nodo exacto que estamparon y le escriben
 * `.data` en cada actualización. Si nuestra inyección DESTRUYE ese nodo
 * (deleteContents + insertNode), la siguiente escritura del framework cae
 * en un nodo detachado: el contenido nuevo JAMÁS renderiza — el título del
 * video siguiente "desaparece" sin error visible. Revertir temprano no
 * ayuda: la identidad del nodo murió en el instante de la inyección, no en
 * el del revert. Tampoco ayuda normalize(): el nodo fusionado resultante
 * es un nodo NUEVO — la referencia del framework sigue muerta.
 *
 * Esta familia mantiene el nodo anfitrión VIVO Y CONECTADO todo el tiempo:
 *
 *  - preserveHostInsert aísla el texto cubierto con splitText (el nodo
 *    original CONSERVA su identidad — splitText deja el prefijo en el mismo
 *    objeto), lo deja en blanco y coloca el elemento (contenedor o loading
 *    span) a su lado. El whitespace de borde (frase fluid) se separa como
 *    nodos vivos, no recién creados.
 *  - restoreHostText re-escribe el texto original EN EL MISMO NODO y retira
 *    los fragmentos del split: la estructura del host queda EXACTAMENTE
 *    pre-inyección, así la siguiente escritura del framework renderiza
 *    donde siempre renderizó.
 *  - Si el framework ya escribió contenido fresco en su nodo (root.data
 *    cambió bajo nosotros), las vías SILENCIOSAS sueltan el elemento sin
 *    escribir: jamás se pisa el contenido del sitio — duplicar o borrar el
 *    título ajeno queda matemáticamente imposible. La vía de USUARIO
 *    (force) escribe siempre: su intención manda.
 *
 * Fallback honesto: los ranges multi-nodo (selecciones cruzando elementos)
 * no tienen un único nodo anfitrión — preserveHostInsert devuelve false y
 * el llamador sigue la vía clásica (deleteContents + replaceWith +
 * normalize).
 *
 * EXCLUSIVIDAD DE COBERTURA (anti-doble-traducción): los nodos bajo una
 * anatomía viva quedan registrados como GESTIONADOS (isPreservedHostNode) —
 * el colector de página jamás cosecha texto de una región que ya tiene
 * dueño, y las re-localizaciones (revive, settle) rehúsan aterrizar sobre
 * ella. La región la reconcilia el vigía de mutaciones (release/revive) y
 * el escaneo periódico la cosecha limpia cuando queda libre. Además, toda
 * inyección que cubra una región con dueño SUPLANTA al contenedor viejo
 * (lo suelta SIN escribir: su original no debe materializarse — la nueva
 * inyección ya cubre ese texto; escribirlo duplicaría el contenido, el bug
 * del "Mostrar más" de las SPAs con line-clamp).
 */

import { CONTAINER_SELECTOR } from '~/core/config';

interface HostAnatomy {
  /** El text node ORIGINAL del framework (identidad preservada por splitText). */
  root: Text;
  /** Nodo que contenía exactamente el núcleo cubierto (=== root si cubría desde 0). */
  core: Text;
  /** Texto del núcleo, sin el whitespace que ya vive en nodos de borde. */
  coreText: string;
  /** Nodos intermedios creados por nuestros splits (ws de borde y resto final). */
  fragments: Text[];
  /** Captura byte-exacta de fragments en el instante de la inyección. */
  fragmentTexts: string[];
  /**
   * data de root tras TODOS los splits de la inyección: es la referencia
   * VIRGEN contra la que detectamos una escritura DEL SITIO en su nodo. No
   * es siempre `prefix`: cuando el range cubría desde el offset 0 del nodo
   * con whitespace inicial (frase fluid), el LEAD queda en root (el propio
   * root pasa a figurar — y solo entonces — como fragmento leadNode), así
   * comparar contra `prefix` falsearía siteWrote en CADA suelta.
   */
  rootExpected: string;
  /** data de root tras aislar (la porción [0, start) que nunca tocamos). */
  prefix: string;
  /** Texto íntegro del nodo anfitrión pre-inyección (lo que restore re-escribe). */
  hostFullText: string;
  /** Offsets del texto cubierto (crudo, con ws) dentro del host restaurado. */
  start: number;
  end: number;
  /** Offset del núcleo (sin ws de borde) dentro del host restaurado. */
  coreStart: number;
}

const anatomies = new WeakMap<HTMLElement, HostAnatomy>();

/**
 * NÚCLEOS bajo gestión de una anatomía VIVA (la región exacta cubierta).
 * WeakSet: las entradas no impiden el GC y las referencias muertas (re-stamp
 * del sitio) son inofensivas — solo tienen efecto sobre nodos conectados.
 */
const managedNodes = new WeakSet<Text>();

/**
 * Índice nodo → anatomías vivas que lo referencian (como root, core o
 * fragmento). Es la base de la CONVIVENCIA: cuando un gesto nuevo parte un
 * nodo que otra anatomía en vuelo aún reclama, las snapshots de ésta deben
 * re-baselinearse o su restore leería "site wrote" FALSO (nuestra mutación
 * propia, no la del sitio) y soltaría sin escribir el loading span — que
 * sostiene la ÚNICA copia de la palabra: la palabra desaparece (bug de las
 * palabras rápidas consecutivas con proveedores lentos).
 */
const nodeOwners = new WeakMap<Text, Set<HTMLElement>>();

function indexNode(node: Text, owner: HTMLElement): void {
  let set = nodeOwners.get(node);
  if (!set) {
    set = new Set();
    nodeOwners.set(node, set);
  }
  set.add(owner);
}

function unindexNode(node: Text, owner: HTMLElement): void {
  const set = nodeOwners.get(node);
  if (!set) return;
  set.delete(owner);
  if (set.size === 0) nodeOwners.delete(node);
}

function indexAnatomy(a: HostAnatomy, owner: HTMLElement): void {
  indexNode(a.root, owner);
  indexNode(a.core, owner);
  a.fragments.forEach((f) => indexNode(f, owner));
}

function unindexAnatomy(a: HostAnatomy, owner: HTMLElement): void {
  unindexNode(a.root, owner);
  unindexNode(a.core, owner);
  a.fragments.forEach((f) => unindexNode(f, owner));
}

/** Anatomías VIVAS de otros dueños que referencian `x`. */
function foreignAnatomies(x: Text, except: HTMLElement): { owner: HTMLElement; a: HostAnatomy }[] {
  const out: { owner: HTMLElement; a: HostAnatomy }[] = [];
  const set = nodeOwners.get(x);
  if (!set) return out;
  for (const owner of set) {
    if (owner === except) continue;
    const a = anatomies.get(owner);
    if (a) out.push({ owner, a });
  }
  return out;
}

/** Des-registro de containers.ts al suplantar (fuera de activeContainers). */
let supersedeHook: ((el: HTMLElement) => void) | null = null;

export function setSupersedeHook(fn: ((el: HTMLElement) => void) | null): void {
  supersedeHook = fn;
}

/** ¿Está este text node bajo gestión de un contenedor/loading vivo? */
export function isPreservedHostNode(node: Node | null): boolean {
  return !!node && node.nodeType === Node.TEXT_NODE && managedNodes.has(node as Text);
}

export interface PreserveOptions {
  /** Whitespace inicial a extraer del núcleo como nodo vivo (frase fluid). */
  lead?: string;
  /** Whitespace final a extraer del núcleo como nodo vivo (frase fluid). */
  trail?: string;
}

/**
 * Inserta `el` sobre el texto del range PRESERVANDO el nodo anfitrión:
 * aísla el tramo cubierto en su propio nodo (vivo), lo deja en blanco y
 * coloca `el` a su lado. false cuando el range no vive en un único text
 * node — el llamador debe seguir su vía clásica.
 */
export function preserveHostInsert(
  range: Range,
  el: HTMLElement,
  opts?: PreserveOptions,
): boolean {
  const sc = range.startContainer;
  if (sc !== range.endContainer || sc.nodeType !== Node.TEXT_NODE) return false;
  const node = sc as Text;
  const s = range.startOffset;
  const e = range.endOffset;
  if (e <= s || s < 0 || e > node.length) return false;

  try {
    const covered = node.data.slice(s, e);
    const fragments: Text[] = [];
    const fragmentTexts: string[] = [];

    // Aislar [s,e): el split del FINAL va primero para no mover offsets.
    let tail: Text | null = null;
    let tailText = '';
    if (e < node.length) {
      tail = node.splitText(e);
      fragments.push(tail);
      fragmentTexts.push(tail.data);
    }
    let core: Text = s > 0 ? node.splitText(s) : node;
    const prefix = s > 0 ? node.data : '';
    if (tail) tailText = tail.data;

    // Whitespace de borde (frase fluid): nodos vivos con SU texto original.
    const lead = opts?.lead && covered.startsWith(opts.lead) ? opts.lead : '';
    let leadNode: Text | null = null;
    if (lead) {
      leadNode = core;
      core = core.splitText(lead.length);
      fragments.unshift(leadNode);
      fragmentTexts.unshift(leadNode.data);
    }
    const trail = opts?.trail && core.data.endsWith(opts.trail) ? opts.trail : '';
    let trailNode: Text | null = null;
    if (trail) {
      trailNode = core.splitText(core.length - trail.length);
      fragments.push(trailNode);
      fragmentTexts.push(trailNode.data);
    }

    // CONVIVENCIA: los splits de `node` afectan a anatomías vecinas EN VUELO
    // (su root quedó acortado o uno de sus fragmentos quedó partido). Sin
    // re-baseline, su restore leería siteWrote FALSO — nuestra mutación propia
    // disfrazada de escritura del sitio — y soltaría SIN escribir el loading
    // span, que sostiene la ÚNICA copia de su palabra: la palabra desaparece
    // (bug de las palabras rápidas consecutivas con proveedores lentos). Los
    // restos no-propios del split se ADOPTAN: la concatenación
    // root+core+fragments de cada anatomía queda invariante y hostFullText
    // sigue siendo la verdad reconstruible del nodo original. El core propio
    // (en blanco) jamás se adopta: materializarlo es tarea de SU restore.
    const ownPieces = [
      ...(leadNode ? [leadNode] : []),
      ...(trailNode ? [trailNode] : []),
      ...(tail ? [tail] : []),
    ];
    for (const { owner, a: foreign } of foreignAnatomies(node, el)) {
      // node===core ⇒ este MISMO preserve va a blanquearlo (core.nodeValue=''
      // más abajo): los snapshots vecinos deben esperar el estado POST (''),
      // no el pre-split — si no, su restore leería siteWrote falso en cuanto
      // la inyección propia (contenedor sobre el materializado) lo blanqueara.
      const expected = node === core ? '' : node.data;
      if (foreign.root === node) foreign.rootExpected = expected;
      const fi = foreign.fragments.indexOf(node);
      if (fi >= 0) foreign.fragmentTexts[fi] = expected;
      for (const piece of ownPieces) {
        foreign.fragments.push(piece);
        foreign.fragmentTexts.push(piece.data);
        indexNode(piece, owner);
      }
    }

    const coreText = core.data;
    core.nodeValue = '';
    core.after(el);
    const anatomy: HostAnatomy = {
      root: node,
      core,
      coreText,
      fragments,
      fragmentTexts,
      rootExpected: node.data,
      prefix,
      hostFullText: prefix + covered + tailText,
      start: prefix.length,
      end: prefix.length + covered.length,
      coreStart: prefix.length + lead.length,
    };
    anatomies.set(el, anatomy);
    indexAnatomy(anatomy, el);
    // Sólo el NÚCLEO queda bajo gestión exclusiva del colector: es la región
    // exacta cubierta. El root (prefijo) y los fragments (ws/cola) siguen
    // siendo texto del sitio SIN cubrir — cosechables como cobertura disjunta
    // legítima; el solape lo resuelve la suplantación en la inyección. Esto
    // evita congelar el resto de un nodo parcialmente cubierto (revive-prefijo).
    managedNodes.add(core);
    // La nueva inyección es la dueña de la región: los contenedores vivos que
    // cubría quedan suplantados (soltados SIN escribir). Los boundary points
    // del range se ajustaron solos con los splits — la geometría sigue válida.
    supersedeOverlapping(range, el);
    return true;
  } catch {
    return false;
  }
}

export type HostRestore =
  | { kind: 'wrote'; node: Text; start: number; end: number; coreStart: number }
  | { kind: 'site'; node: Text; start: number; end: number }
  | { kind: 'dead' }
  | { kind: 'absent' };


/**
 * Suelta `el` y devuelve el host a su estado pre-inyección escribiendo EN el
 * mismo nodo anfitrión (la referencia del framework sobrevive).
 *
 *  - wrote: restauramos el texto original en el nodo (force pisa contenido
 *    del sitio que llegó después — solo para la vía de USUARIO). El elemento
 *    queda retirado del DOM.
 *  - site: el framework ya escribió contenido fresco en SU nodo; soltamos
 *    sin escribir para no pisarlo/duplicarlo. El elemento queda retirado.
 *  - dead: el host re-estampó y la anatomía ya no está conectada — el
 *    elemento NO se toca: el llamador debe seguir su vía clásica (el
 *    contenido fresco del sitio puede no contener el original, así que
 *    escribirlo sigue siendo lo correcto).
 *  - absent: sin anatomía (range multi-nodo o inyección legacy).
 */
export function restoreHostText(el: HTMLElement, opts?: { force?: boolean }): HostRestore {
  const a = anatomies.get(el);
  if (!a) return { kind: 'absent' };
  anatomies.delete(el);
  unmanage(a);
  const { root, core, fragments, fragmentTexts } = a;

  if (!root.isConnected || !core.isConnected) {
    unindexAnatomy(a, el);
    return { kind: 'dead' };
  }

  // ¿Escribió el framework en SU nodo mientras vivíamos ahí?
  const siteWrote =
    root.data !== a.rootExpected ||
    core.data !== '' ||
    fragments.some((f, i) => f.data !== fragmentTexts[i]);

  if (siteWrote && !opts?.force) {
    unindexAnatomy(a, el);
    el.remove();
    if (core !== root && core.data === '') core.remove();
    // Fragmentos vírgenes: el contenido fresco del root los reemplaza;
    // los alterados por terceros se respetan (contenido ajeno).
    // ROOT JAMÁS SE REMUEVE (puede figurar como fragmento lead cuando el
    // range cubría su offset 0 — es el nodo del framework y debe vivir).
    fragments.forEach((f, i) => {
      if (f !== root && f.isConnected && f.data === fragmentTexts[i]) f.remove();
    });
    return { kind: 'site', node: root, start: a.start, end: a.end };
  }

  // RESTORE LITE — linaje COMPARTIDO con anatomías vecinas en vuelo: los
  // gestos rápidos consecutivos parten el mismo nodo original y sus snapshots
  // solo son verdaderos si NADIE re-escribe el root entero. Materializa
  // únicamente el tramo propio, ADOPTA el nodo nuevo en las anatomías vecinas
  // que cubren esta posición (su hostFullText lo incluye — la concatenación
  // queda invariante) y deja el resto del linaje intacto: la reconstrucción
  // la completan los restores vecinos con sus snapshots re-baselineados. Con
  // esto, cualquier orden de settles reconstruye el texto exacto — jamás un
  // hostFullText rancio pisando traducciones ajenas (deformación «Americun»)
  // ni un restore completo que descuelgue a los vecinos (parásito
  // «fuevisitasprofessor»).
  // force autoriza restaurar el texto propio, no reconstruir regiones que
  // ahora pertenecen a otros contenedores (también durante un corte).
  if (composedWithForeign(a, el)) {
    const covered = a.coreText;

    if (core === root) {
      // La palabra cubría el OFFSET 0 del nodo (core===root): un restore
      // completo reescribiría el texto ÍNTEGRO y descuelgaría los containers
      // ya asentados de los gestos más nuevos (sus raíces son nuestros
      // fragments adoptados). Se escribe en root SOLO el tramo propio — los
      // fragmentos ajenos siguen vivos y cada vecino materializa lo suyo.
      root.data = covered;
      for (const { a: foreign } of foreignAnatomies(root, el)) {
        // Espejo: los vecinos esperan el estado POST-escritura de root.
        if (foreign.root === root) foreign.rootExpected = covered;
        const fi = foreign.fragments.indexOf(root);
        if (fi >= 0) foreign.fragmentTexts[fi] = covered;
      }
      unindexAnatomy(a, el);
      el.remove();
      return { kind: 'wrote', node: root, start: 0, end: covered.length, coreStart: 0 };
    }

    const materialized = document.createTextNode(covered);
    core.replaceWith(materialized);
    for (const { owner, a: foreign } of foreignAnatomies(root, el)) {
      foreign.fragments.push(materialized);
      foreign.fragmentTexts.push(covered);
      indexNode(materialized, owner);
    }
    el.remove();
    unindexAnatomy(a, el);
    return { kind: 'wrote', node: materialized, start: 0, end: covered.length, coreStart: 0 };
  }

  root.data = a.hostFullText;
  if (core !== root) core.remove();
  fragments.forEach((f) => {
    if (f !== root && f.isConnected) f.remove();
  });
  el.remove();
  unindexAnatomy(a, el);
  return { kind: 'wrote', node: root, start: a.start, end: a.end, coreStart: a.coreStart };
}

/** ¿Hay anatomías vecinas VIVAS referenciando algún nodo de la nuestra? */
function composedWithForeign(a: HostAnatomy, el: HTMLElement): boolean {
  const nodes = [a.root, a.core, ...a.fragments];
  return nodes.some((n) => foreignAnatomies(n, el).length > 0);
}

/** Retira del registro de gestión el núcleo de una anatomía (inversa de preserve). */
function unmanage(a: HostAnatomy): void {
  managedNodes.delete(a.core);
}

/**
 * SUPLANTA los contenedores vivos cuya cobertura intersecta `range`: su
 * elemento en sí, o su NÚCLEO (el nodo que cubren — nunca el root: su
 * prefijo es texto ajeno intacto y los contenedores vecinos de un mismo
 * nodo son legítimos), cae dentro de la nueva inyección. Suplantar es
 * soltar SIN escribir — el texto que el viejo cubría pasa a ser
 * responsabilidad de la nueva inyección, y materializar su original
 * duplicaría el contenido. La anatomía se retira, el elemento se suelta y
 * el hook (containers.ts) lo des-registra de la población activa.
 */
export function supersedeOverlapping(range: Range, exceptEl?: HTMLElement): void {
  const anc = range.commonAncestorContainer;
  const scope = anc.nodeType === Node.ELEMENT_NODE ? (anc as Element) : anc.parentElement;
  if (!scope?.querySelectorAll) return;
  // Los LOADING SPANS también se suplantan: dos gestos sobre la misma región
  // (doble-clic repetido sobre la misma palabra en vuelo) no deben apilar dos
  // anatomías luchando por el mismo linaje. El suplantado cae SIN escribir;
  // su request, al asentar, cae a la vía absent → materializa el original y
  // re-localiza (la nueva cobertura ya sostiene la traducción).
  scope.querySelectorAll<HTMLElement>(`${CONTAINER_SELECTOR}, .ext-trans-loading`).forEach(
    (old) => {
      if (old === exceptEl || !old.isConnected) return;
      const a = anatomies.get(old);
      const covered = a
        ? range.intersectsNode(old) || range.intersectsNode(a.core)
        : range.intersectsNode(old);
      if (!covered) return;
      anatomies.delete(old);
      if (a) unindexAnatomy(a, old);
      old.remove();
      supersedeHook?.(old);
    },
  );
}
