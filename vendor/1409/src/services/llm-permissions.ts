import { browser } from 'wxt/browser';

/**
 * Permiso de host BAJO DEMANDA para la Base URL de LLM: los backends
 * compatibles-OpenAI son infinitos (Ollama local, proxies, endpoints
 * corporativos) — imposible whitelistearearlos. Chromium exige user
 * activation para permissions.request: se invoca desde el evento input
 * del campo (gesto vigente), NUNCA dentro de un debounce.
 * Firefox antiguo sin el API → guard silencioso (su fetch pasa por CORS
 * del servidor; muchos providers lo permiten).
 */

/**
 * Universo declarado en wxt.config.ts (optional_host_permissions):
 * todo https + loopback http (localhost / 127.0.0.1).
 */

export function originPatternFromBaseUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.origin}/*`;
  } catch {
    return null;
  }
}

export async function ensureLlmOriginPermission(rawBaseUrl: string): Promise<boolean> {
  const pattern = originPatternFromBaseUrl(rawBaseUrl);
  if (!pattern) return false;
  const perms = browser.permissions;
  if (!perms?.request || !perms?.contains) return true; // entorno sin API: no bloquea

  // Cobertura de optional_host_permissions: cualquier https + loopback http.
  let covered = false;
  try {
    const url = new URL(rawBaseUrl.trim());
    covered = url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    covered = false;
  }
  if (!covered) return false;

  const granted = await perms.contains({ origins: [pattern] });
  if (granted) return true;
  try {
    return await perms.request({ origins: [pattern] });
  } catch {
    return false;
  }
}
