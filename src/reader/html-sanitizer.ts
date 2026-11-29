/**
 * html-sanitizer.ts — Sanitizador HTML seguro en cliente (DOMParser) que elimina
 * scripts, manejadores inline y estilos fijos invasivos, resolviendo imágenes,
 * srcset y enlaces relativos para el lector web.
 */

export interface SanitizeOptions {
  baseUrl?: string;
  resolveAsset?: (rawRef: string) => string | null;
  preserveLayoutClasses?: boolean;
}

const FORBIDDEN_TAGS = new Set([
  'SCRIPT',
  'NOSCRIPT',
  'IFRAME',
  'FRAME',
  'FRAMESET',
  'OBJECT',
  'EMBED',
  'APPLET',
  'BASE',
  'META',
  'LINK',
  'STYLE',
  'FORM',
  'INPUT',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'DIALOG',
  'CANVAS',
]);

const DANGEROUS_SCHEME_RE = /^\s*(javascript|vbscript|data\s*:\s*text\/html)/i;

function resolveUrlSafe(
  rawVal: string,
  opts: SanitizeOptions,
  isImage: boolean,
): string | null {
  const trimmed = rawVal.trim();
  if (!trimmed || DANGEROUS_SCHEME_RE.test(trimmed)) return null;

  if (opts.resolveAsset) {
    const mapped = opts.resolveAsset(trimmed);
    if (mapped) return mapped;
  }

  if (/^(https?:|blob:|mailto:|#)/i.test(trimmed)) return trimmed;
  if (isImage && /^data:image\//i.test(trimmed)) return trimmed;

  if (opts.baseUrl) {
    try {
      return new URL(trimmed, opts.baseUrl).href;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function rewriteSrcset(rawSrcset: string, opts: SanitizeOptions): string {
  return rawSrcset
    .split(',')
    .map((part) => {
      const tokens = part.trim().split(/\s+/);
      if (!tokens[0]) return '';
      const resolved = resolveUrlSafe(tokens[0], opts, true);
      if (!resolved) return '';
      tokens[0] = resolved;
      return tokens.join(' ');
    })
    .filter(Boolean)
    .join(', ');
}

export function sanitizeHtmlFragment(rawHtml: string, opts: SanitizeOptions = {}): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const body = doc.body;
  if (!body) return '';

  // 1. Eliminar etiquetas peligrosas o de UI ajena
  for (const el of Array.from(body.querySelectorAll('*'))) {
    if (FORBIDDEN_TAGS.has(el.tagName)) {
      el.remove();
    }
  }

  // 2. Limpiar atributos peligrosos y resolver URLs relativas
  for (const el of Array.from(body.querySelectorAll('*'))) {
    // Promover lazy-load común (data-src / data-lazy-src) en imágenes de artículos
    if (el.tagName === 'IMG') {
      const currentSrc = el.getAttribute('src') ?? '';
      const lazySrc =
        el.getAttribute('data-src') ||
        el.getAttribute('data-lazy-src') ||
        el.getAttribute('data-original') ||
        '';
      if ((!currentSrc || currentSrc.startsWith('data:image/svg') || currentSrc.includes('1x1')) && lazySrc) {
        el.setAttribute('src', lazySrc);
      }
      if (!el.getAttribute('srcset') && el.getAttribute('data-srcset')) {
        el.setAttribute('srcset', el.getAttribute('data-srcset')!);
      }
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value;

      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
        continue;
      }

      if (name === 'style') {
        // Evitar position:fixed/sticky o alturas forzadas que rompan la lectura móvil
        if (!opts.preserveLayoutClasses) {
          el.removeAttribute('style');
        } else {
          const cleaned = val
            .replace(/position\s*:\s*(fixed|sticky|absolute)[^;]*;?/gi, '')
            .replace(/(width|min-width)\s*:\s*\d{4,}px[^;]*;?/gi, '');
          if (cleaned.trim()) el.setAttribute('style', cleaned);
          else el.removeAttribute('style');
        }
        continue;
      }

      if (name === 'src' || name === 'poster') {
        const resolved = resolveUrlSafe(val, opts, true);
        if (resolved) el.setAttribute(attr.name, resolved);
        else el.removeAttribute(attr.name);
        continue;
      }

      if (name === 'href') {
        const resolved = resolveUrlSafe(val, opts, false);
        if (resolved) el.setAttribute('href', resolved);
        else el.removeAttribute('href');
        continue;
      }

      if (name === 'srcset') {
        const nextSrcset = rewriteSrcset(val, opts);
        if (nextSrcset) el.setAttribute('srcset', nextSrcset);
        else el.removeAttribute('srcset');
      }
    }

    if (el.tagName === 'IMG') {
      el.setAttribute('loading', 'lazy');
      el.setAttribute('decoding', 'async');
      el.setAttribute('referrerpolicy', 'no-referrer');
    }
  }

  return body.innerHTML;
}
