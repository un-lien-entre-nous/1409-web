import { describe, expect, it } from 'vitest';
import { renderMarkdownDocument, renderPlainTextDocument } from '../src/reader/markdown-renderer';
import { sanitizeHtmlFragment } from '../src/reader/html-sanitizer';
import { extractArticleFromHtml } from '../src/reader/article-extractor';

describe('markdown-renderer, html-sanitizer y article-extractor', () => {
  it('renderiza Markdown con tablas GFM, imágenes mapeadas y fórmulas KaTeX protegidas con data-ct-keep-original', () => {
    const md = `---
title: Apuntes de Física
---

# Introducción

El costo del libro fue de $25 pero la energía cumple $E = mc^2$ en el vacío.

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

\`\`\`bash
echo "$HOME/no-es-latex"
\`\`\`

![Diagrama](images/diag1.png)

| Magnitud | Unidad |
| --- | --- |
| Energía | Joule |
`;

    const rendered = renderMarkdownDocument(md, {
      resolveAsset: (ref) => (ref === 'images/diag1.png' ? 'blob:test-diag-1' : null),
    });

    expect(rendered.title).toBe('Introducción');
    expect(rendered.toc).toHaveLength(1);
    expect(rendered.html).toContain('blob:test-diag-1');
    expect(rendered.html).toContain('reader-table-scroll');
    // El precio $25 permanece como texto normal y la ecuación se renderiza con KaTeX protegida
    expect(rendered.html).toContain('$25');
    expect(rendered.html).toContain('data-ct-keep-original="1"');
    expect(rendered.html).toContain('katex');
    expect(rendered.html).toContain('$HOME/no-es-latex');
  });

  it('convierte texto plano en párrafos limpios', () => {
    const res = renderPlainTextDocument('First paragraph here.\n\nSecond paragraph with two lines\nand continuation.');
    expect(res.html).toContain('<p>First paragraph here.</p>');
    expect(res.html).toContain('Second paragraph with two lines<br>and continuation.');
  });

  it('sanitiza HTML peligroso y extrae el cuerpo limpio estilo Reader View', () => {
    const rawHtml = `
      <!doctype html>
      <html>
        <head><title>Test Site</title><meta property="og:title" content="Deep Reading Essay"></head>
        <body>
          <nav><a href="/home">Home</a><a href="/about">About</a></nav>
          <div class="cookie-banner">Accept all cookies</div>
          <article>
            <h1>Deep Reading Essay</h1>
            <p>Reading complete sentences in a foreign language builds intuitive grammar comprehension rapidly over time, especially when every unfamiliar phrase can be flipped on tap.</p>
            <p>Second substantial paragraph with an <a href="/next-chapter">internal link</a> and an image <img data-src="/img/chart.png" alt="Chart">.</p>
            <script>window.__pwned = true;</script>
            <a href="javascript:alert(1)">Bad link</a>
          </article>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `;

    const clean = sanitizeHtmlFragment(rawHtml, { baseUrl: 'https://example.org/posts/essay.html' });
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('javascript:');

    const article = extractArticleFromHtml(rawHtml, 'https://example.org/posts/essay.html');
    expect(article.title).toBe('Deep Reading Essay');
    expect(article.readerHtml).toContain('https://example.org/next-chapter');
    expect(article.readerHtml).toContain('https://example.org/img/chart.png');
    expect(article.readerHtml).not.toContain('Accept all cookies');
    expect(article.readerHtml).not.toContain('window.__pwned');
  });
});
