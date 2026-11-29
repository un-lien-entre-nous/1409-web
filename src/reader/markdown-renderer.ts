/**
 * markdown-renderer.ts — Renderizador de Markdown (.md) y Texto Plano (.txt)
 * con soporte completo de tablas GFM, bloques de código, imágenes de OCR (.zip
 * o remotas), índice de capítulos (TOC) y fórmulas matemáticas LaTeX/KaTeX
 * protegidas con `data-ct-keep-original` para que 1409 traduzca la prosa sin
 * romper ecuaciones.
 */

import katex from 'katex';
import { Marked } from 'marked';
import { sanitizeHtmlFragment } from './html-sanitizer';

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export interface RenderedContent {
  title: string;
  html: string;
  toc: TocItem[];
  wordCount: number;
}

export interface RenderOptions {
  fallbackTitle?: string;
  baseUrl?: string;
  resolveAsset?: (rawRef: string) => string | null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugifyHeading(text: string, seen: Map<string, number>): string {
  const base =
    text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'seccion';
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? `h-${base}` : `h-${base}-${count + 1}`;
}

interface MathProtection {
  protectedMarkdown: string;
  restoreMath: (html: string) => string;
}

/**
 * Extrae y protege expresiones LaTeX antes de pasar por Marked sin tocar
 * bloques de código ```...``` ni código inline `...`.
 */
function protectMathExpressions(markdown: string): MathProtection {
  const codeSlots: string[] = [];
  const mathSlots: Array<{ latex: string; display: boolean }> = [];

  // 1. Proteger bloques de código cercados y spans de código inline
  let working = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, (match) => {
    const idx = codeSlots.push(match) - 1;
    return `\uE000CODE${idx}\uE001`;
  });

  const pushMath = (latex: string, display: boolean): string => {
    const idx = mathSlots.push({ latex: latex.trim(), display }) - 1;
    return `@@TR1409MATH_${idx}_END@@`;
  };

  // 2. Display math: $$...$$ y \[...\]
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => pushMath(expr, true));
  working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => pushMath(expr, true));

  // 3. Inline math: \(...\) y $...$ (evitando precios como $10 o $20)
  working = working.replace(/\\\(([^\n]+?)\\\)/g, (_m, expr: string) => pushMath(expr, false));
  working = working.replace(
    /(^|[^\\$])\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$(?!\d)/g,
    (full, prefix: string, expr: string) => {
      // Si parece solo un número de divisa sin operadores/letras matemáticas, dejar intacto
      if (/^\d+([.,]\d+)?$/.test(expr.trim())) return full;
      return `${prefix}${pushMath(expr, false)}`;
    },
  );

  // 4. Restaurar los bloques de código para que Marked los formatee normal
  working = working.replace(/\uE000CODE(\d+)\uE001/g, (_m, idxStr: string) => {
    return codeSlots[Number(idxStr)] ?? '';
  });

  const restoreMath = (html: string): string => {
    return html.replace(/@@TR1409MATH_(\d+)_END@@/g, (_m, idxStr: string) => {
      const slot = mathSlots[Number(idxStr)];
      if (!slot) return '';
      try {
        const rendered = katex.renderToString(slot.latex, {
          displayMode: slot.display,
          throwOnError: false,
          strict: 'ignore',
        });
        return slot.display
          ? `<div class="reader-math-block" data-ct-keep-original="1">${rendered}</div>`
          : `<span class="reader-math-inline" data-ct-keep-original="1">${rendered}</span>`;
      } catch {
        return `<code data-ct-keep-original="1">${escapeHtml(slot.latex)}</code>`;
      }
    });
  };

  return { protectedMarkdown: working, restoreMath };
}

/** Quita frontmatter YAML inicial si existe y rescata el título si está definido. */
function stripFrontmatter(md: string): { body: string; fmTitle?: string } {
  const match = /^---\r?\n([\s\S]{1,2000}?)\r?\n---\r?\n/.exec(md);
  if (!match) return { body: md };
  const yaml = match[1]!;
  const titleMatch = /^title\s*:\s*["']?(.+?)["']?\s*$/im.exec(yaml);
  return {
    body: md.slice(match[0].length),
    fmTitle: titleMatch?.[1]?.trim(),
  };
}

export function renderMarkdownDocument(rawMarkdown: string, opts: RenderOptions = {}): RenderedContent {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n');
  const { body, fmTitle } = stripFrontmatter(normalized);
  const { protectedMarkdown, restoreMath } = protectMathExpressions(body);

  const markedInstance = new Marked({
    gfm: true,
    breaks: false,
  });

  const rawHtml = markedInstance.parse(protectedMarkdown) as string;
  const sanitized = sanitizeHtmlFragment(rawHtml, {
    baseUrl: opts.baseUrl,
    resolveAsset: opts.resolveAsset,
  });
  const htmlWithMath = restoreMath(sanitized);

  return finalizeRenderedHtml(htmlWithMath, fmTitle || opts.fallbackTitle || 'Documento Markdown');
}

export function renderPlainTextDocument(rawText: string, fallbackTitle = 'Texto pegado'): RenderedContent {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return {
      title: fallbackTitle,
      html: '<p class="reader-empty-note">Documento sin texto.</p>',
      toc: [],
      wordCount: 0,
    };
  }

  // Si hay dobles saltos de línea, respetamos cada bloque como párrafo; si todo
  // viene con saltos simples largos, cada línea no vacía forma un párrafo limpio.
  const hasDoubleBreaks = /\n\s*\n/.test(normalized);
  const blocks = hasDoubleBreaks
    ? normalized.split(/\n\s*\n+/)
    : normalized.split(/\n+/);

  const firstLine = blocks[0]?.split('\n')[0]?.trim() ?? '';
  const inferredTitle =
    firstLine.length > 0 && firstLine.length <= 90 ? firstLine : fallbackTitle;

  const htmlBlocks = blocks
    .map((b) => b.trim())
    .filter(Boolean)
    .map((block) => {
      const escaped = escapeHtml(block).replace(/\n/g, '<br>');
      return `<p>${escaped}</p>`;
    })
    .join('\n');

  return finalizeRenderedHtml(htmlBlocks, fallbackTitle || inferredTitle);
}

export function finalizeRenderedHtml(html: string, fallbackTitle: string): RenderedContent {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="root">${html}</div>`, 'text/html');
  const root = doc.getElementById('root')!;

  const toc: TocItem[] = [];
  const seenSlugs = new Map<string, number>();
  let detectedTitle = '';

  for (const heading of root.querySelectorAll<HTMLElement>('h1, h2, h3, h4')) {
    const text = (heading.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const level = Number(heading.tagName.slice(1));
    if (!detectedTitle && level === 1) {
      detectedTitle = text;
    }
    const id = heading.id || slugifyHeading(text, seenSlugs);
    heading.id = id;
    toc.push({ id, text, level });
  }

  // Envuelve tablas anchas para scroll horizontal cómodo en móvil
  for (const table of Array.from(root.querySelectorAll('table'))) {
    if (table.parentElement?.classList.contains('reader-table-scroll')) continue;
    const wrap = doc.createElement('div');
    wrap.className = 'reader-table-scroll';
    table.replaceWith(wrap);
    wrap.appendChild(table);
  }

  const plainText = (root.textContent ?? '').trim();
  const wordCount = plainText ? plainText.split(/\s+/).length : 0;

  return {
    title: detectedTitle || fallbackTitle,
    html: root.innerHTML,
    toc,
    wordCount,
  };
}
