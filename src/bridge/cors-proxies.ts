/**
 * cors-proxies.ts — Configuración y cascada de proxies CORS para:
 *  1. Descargar artículos/páginas desde URLs externas en GitHub Pages.
 *  2. Rescatar peticiones GET sin credenciales a front-ends públicos de
 *     traducción (Mozhi/SimplyTranslate/Lingva/TransLite) cuando una instancia
 *     omite cabeceras CORS en navegador.
 *
 * REGLA DE SEGURIDAD: Jamás se envían cabeceras de autenticación ni claves API
 * a proxies públicos de terceros.
 */

export const CUSTOM_CORS_PROXY_KEY = '__tr1409_web_cors_proxy';

export interface ProxyHop {
  name: string;
  buildUrl: (targetUrl: string) => string;
  unwrap?: (response: Response) => Promise<{ body: string; status: number; finalUrl?: string }>;
}

/** Lee el proxy CORS opcional configurado por el usuario en el navegador. */
export function getCustomCorsProxy(): string {
  try {
    return (localStorage.getItem(CUSTOM_CORS_PROXY_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

/** Guarda o limpia el proxy CORS personalizado del usuario. */
export function setCustomCorsProxy(raw: string): void {
  try {
    const clean = raw.trim();
    if (clean) localStorage.setItem(CUSTOM_CORS_PROXY_KEY, clean);
    else localStorage.removeItem(CUSTOM_CORS_PROXY_KEY);
  } catch {
    // Silencioso en modo privado estricto
  }
}

/**
 * Construye una URL a partir de la plantilla de proxy personalizada:
 *  - Si incluye `{url}`, lo reemplaza por `encodeURIComponent(targetUrl)`.
 *  - Si termina en `=` o `?` o `/`, concatena la URL codificada.
 *  - En caso contrario añade `?url=...`.
 */
export function formatCustomProxyUrl(template: string, targetUrl: string): string {
  const clean = template.trim();
  const encoded = encodeURIComponent(targetUrl);
  if (clean.includes('{url}')) {
    return clean.replaceAll('{url}', encoded);
  }
  if (clean.includes('{raw_url}')) {
    return clean.replaceAll('{raw_url}', targetUrl);
  }
  if (/[=?/]$/.test(clean)) {
    return `${clean}${encoded}`;
  }
  const sep = clean.includes('?') ? '&' : '?';
  return `${clean}${sep}url=${encoded}`;
}

/** Proxies públicos gratuitos de respuesta cruda (aptos para JSON/texto/HTML). */
export function getRawCorsHops(): ProxyHop[] {
  const hops: ProxyHop[] = [];
  const custom = getCustomCorsProxy();
  if (custom) {
    hops.push({
      name: 'Proxy propio',
      buildUrl: (u) => formatCustomProxyUrl(custom, u),
    });
  }
  hops.push(
    {
      name: 'AllOrigins Raw',
      buildUrl: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    },
    {
      name: 'CodeTabs',
      buildUrl: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
    },
    {
      name: 'CorsProxy',
      buildUrl: (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
    },
  );
  return hops;
}

/** Proxies para extracción de páginas web completas (incluye sobre JSON de AllOrigins). */
export function getHtmlPageHops(): ProxyHop[] {
  const hops: ProxyHop[] = [];
  const custom = getCustomCorsProxy();
  if (custom) {
    hops.push({
      name: 'Proxy propio',
      buildUrl: (u) => formatCustomProxyUrl(custom, u),
    });
  }
  hops.push(
    {
      name: 'AllOrigins JSON',
      buildUrl: (u) => `https://api.allorigins.win/get?url=${encodeURIComponent(u)}`,
      unwrap: async (res) => {
        const data = (await res.json()) as {
          contents?: string | null;
          status?: { http_code?: number; url?: string };
        };
        const code = data?.status?.http_code ?? res.status;
        if (!data?.contents || (code >= 400 && code < 600)) {
          throw new Error(`HTTP ${code || 'vacío'}`);
        }
        return {
          body: data.contents,
          status: 200,
          finalUrl: data.status?.url,
        };
      },
    },
    {
      name: 'CodeTabs',
      buildUrl: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
    },
    {
      name: 'AllOrigins Raw',
      buildUrl: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    },
    {
      name: 'CorsProxy',
      buildUrl: (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
    },
  );
  return hops;
}
