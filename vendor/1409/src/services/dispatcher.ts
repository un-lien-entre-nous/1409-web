import { ACTIONS } from '~/core/domain';
import type { AppConfig, ExtensionMessage } from '~/core/domain';
import { canonicalPageUrl, type SavedTranslationItem } from '~/core/page-memory';

import { historySourceFromSender, historyWebUrl, type HistorySender } from './history-source';
import { deleteHistory, listHistory, withHistory } from './history-store';
import {
  clearPageMemory,
  deleteHostMemory,
  deletePageMemory,
  getPageMemory,
  listPageMemory,
  removePageTranslationItem,
  savePageTranslation,
} from './page-memory-store';

import { loadConfig, saveConfig } from './settings-store';
import {
  onTestConnection,
  onTranslate,
  onTranslateBatch,
  onTranslatePhrase,
} from './translation/service';

/**
 * Dispatcher de acciones del service worker. Contrato:
 *  - Cada acción de traducción carga la config FRESCA (un popup recién
 *    guardado siempre gana sobre cualquier estado anterior);
 *  - acción desconocida → `{ error: 'Unknown action: X' }` (nunca lanza);
 *  - error de handler → `{ error: message }` tras loguear — el canal SIEMPRE
 *    responde algo: el content script nunca cuelga esperando.
 */
export async function handleAction(message: ExtensionMessage, sender: HistorySender = {}): Promise<unknown> {
  try {
    const payload = message.payload ?? {};
    const source = historySourceFromSender(sender, payload.historyFavicon);
    switch (message.action) {
      case ACTIONS.TRANSLATE: {
        const { word, context, sourceLang, targetLang } = payload as Record<string, string>;
        const result = await onTranslate(
          word ?? '',
          context ?? '',
          sourceLang ?? '',
          targetLang ?? '',
          await loadConfig(),
        );
        return withHistory(result, { source, kind: 'word', original: word ?? '', translated: result.translated, sourceLang: sourceLang ?? '', targetLang: targetLang ?? '' });
      }
      case ACTIONS.TRANSLATE_PHRASE: {
        const { text, context, sourceLang, targetLang } = payload as Record<string, string>;
        const result = await onTranslatePhrase(
          text ?? '',
          sourceLang ?? '',
          targetLang ?? '',
          await loadConfig(),
          typeof context === 'string' ? context : '',
        );
        return withHistory(result, { source, kind: 'phrase', original: text ?? '', translated: result.translated, sourceLang: sourceLang ?? '', targetLang: targetLang ?? '' });
      }
      case ACTIONS.TRANSLATE_BATCH: {
        const { texts, sourceLang, targetLang } = payload as {
          texts: string[];
          sourceLang: string;
          targetLang: string;
        };
        const result = await onTranslateBatch(
          texts ?? [],
          sourceLang ?? '',
          targetLang ?? '',
          await loadConfig(),
          Array.isArray(payload.contexts) ? payload.contexts.map(c => typeof c === 'string' ? c : '') : [],
        );
        const indices = payload.historyIndices;
        if (Array.isArray(indices) && indices.length > 0 &&
            indices.every(i => Number.isInteger(i) && i >= 0 && i < texts.length && result.translations[i]?.trim())) {
          const selected = [...new Set(indices as number[])].sort((a, b) => a - b);
          return withHistory(result, { source, kind: 'phrase', original: typeof payload.historyOriginal === 'string' ? payload.historyOriginal : selected.map(i => texts[i]).join(' '),
            translated: selected.map(i => result.translations[i]).join(' '), sourceLang, targetLang });
        }
        return result;
      }
      case ACTIONS.TEST_CONNECTION:
        // El MOTIVO importa: la línea de conexión del popup muestra este
        // label (p. ej. 'OpenAI Error 401: Invalid Token') en vez de un
        // 'Error' genérico que no deja diagnosticar nada.
        try {
          return await onTestConnection(await loadConfig());
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { ok: false, label: msg.slice(0, 80), error: msg };
        }
      case 'history-list':
        return await listHistory();
      case 'history-delete':
        if (typeof payload.id !== 'string' || !payload.id) return { error: 'Invalid history id' };
        await deleteHistory(payload.id);
        return { ok: true };
      case 'history-clear':
        await deleteHistory();
        return { ok: true };
      case 'page-memory-get': {
        const url = canonicalPageUrl(payload.url ?? sender.url);
        if (!url) return null;
        return await getPageMemory(url);
      }
      case 'page-memory-save': {
        const config = await loadConfig();
        if (!config.persistPageTranslations) return { ok: false, skipped: true };
        const url = canonicalPageUrl(payload.url ?? sender.url);
        const item = payload.item as SavedTranslationItem | undefined;
        if (!url || !item || typeof item.original !== 'string' || typeof item.translated !== 'string') {
          return { ok: false };
        }
        try {
          const favicon =
            historyWebUrl(payload.faviconUrl) ?? historySourceFromSender(sender)?.faviconUrl;
          const saved = await savePageTranslation({
            url,
            title: typeof payload.title === 'string' ? payload.title : undefined,
            faviconUrl: favicon,
            item,
          });
          return { ok: Boolean(saved) };
        } catch (err) {
          console.warn('[1409] Page memory save failed:', err);
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
      case 'page-memory-remove-item': {
        const url = canonicalPageUrl(payload.url ?? sender.url);
        if (!url || typeof payload.itemId !== 'string' || !payload.itemId) {
          return { ok: false };
        }
        await removePageTranslationItem(url, payload.itemId);
        return { ok: true };
      }
      case 'page-memory-list':
        return await listPageMemory();
      case 'page-memory-delete-page':
        if (typeof payload.url !== 'string' || !payload.url) return { error: 'Invalid page url' };
        await deletePageMemory(payload.url);
        return { ok: true };
      case 'page-memory-delete-host':
        if (typeof payload.host !== 'string' || !payload.host) return { error: 'Invalid host' };
        await deleteHostMemory(payload.host);
        return { ok: true };
      case 'page-memory-clear':
        await clearPageMemory();
        return { ok: true };
      case 'load-config':
        return await loadConfig();
      case 'save-config':
        await saveConfig(payload as unknown as AppConfig);
        return undefined;
      default:
        return { error: `Unknown action: ${(message as ExtensionMessage).action}` };
    }
  } catch (err) {
    console.error('[1409] Handler error:', message.action, err);
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
