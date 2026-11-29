import { browser } from 'wxt/browser';

import { historyWebUrl } from './history-source';

import { reloadNoticeText } from '~/core/brand';
import { PAGE_BADGE_CLASS } from '~/core/config';
import type { ExtensionMessage, TranslationResult } from '~/core/domain';

let reloadNoticeShown = false;

/**
 * La extensión se recargó/actualizó y este content script quedó huérfano: un
 * console.warn es invisible para el usuario, así lo mostramos UNA vez in-page;
 * el badge se queda hasta que recargue la pestaña.
 */
function showReloadNotice(): void {
  if (reloadNoticeShown || !document.body) return;
  reloadNoticeShown = true;
  const badge = document.createElement('div');
  badge.className = `${PAGE_BADGE_CLASS} ${PAGE_BADGE_CLASS}--visible`;
  badge.setAttribute('role', 'alert');
  badge.textContent = reloadNoticeText();
  document.body.appendChild(badge);
}

/**
 * Envío seguro al service worker: si el runtime está muerto captura la
 * excepción, avisa in-page una vez y resuelve null — el llamador trata null
 * como "traducción perdida, no hacer nada". Los errores de LÓGICA del SW no
 * pasan por aquí: llegan como `{ error }` y los trata engine/failure-notice.
 */
export async function safeSend(
  msg: ExtensionMessage,
): Promise<TranslationResult | { translations: string[] } | { error: string } | null> {
  try {
    const recordsHistory = msg.action === 'translate' || msg.action === 'translate-phrase' ||
      (msg.action === 'translate-batch' && Array.isArray(msg.payload?.historyIndices) && msg.payload.historyIndices.length > 0);
    const favicon = recordsHistory
      ? historyWebUrl(document.querySelector<HTMLLinkElement>('link[rel~="icon" i]')?.href) : undefined;
    const request = favicon ? { ...msg, payload: { ...msg.payload, historyFavicon: favicon } } : msg;
    const response = await browser.runtime.sendMessage(request);
    if (response && typeof response.historyError === 'string' && document.body) {
      const notice = document.createElement('div');
      notice.className = `${PAGE_BADGE_CLASS} ${PAGE_BADGE_CLASS}--visible`;
      notice.setAttribute('role', 'alert');
      notice.textContent = response.historyError;
      document.body.appendChild(notice);
      setTimeout(() => notice.remove(), 10000);
    }
    return response as
      | TranslationResult
      | { translations: string[] }
      | { error: string };
  } catch {
    showReloadNotice();
    console.warn('[1409] Extension updated or disconnected. Reload the page.');
    return null;
  }
}
