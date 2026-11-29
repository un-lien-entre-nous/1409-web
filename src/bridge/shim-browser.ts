/**
 * shim-browser.ts — Emulación completa de `wxt/browser` para ejecutar 1409
 * v3.0.0 100% en el navegador (GitHub Pages), sincronizada en tiempo real entre
 * la vista principal del lector y los iframes/pestañas de `popup.html`,
 * `vocabulary.html` y `options.html`.
 */

import { handleAction } from '~/services/dispatcher';
import type { ExtensionMessage } from '~/core/domain';
import type { HistorySender } from '~/services/history-source';

const PREFIX = '__tr1409_';
const CHANNEL_NAME = 'tr1409_storage_sync_v1';

export type StorageChanges = Record<string, { newValue?: unknown; oldValue?: unknown }>;
type ChangeListener = (changes: StorageChanges, area: string) => void;
type MessageHandler = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  msg: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sender: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sendResponse: (res?: any) => void,
) => boolean | void;

export interface TopBridgeHost {
  dispatch: (msg: ExtensionMessage, sender?: HistorySender) => Promise<unknown>;
  openPanel?: (panel: 'options' | 'vocabulary' | 'popup') => void;
  getSenderMeta?: () => HistorySender;
}

declare global {
  interface Window {
    __tr1409Host?: TopBridgeHost;
  }
}

const changeListeners = new Set<ChangeListener>();
const messageHandlers: MessageHandler[] = [];

const syncChannel: BroadcastChannel | null = (() => {
  try {
    return typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
  } catch {
    return null;
  }
})();

function emitLocal(changes: StorageChanges): void {
  if (Object.keys(changes).length === 0) return;
  for (const fn of changeListeners) {
    try {
      fn(changes, 'local');
    } catch (err) {
      console.warn('[1409-web] Error en listener storage.onChanged:', err);
    }
  }
}

syncChannel?.addEventListener('message', (event: MessageEvent<StorageChanges>) => {
  if (event.data && typeof event.data === 'object') {
    emitLocal(event.data);
  }
});

// Respaldo para navegadores sin BroadcastChannel entre pestañas
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (syncChannel) return; // BroadcastChannel ya cubre con diff completo
    if (!event.key || !event.key.startsWith(PREFIX)) return;
    const shortKey = event.key.slice(PREFIX.length);
    const parse = (raw: string | null): unknown => {
      if (raw == null) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    };
    emitLocal({
      [shortKey]: {
        oldValue: parse(event.oldValue),
        newValue: parse(event.newValue),
      },
    });
  });
}

function readKey(key: string): unknown {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw == null) return undefined;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  } catch {
    return undefined;
  }
}

function writeKey(key: string, value: unknown): void {
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
}

async function storageGet(
  keys?: string | string[] | Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if (keys == null) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX)) {
          const shortKey = k.slice(PREFIX.length);
          out[shortKey] = readKey(shortKey);
        }
      }
    } catch {
      // ignore
    }
    return out;
  }
  if (typeof keys === 'string') {
    const v = readKey(keys);
    if (v !== undefined) out[keys] = v;
    return out;
  }
  if (Array.isArray(keys)) {
    for (const k of keys) {
      const v = readKey(k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  for (const [k, def] of Object.entries(keys)) {
    const v = readKey(k);
    out[k] = v === undefined ? def : v;
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function storageSet(items: Record<string, any>): Promise<void> {
  const changes: StorageChanges = {};
  for (const [k, v] of Object.entries(items)) {
    const oldValue = readKey(k);
    writeKey(k, v);
    changes[k] = { oldValue, newValue: v };
  }
  emitLocal(changes);
  try {
    syncChannel?.postMessage(changes);
  } catch {
    // ignore
  }
}

async function storageRemove(keys: string | string[]): Promise<void> {
  const list = Array.isArray(keys) ? keys : [keys];
  const changes: StorageChanges = {};
  for (const k of list) {
    const oldValue = readKey(k);
    try {
      localStorage.removeItem(PREFIX + k);
    } catch {
      // ignore
    }
    changes[k] = { oldValue };
  }
  emitLocal(changes);
  try {
    syncChannel?.postMessage(changes);
  } catch {
    // ignore
  }
}

function getParentHost(): TopBridgeHost | null {
  try {
    if (typeof window !== 'undefined' && window.top && window.top !== window) {
      return (window.top as Window).__tr1409Host ?? null;
    }
  } catch {
    // Cross-origin frame guard
  }
  return typeof window !== 'undefined' ? (window.__tr1409Host ?? null) : null;
}

function defaultSenderMeta(): HistorySender {
  if (typeof window === 'undefined') return {};
  const host = getParentHost();
  if (host?.getSenderMeta) {
    return host.getSenderMeta();
  }
  const favicon = document.querySelector<HTMLLinkElement>('link[rel~="icon" i]')?.href;
  return {
    url: window.location.href,
    frameId: 0,
    tab: favicon ? { favIconUrl: favicon } : undefined,
  };
}

function resolveRelativePageUrl(rawPath: string): string {
  const clean = String(rawPath || '').replace(/^\/+/, '');
  if (typeof window === 'undefined') return clean;
  return new URL(`./${clean}`, window.location.href).href;
}

export const browser = {
  storage: {
    local: {
      get: storageGet,
      set: storageSet,
      remove: storageRemove,
    },
    onChanged: {
      addListener(fn: ChangeListener): void {
        changeListeners.add(fn);
      },
      removeListener(fn: ChangeListener): void {
        changeListeners.delete(fn);
      },
    },
  },
  runtime: {
    onMessage: {
      addListener(fn: MessageHandler): void {
        messageHandlers.push(fn);
      },
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async sendMessage(msg: unknown): Promise<any> {
      const sender = defaultSenderMeta();
      const host = getParentHost();
      if (host?.dispatch) {
        return host.dispatch(msg as ExtensionMessage, sender);
      }
      if (messageHandlers.length > 0) {
        return new Promise((resolve) => {
          const handler = messageHandlers[messageHandlers.length - 1]!;
          let done = false;
          const finish = (res?: unknown): void => {
            if (done) return;
            done = true;
            resolve(res);
          };
          try {
            const keepOpen = handler(msg, sender, finish);
            if (keepOpen !== true && !done) finish(undefined);
          } catch (err) {
            finish({ error: err instanceof Error ? err.message : String(err) });
          }
        });
      }
      // Fallback autónomo cuando popup/vocabulary/options se abren en pestaña suelta
      return handleAction(msg as ExtensionMessage, sender);
    },
    async openOptionsPage(): Promise<void> {
      const host = getParentHost();
      if (host?.openPanel) {
        host.openPanel('options');
        return;
      }
      const url = resolveRelativePageUrl('options.html');
      window.open(url, '_blank', 'noopener');
    },
    getURL(p: string): string {
      return resolveRelativePageUrl(p);
    },
    getManifest(): { version: string; name: string; manifest_version: number } {
      return { version: '3.0.0', name: '1409', manifest_version: 3 };
    },
  },
  permissions: {
    contains: async (_query?: unknown): Promise<boolean> => true,
    request: async (_query?: unknown): Promise<boolean> => true,
  },
};
