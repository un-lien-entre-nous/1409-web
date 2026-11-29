/**
 * url-loader.ts — Descargador inteligente de URLs para el lector web 100% en
 * navegador (GitHub Pages). Combina:
 *  1. Fetch directo (útil para raw GitHub `.md`/`.txt`, APIs abiertas, Wikipedia REST).
 *  2. Cascada automática de proxies CORS gratuitos (+ proxy propio opcional).
 *  3. Respaldo de extracción Markdown limpia (`r.jina.ai`) cuando un sitio es
 *     una SPA renderizada por cliente que devuelve un cascarón HTML vacío.
 */

import { getHtmlPageHops } from '../bridge/cors-proxies';
import { extractArticleFromHtml, type ExtractedWebArticle } from './article-extractor';
import { renderMarkdownDocument, renderPlainTextDocument } from './markdown-renderer';

export interface LoadedUrlDocument extends ExtractedWebArticle {
  finalUrl: string;
  via: string;
}

export function normalizeUserUrl(raw: string): string {
  let clean = raw.trim();
  if (!clean) throw new Error('Escribe una dirección URL válida.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(clean)) {
    clean = `https://${clean}`;
  }
  const parsed = new URL(clean);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se admiten direcciones http:// o https://.');
  }

  // Atajo útil: enlaces blob de GitHub a archivos .md o .txt → raw directo con CORS abierto
  const ghBlob = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+\.(?:md|markdown|txt))$/i.exec(
    parsed.href,
  );
  if (ghBlob) {
    return `https://raw.githubusercontent.com/${ghBlob[1]}/${ghBlob[2]}/${ghBlob[3]}`;
  }

  return parsed.href;
}

function looksLikeMarkdownUrl(url: string, contentType: string): boolean {
  if (/text\/markdown|text\/x-markdown/i.test(contentType)) return true;
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return /\.(md|markdown|mdx)$/.test(pathname);
  } catch {
    return false;
  }
}

function looksLikePlainTextUrl(url: string, contentType: string): boolean {
  if (/^text\/plain\b/i.test(contentType) && !looksLikeMarkdownUrl(url, contentType)) {
    try {
      const pathname = new URL(url).pathname.toLowerCase();
      if (pathname.endsWith('.txt')) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Wikipedia tiene API REST oficial con CORS `*`: carga instantánea y sin proxies. */
async function tryWikipediaRestHtml(targetUrl: string): Promise<string | null> {
  try {
    const u = new URL(targetUrl);
    if (!/^[a-z-]+\.(?:m\.)?wikipedia\.org$/i.test(u.hostname)) return null;
    const match = /^\/wiki\/([^#?]+)/.exec(u.pathname);
    if (!match) return null;
    const desktopHost = u.hostname.replace(/\.m\.wikipedia\.org$/i, '.wikipedia.org');
    const apiUrl = `https://${desktopHost}/api/rest_v1/page/html/${match[1]}`;
    const res = await fetch(apiUrl, { signal: AbortSignal.timeout(9000) });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function tryJinaReaderFallback(targetUrl: string): Promise<LoadedUrlDocument | null> {
  try {
    const jinaUrl = `https://r.jina.ai/${targetUrl}`;
    const res = await fetch(jinaUrl, {
      headers: { Accept: 'text/plain' },
      signal: AbortSignal.timeout(14000),
    });
    if (!res.ok) return null;
    const raw = await res.text();
    if (!raw || raw.trim().length < 40) return null;

    // Limpiar cabeceras de metadatos de Jina ("Title: ...\nURL Source: ...\nMarkdown Content:\n")
    let titleFromHeader = '';
    const titleMatch = /^Title:\s*(.+)$/m.exec(raw);
    if (titleMatch) titleFromHeader = titleMatch[1]!.trim();

    let mdBody = raw;
    const markerIdx = raw.indexOf('Markdown Content:');
    if (markerIdx >= 0) {
      mdBody = raw.slice(markerIdx + 'Markdown Content:'.length).trim();
    }

    const host = new URL(targetUrl).hostname.replace(/^www\./, '');
    const rendered = renderMarkdownDocument(mdBody, {
      fallbackTitle: titleFromHeader || host,
      baseUrl: targetUrl,
    });

    return {
      title: titleFromHeader || rendered.title,
      siteName: host,
      faviconUrl: new URL('/favicon.ico', targetUrl).href,
      readerHtml: rendered.html,
      sanitizedFullHtml: rendered.html,
      toc: rendered.toc,
      wordCount: rendered.wordCount,
      finalUrl: targetUrl,
      via: 'Jina Reader',
    };
  } catch {
    return null;
  }
}

export async function fetchUrlForReader(
  rawUrl: string,
  onProgress?: (statusText: string) => void,
): Promise<LoadedUrlDocument> {
  const targetUrl = normalizeUserUrl(rawUrl);
  const host = new URL(targetUrl).hostname.replace(/^www\./, '');

  // 0. Vía rápida oficial para Wikipedia (CORS nativo)
  const wikiHtml = await tryWikipediaRestHtml(targetUrl);
  if (wikiHtml) {
    onProgress?.(`Extrayendo artículo de ${host}…`);
    const article = extractArticleFromHtml(wikiHtml, targetUrl);
    const cleanTitle = decodeURIComponent(
      new URL(targetUrl).pathname.replace(/^\/wiki\//, '').replace(/_/g, ' '),
    );
    return {
      ...article,
      title: cleanTitle || article.title,
      finalUrl: targetUrl,
      via: 'Wikipedia REST (directo)',
    };
  }

  // 1. Intento directo rápido (funciona en raw.githubusercontent.com, blogs estáticos con CORS *)
  try {
    onProgress?.(`Conectando con ${host}…`);
    const directRes = await fetch(targetUrl, { signal: AbortSignal.timeout(6500) });
    if (directRes.ok) {
      const ct = directRes.headers.get('content-type') ?? '';
      const text = await directRes.text();
      if (text.trim().length > 0) {
        if (looksLikeMarkdownUrl(targetUrl, ct)) {
          const rendered = renderMarkdownDocument(text, {
            fallbackTitle: host,
            baseUrl: targetUrl,
          });
          return {
            title: rendered.title,
            siteName: host,
            faviconUrl: new URL('/favicon.ico', targetUrl).href,
            readerHtml: rendered.html,
            sanitizedFullHtml: rendered.html,
            toc: rendered.toc,
            wordCount: rendered.wordCount,
            finalUrl: directRes.url || targetUrl,
            via: 'Directo',
          };
        }
        if (looksLikePlainTextUrl(targetUrl, ct)) {
          const rendered = renderPlainTextDocument(text, host);
          return {
            title: rendered.title,
            siteName: host,
            faviconUrl: new URL('/favicon.ico', targetUrl).href,
            readerHtml: rendered.html,
            sanitizedFullHtml: rendered.html,
            toc: rendered.toc,
            wordCount: rendered.wordCount,
            finalUrl: directRes.url || targetUrl,
            via: 'Directo (.txt)',
          };
        }
        const extracted = extractArticleFromHtml(text, directRes.url || targetUrl);
        if (extracted.wordCount >= 20) {
          return {
            ...extracted,
            finalUrl: directRes.url || targetUrl,
            via: 'Directo',
          };
        }
      }
    }
  } catch {
    // Bloqueo CORS esperado en la mayoría de dominios: pasamos a la cascada de proxies
  }

  // 2. Cascada automática de proxies CORS
  const hops = getHtmlPageHops();
  const errors: string[] = [];

  for (const hop of hops) {
    try {
      onProgress?.(`Abriendo ${host} vía ${hop.name}…`);
      const res = await fetch(hop.buildUrl(targetUrl), {
        signal: AbortSignal.timeout(11000),
      });
      if (!res.ok) {
        errors.push(`${hop.name}: HTTP ${res.status}`);
        continue;
      }

      const unwrapped = hop.unwrap
        ? await hop.unwrap(res)
        : { body: await res.text(), status: res.status, finalUrl: targetUrl };

      const rawBody = unwrapped.body ?? '';
      if (!rawBody.trim()) {
        errors.push(`${hop.name}: respuesta vacía`);
        continue;
      }

      const resolvedUrl = unwrapped.finalUrl || targetUrl;
      if (looksLikeMarkdownUrl(resolvedUrl, '')) {
        const rendered = renderMarkdownDocument(rawBody, {
          fallbackTitle: host,
          baseUrl: resolvedUrl,
        });
        return {
          title: rendered.title,
          siteName: host,
          faviconUrl: new URL('/favicon.ico', resolvedUrl).href,
          readerHtml: rendered.html,
          sanitizedFullHtml: rendered.html,
          toc: rendered.toc,
          wordCount: rendered.wordCount,
          finalUrl: resolvedUrl,
          via: hop.name,
        };
      }

      const article = extractArticleFromHtml(rawBody, resolvedUrl);
      if (article.wordCount >= 18) {
        return {
          ...article,
          finalUrl: resolvedUrl,
          via: hop.name,
        };
      }
      errors.push(`${hop.name}: contenido dinámico insuficiente (${article.wordCount} palabras)`);
    } catch (err) {
      errors.push(`${hop.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Respaldo para SPAs dinámicas o sitios que requieren renderizado lector
  onProgress?.(`Extrayendo vista de lectura de ${host}…`);
  const jinaDoc = await tryJinaReaderFallback(targetUrl);
  if (jinaDoc) return jinaDoc;

  throw new Error(
    `No fue posible descargar esa URL desde el navegador (${errors.slice(0, 2).join(' · ') || 'bloqueo remoto'}). Puedes pegar el texto o configurar un proxy propio en Opciones.`,
  );
}
