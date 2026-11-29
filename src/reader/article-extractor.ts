/**
 * article-extractor.ts — Extractor estilo Reader View / Readability puro en el
 * navegador. Obtiene título, autor, dominio, vista limpia de lectura y vista
 * HTML sanitizada completa para cualquier página web.
 */

import { sanitizeHtmlFragment } from './html-sanitizer';
import { finalizeRenderedHtml, type TocItem } from './markdown-renderer';

export interface ExtractedWebArticle {
  title: string;
  byline?: string;
  siteName?: string;
  faviconUrl?: string;
  readerHtml: string;
  sanitizedFullHtml: string;
  toc: TocItem[];
  wordCount: number;
}

const NOISE_SELECTORS = [
  'header:not(article header)',
  'footer:not(article footer)',
  'nav',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="complementary"]',
  '[role="search"]',
  '[aria-hidden="true"]',
  '[hidden]',
  '.cookie',
  '#cookie',
  '[class*="cookie-banner" i]',
  '[id*="cookie-banner" i]',
  '[class*="newsletter" i]',
  '[class*="popup" i]',
  '[class*="modal" i]',
  '[class*="sidebar" i]',
  '[id*="sidebar" i]',
  '[class*="share-" i]',
  '[class*="social-share" i]',
  '[class*="related-posts" i]',
  '[class*="comments" i]',
  '#comments',
  '.mw-editsection',
  '.navbox',
  '.catlinks',
  '#mw-navigation',
  '#siteSub',
].join(', ');

const ARTICLE_ROOT_CANDIDATES = [
  'article',
  '[itemprop="articleBody"]',
  '#mw-content-text .mw-parser-output',
  '#mw-content-text',
  'main article',
  'main',
  '[role="main"]',
  '.post-content',
  '.article-content',
  '.article-body',
  '.entry-content',
  '.story-body',
  '.markdown-body',
  '#content',
];

function getMetaContent(doc: Document, selectors: string[]): string | undefined {
  for (const sel of selectors) {
    const val = doc.querySelector<HTMLMetaElement>(sel)?.getAttribute('content')?.trim();
    if (val) return val;
  }
  return undefined;
}

function computeLinkDensity(el: Element): number {
  const totalLen = (el.textContent ?? '').trim().length;
  if (totalLen === 0) return 1;
  let linkLen = 0;
  for (const a of el.querySelectorAll('a')) {
    linkLen += (a.textContent ?? '').trim().length;
  }
  return linkLen / totalLen;
}

function scoreElement(el: Element): number {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 120) return -50;

  let score = 0;
  const tag = el.tagName.toUpperCase();
  if (tag === 'ARTICLE') score += 60;
  else if (tag === 'MAIN') score += 45;
  else if (tag === 'SECTION') score += 15;

  const classId = `${el.className || ''} ${el.id || ''}`;
  if (/article|body|content|entry|main|page|post|story|text|blog|markdown/i.test(classId)) {
    score += 35;
  }
  if (/comment|combx|footer|header|menu|meta|nav|rss|shoutbox|sidebar|sponsor|widget|ad-/i.test(classId)) {
    score -= 50;
  }

  const paragraphs = el.querySelectorAll('p');
  score += Math.min(paragraphs.length * 8, 120);
  score += Math.min(Math.floor(text.length / 100) * 3, 180);

  const commas = (text.match(/[,،、]/g) ?? []).length;
  score += Math.min(commas * 2, 40);

  const density = computeLinkDensity(el);
  score *= 1 - Math.min(0.85, density);

  return score;
}

function pickBestArticleNode(doc: Document): Element {
  let best: Element | null = null;
  let bestScore = -Infinity;

  for (const sel of ARTICLE_ROOT_CANDIDATES) {
    for (const cand of doc.querySelectorAll(sel)) {
      const s = scoreElement(cand) + 25;
      if (s > bestScore) {
        bestScore = s;
        best = cand;
      }
    }
  }

  // Búsqueda por padres de párrafos si los selectores semánticos eran pobres
  for (const p of doc.querySelectorAll('p, pre')) {
    const txt = (p.textContent ?? '').trim();
    if (txt.length < 60) continue;
    const parent = p.parentElement;
    if (parent && parent !== doc.body) {
      const s = scoreElement(parent);
      if (s > bestScore) {
        bestScore = s;
        best = parent;
      }
    }
    const grand = parent?.parentElement;
    if (grand && grand !== doc.body) {
      const s = scoreElement(grand);
      if (s > bestScore) {
        bestScore = s;
        best = grand;
      }
    }
  }

  return best ?? doc.body;
}

export function extractArticleFromHtml(rawHtml: string, pageUrl: string): ExtractedWebArticle {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  let hostName = '';
  try {
    hostName = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    hostName = '';
  }

  const rawTitle =
    getMetaContent(doc, [
      'meta[property="og:title"]',
      'meta[name="twitter:title"]',
      'meta[name="title"]',
    ]) ||
    doc.querySelector('article h1, main h1, h1')?.textContent?.replace(/\s+/g, ' ').trim() ||
    doc.title?.trim() ||
    hostName ||
    'Página web';

  const byline = getMetaContent(doc, [
    'meta[name="author"]',
    'meta[property="article:author"]',
    'meta[name="byl"]',
  ]);

  const siteName =
    getMetaContent(doc, ['meta[property="og:site_name"]']) || hostName || undefined;

  const iconHref =
    doc.querySelector<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"], link[rel*="icon"]')?.getAttribute('href') ??
    '/favicon.ico';
  let faviconUrl: string | undefined;
  try {
    faviconUrl = new URL(iconHref, pageUrl).href;
  } catch {
    faviconUrl = undefined;
  }

  // Vista HTML sanitizada completa (antes de podar layout general)
  const sanitizedFullHtml = sanitizeHtmlFragment(doc.body?.innerHTML ?? rawHtml, {
    baseUrl: pageUrl,
    preserveLayoutClasses: true,
  });

  // Clonar documento para podar ruido y extraer el cuerpo limpio de lectura
  const cleanDoc = parser.parseFromString(rawHtml, 'text/html');
  for (const junk of Array.from(cleanDoc.querySelectorAll('script, style, noscript, iframe, svg.icon'))) {
    junk.remove();
  }
  for (const noise of Array.from(cleanDoc.querySelectorAll(NOISE_SELECTORS))) {
    // No eliminar si el elemento ES el propio article principal
    if (noise.tagName === 'ARTICLE' || noise.tagName === 'MAIN') continue;
    noise.remove();
  }

  const chosen = pickBestArticleNode(cleanDoc);
  let extractedFragment = sanitizeHtmlFragment(chosen.innerHTML, {
    baseUrl: pageUrl,
    preserveLayoutClasses: false,
  });

  // Si la extracción limpia quedó demasiado corta pero la página completa tenía texto, usar la sanitizada
  const probeText = extractedFragment.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (probeText.length < 80 && sanitizedFullHtml.replace(/<[^>]+>/g, '').trim().length > 160) {
    extractedFragment = sanitizedFullHtml;
  }

  // Evitar duplicar el H1 si el lector ya muestra el encabezado principal arriba
  const finalized = finalizeRenderedHtml(extractedFragment, rawTitle);

  return {
    title: finalized.title || rawTitle,
    byline,
    siteName,
    faviconUrl,
    readerHtml: finalized.html,
    sanitizedFullHtml,
    toc: finalized.toc,
    wordCount: finalized.wordCount,
  };
}
