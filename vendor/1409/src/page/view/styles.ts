import type { AppConfig } from '~/core/domain';

/**
 * Apariencia configurable aplicada como custom properties CSS en <html>:
 * 6 claves de usuario (color, hover, radio, peso, modo, marcador) → variables
 * --ext-trans-* que content.css consume. Lógica autocontenida y testeable.
 */

/** Parsea "rgb(r,g,b)"/"rgba(r,g,b,a)" a tupla; null si no hay 3 canales. */
export function parseRgb(c: string): [number, number, number] | null {
  const m = c.match(/\d+/g);
  if (!m || m.length < 3) return null;
  return [Number(m[0]), Number(m[1]), Number(m[2])];
}

/** Dos colores "cercanos" cuando los 3 canales difieren en menos de `threshold`. */
export function isNearColor(
  a: [number, number, number],
  b: [number, number, number],
  threshold = 60,
): boolean {
  return (
    Math.abs(a[0] - b[0]) < threshold &&
    Math.abs(a[1] - b[1]) < threshold &&
    Math.abs(a[2] - b[2]) < threshold
  );
}

/** El color computado del primer elemento que satisface el criterio; null si ninguno. */
function firstDistinctColor(
  selector: () => HTMLElement | null,
  bodyColor: [number, number, number],
  dominance: number,
): string | null {
  const el = selector();
  if (!el) return null;
  const css = getComputedStyle(el).color;
  const rgb = parseRgb(css);
  if (rgb && !isNearColor(rgb, bodyColor) && Math.abs(rgb[0] - rgb[1]) > dominance) return css;
  return null;
}

/**
 * Color de acento del sitio (modo 'contrast'): el primer enlace cuyo color
 * difiera del de body con dominancia de canal |r-g|>15; si no, el primer
 * h1/h2/h3 con la misma idea (|r-g|>10); si no, el transColor manual.
 */
export function detectAccent(config: AppConfig): string {
  const bodyColor = parseRgb(getComputedStyle(document.body).color) ?? [0, 0, 0];

  const links = document.querySelectorAll<HTMLElement>('a[href]');
  for (const el of links) {
    const hit = firstDistinctColor(() => el, bodyColor, 15);
    if (hit) return hit;
  }
  for (const tag of ['h1', 'h2', 'h3'] as const) {
    const hit = firstDistinctColor(() => document.querySelector<HTMLElement>(tag), bodyColor, 10);
    if (hit) return hit;
  }
  return config.transColor;
}

/**
 * Escribe las variables --ext-trans-* y el data-atributo del marcador de
 * original en <html>. El marcador es independiente del styleMode: es una
 * preferencia funcional, no de color — aplica en los tres modos por igual.
 */
export function applyStyleConfig(config: AppConfig): void {
  const root = document.documentElement;
  root.dataset.extOriginalMarker = config.originalMarker;

  if (config.styleMode === 'native') {
    root.style.setProperty('--ext-trans-color', 'inherit');
    root.style.setProperty('--ext-trans-marker-color', 'currentColor');
    root.style.setProperty(
      '--ext-trans-hover-bg',
      'color-mix(in srgb, currentColor 8%, transparent)',
    );
    root.style.removeProperty('--ext-trans-hover-radius');
    root.style.removeProperty('--ext-trans-font-weight');
    return;
  }

  if (config.styleMode === 'contrast') {
    const accent = detectAccent(config);
    root.style.setProperty('--ext-trans-color', accent);
    root.style.setProperty('--ext-trans-marker-color', accent);
    root.style.setProperty(
      '--ext-trans-hover-bg',
      `color-mix(in srgb, ${accent} 12%, transparent)`,
    );
    root.style.setProperty('--ext-trans-hover-radius', '4px');
    root.style.setProperty('--ext-trans-font-weight', '600');
    return;
  }

  // Modo manual: los valores del usuario verbatim.
  root.style.setProperty('--ext-trans-color', config.transColor);
  root.style.setProperty('--ext-trans-marker-color', config.transColor);
  root.style.setProperty('--ext-trans-hover-bg', config.transHoverBg);
  root.style.setProperty('--ext-trans-hover-radius', config.transHoverRadius);
  root.style.setProperty('--ext-trans-font-weight', config.transFontWeight);
}
