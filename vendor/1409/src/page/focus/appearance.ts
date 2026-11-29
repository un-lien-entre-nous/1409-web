import { CONTAINER_SELECTOR } from '~/core/config';

type Color = [number, number, number, number];
let colorContext: CanvasRenderingContext2D | null | undefined;

function rgba(value: string): Color | null {
  if (!value || value === 'transparent') return [0, 0, 0, 0];
  const rgb = value.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const parts = rgb[1]!.trim().split(/[\s,/]+/);
    const channels = parts.slice(0, 3).map(part => parseFloat(part) * (part.endsWith('%') ? 2.55 : 1));
    const a = parts[3];
    const alpha = a === undefined ? 1 : parseFloat(a) / (a.endsWith('%') ? 100 : 1);
    return channels.length === 3 && [...channels, alpha].every(Number.isFinite)
      ? [channels[0]!, channels[1]!, channels[2]!, alpha] : null;
  }
  // Let the browser resolve modern color spaces rather than approximate CSS.
  if (typeof CanvasRenderingContext2D === 'undefined') return null;
  colorContext ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!colorContext) return null;
  colorContext.clearRect(0, 0, 1, 1);
  colorContext.fillStyle = value;
  colorContext.fillRect(0, 0, 1, 1);
  const [r, g, b, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, alpha! / 255];
}

const over = (front: Color, back: Color): Color => [
  front[0] * front[3] + back[0] * (1 - front[3]),
  front[1] * front[3] + back[1] * (1 - front[3]),
  front[2] * front[3] + back[2] * (1 - front[3]), 1,
];
const rgbText = (color: Color): string => `rgb(${color.slice(0, 3).map(Math.round).join(', ')})`;
const luminance = (color: Color): number => color.slice(0, 3).map(channel => {
  const value = channel / 255;
  return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
}).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i]!, 0);

function parentOf(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

export function focusSource(range: Range): Element {
  let node: Node | null = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE || range.startOffset === (node as Text).length) {
    const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    while ((node = walker.nextNode())) {
      if (node.textContent?.trim() && range.intersectsNode(node)) break;
    }
  }
  let element: Element = node?.parentElement ?? (range.commonAncestorContainer instanceof Element
    ? range.commonAncestorContainer : document.body);
  let wrapper: Element | null;
  while ((wrapper = element.closest(`${CONTAINER_SELECTOR}, .ext-trans-loading`))) {
    element = parentOf(wrapper) ?? document.body;
  }
  return element;
}

function backgroundOf(element: Element): Color {
  const ancestors: CSSStyleDeclaration[] = [];
  for (let current: Element | null = element; current; current = parentOf(current)) ancestors.push(getComputedStyle(current));
  const scheme = ancestors.find(style => style.colorScheme && style.colorScheme !== 'normal')?.colorScheme ?? 'light';
  const darkCanvas = scheme.includes('dark') && (!scheme.includes('light') || window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  let background: Color = darkCanvas ? [18, 18, 18, 1] : [255, 255, 255, 1];
  for (const style of ancestors.reverse()) {
    const color = rgba(style.backgroundColor);
    if (color) background = over(color, background);
  }
  return background;
}

function accentOf(element: Element, background: Color, ink: Color): string {
  const boundary = element.closest('article, main, [role="main"], section') ?? element.getRootNode();
  const usable = (value: string): string | null => {
    const color = rgba(value);
    if (!color || color[3] === 0) return null;
    const visible = over(color, background);
    const ratio = (Math.max(luminance(visible), luminance(background)) + .05) / (Math.min(luminance(visible), luminance(background)) + .05);
    return Math.max(...visible.slice(0, 3)) - Math.min(...visible.slice(0, 3)) >= 24 && ratio >= 2 ? rgbText(visible) : null;
  };
  for (let current: Element | null = element; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0
        && !['none', 'hidden'].includes(style.getPropertyValue(`border-${side.toLowerCase()}-style`))) {
        const accent = usable(style.getPropertyValue(`border-${side.toLowerCase()}-color`));
        if (accent) return accent;
      }
    }
    if (current === boundary) break;
  }
  const searched = new Set<Element>();
  let context: Element | Document | ShadowRoot | null = element;
  while (context) {
    const candidates = context.querySelectorAll('a[href], h1, h2, h3, button, [role="button"], nav, [role="navigation"]');
    for (const candidate of Array.from(candidates).slice(0, 80)) {
      if (searched.has(candidate) || candidate.closest(`${CONTAINER_SELECTOR}, [data-ct-focus]`)) continue;
      searched.add(candidate);
      const style = getComputedStyle(candidate);
      if (candidate.closest('[hidden], [aria-hidden="true"]') || style.display === 'none' || style.visibility === 'hidden') continue;
      const accent = usable(style.color) ?? usable(style.backgroundColor);
      if (accent) return accent;
    }
    if (context === boundary) break;
    context = context instanceof Element ? context.parentElement ?? (context.getRootNode() as Document | ShadowRoot) : null;
  }
  return rgbText(ink);
}

/** Sample each opening; no popup palette or stale page-theme snapshot. */
export function applyFocusAppearance(dialog: HTMLElement, source: Element): void {
  const style = getComputedStyle(source);
  const background = backgroundOf(source);
  const ink = over(rgba(style.color) ?? [51, 51, 51, 1], background);
  const size = parseFloat(style.fontSize) || 16;
  const lineHeight = parseFloat(style.lineHeight);
  const values: Record<string, string> = {
    'font-family': style.fontFamily || getComputedStyle(document.documentElement).fontFamily || 'sans-serif',
    'font-size': `${Math.max(20, size * 1.25)}px`,
    'font-weight': style.fontWeight || 'normal', 'font-style': style.fontStyle || 'normal',
    'font-stretch': style.fontStretch || 'normal', 'font-variant': style.fontVariant || 'normal',
    'line-height': Number.isFinite(lineHeight) && lineHeight > 0 ? String(style.lineHeight.endsWith('px') ? lineHeight / size : lineHeight) : '1.6',
    'letter-spacing': style.letterSpacing || 'normal', 'word-spacing': style.wordSpacing || 'normal',
    'text-transform': style.textTransform || 'none', 'text-align': style.textAlign || 'start', 'direction': style.direction || 'ltr',
    bg: rgbText(background), ink: rgbText(ink), accent: accentOf(source, background, ink),
    veil: `rgba(${background.slice(0, 3).map(Math.round).join(', ')}, 0.6)`,
    'color-scheme': luminance(background) < .18 ? 'dark' : 'light',
  };
  for (const [property, value] of Object.entries(values)) dialog.style.setProperty(`--ct-focus-${property}`, value);
  dialog.lang = source.closest('[lang]')?.getAttribute('lang') ?? document.documentElement.lang;
}
