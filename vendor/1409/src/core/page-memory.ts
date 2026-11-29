/**
 * Contratos y helpers puros de memoria de traducciones por página — sin DOM ni
 * browser APIs. Permite restaurar palabras y oraciones traducidas al reabrir
 * una URL cuando el usuario activa la opción correspondiente.
 */

export const PAGE_MEMORY_KEY = 'pageTranslationsV1';
export const PAGE_MEMORY_CONTEXT_CHARS = 32;

export interface SavedTranslationItem {
  id: string;
  kind: 'word' | 'phrase';
  original: string;
  translated: string;
  prefix: string;
  suffix: string;
  blockTag: string;
  occurrence: number;
  sourceLang: string;
  targetLang: string;
  updatedAt: number;
}

export interface SavedPageRecord {
  url: string;
  host: string;
  title: string;
  faviconUrl?: string;
  items: SavedTranslationItem[];
  createdAt: number;
  updatedAt: number;
}

export interface PageMemorySaveInput {
  url: string;
  title?: string;
  faviconUrl?: string;
  item: SavedTranslationItem;
}

/**
 * Normaliza una URL web para identificar la página de forma estable:
 * acepta solo http/https, quita credenciales incrustadas y elimina el hash
 * (las anclas dentro de la misma vista comparten página).
 */
export function canonicalPageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.username = '';
    url.password = '';
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** Colapsa whitespace de anclaje contextual para comparar independiente del formato HTML. */
export function normalizeAnchorContext(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
