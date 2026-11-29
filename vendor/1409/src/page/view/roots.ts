/**
 * Shadow DOM abierto: raíces alternativas de documento y la hoja mínima de
 * estilos para que las traducciones inyectadas dentro de web components se
 * vean igual que fuera.
 *
 * Las custom properties CSS (`--ext-trans-*`, definidas en <html>) CRUZAN la
 * frontera shadow por herencia — basta con inyectar las REGLAS, no los valores.
 * Los shadow roots cerrados son inalcanzables por diseño de la plataforma
 * (limitación compartida con todo traductor de página).
 */

/**
 * Reglas mínimas para contenedores y loadings dentro de un shadow root:
 * espejo de las clases equivalentes de content.css (la hoja completa del
 * documento no puede ni debe penetrar raíces ajenas).
 */
const SHADOW_CSS = `
.ext-trans-container, .ext-trans-fluid-container {
  font-family: inherit; font-size: inherit; line-height: inherit;
  letter-spacing: inherit; text-transform: inherit;
  pointer-events: auto; display: inline; cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}
.ext-trans-container:hover, .ext-trans-fluid-container:hover {
  background-color: var(--ext-trans-hover-bg, rgba(0, 0, 0, 0.05));
  border-radius: var(--ext-trans-hover-radius, 3px);
}
.ext-trans-container.ext-trans-flipped,
.ext-trans-fluid-container.ext-trans-fluid-flipped {
  color: var(--ext-trans-color, #0645ad);
  font-weight: var(--ext-trans-font-weight, 500);
}
.ext-trans-loading {
  background: rgba(59, 130, 246, 0.15);
  border-radius: 4px;
  animation: ext-trans-pulse 1.2s ease-in-out infinite;
}
@keyframes ext-trans-pulse {
  0%, 100% { background: rgba(59, 130, 246, 0.08); }
  50% { background: rgba(59, 130, 246, 0.22); }
}
`;

const SHADOW_STYLE_ATTR = 'data-ext-1409-shadow-styles';

/** La raíz de documento de un nodo cuando es un shadow root abierto; null si no. */
export function shadowRootOf(node: Node): ShadowRoot | null {
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root : null;
}

/**
 * Todas las raíces documentales traducibles: document.body más cada shadow
 * root ABIERTO (recursivo — los components anidan components).
 */
export function findOpenShadowRoots(scope: ParentNode = document): ShadowRoot[] {
  const roots: ShadowRoot[] = [];
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const el = node as Element;
    if (el.shadowRoot) {
      roots.push(el.shadowRoot);
      roots.push(...findOpenShadowRoots(el.shadowRoot));
    }
  }
  return roots;
}

/**
 * Inyecta la hoja mínima en el shadow root UNA vez (idempotente por marca).
 * Devuelve el <style> instalado.
 */
export function ensureShadowStyles(root: ShadowRoot): HTMLStyleElement {
  const existing = root.querySelector<HTMLStyleElement>(`style[${SHADOW_STYLE_ATTR}]`);
  if (existing) return existing;
  const el = document.createElement('style');
  el.setAttribute(SHADOW_STYLE_ATTR, '');
  el.textContent = SHADOW_CSS;
  root.prepend(el);
  return el;
}
