import { browser } from 'wxt/browser';
import { HISTORY_KEY, type HistoryEntry, type HistoryInput } from '~/core/history';

// All mutations run in the background worker, including deletion from the UI.
// Serializing the read/modify/write cycle prevents lost updates across tabs.
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result;
}
async function read(): Promise<HistoryEntry[]> {
  const data = await browser.storage.local.get(HISTORY_KEY);
  return (data[HISTORY_KEY] ?? []) as HistoryEntry[];
}
export async function listHistory(): Promise<HistoryEntry[]> {
  await pending;
  return read();
}
export function recordHistory(input: HistoryInput): Promise<void> {
  return enqueue(async () => {
    if (!input.original.trim() || !input.translated.trim()) return;
    const entries = await read();
    const now = Date.now();
    const index = entries.findIndex(e => e.kind === input.kind &&
      e.original === input.original && e.translated === input.translated &&
      e.sourceLang === input.sourceLang && e.targetLang === input.targetLang);
    const previous = index < 0 ? undefined : entries.splice(index, 1)[0];
    const { source, ...translation } = input;
    const sources = previous?.sources ?? [];
    const updatedSources = source
      ? [source, ...sources.filter(item => item.url !== source.url)] : sources;
    entries.unshift({ ...translation, ...(updatedSources.length ? { sources: updatedSources } : {}), id: previous?.id ?? crypto.randomUUID(),
      firstSeen: previous?.firstSeen ?? now, lastSeen: now, count: (previous?.count ?? 0) + 1 });
    await browser.storage.local.set({ [HISTORY_KEY]: entries });
  });
}
export function deleteHistory(id?: string): Promise<void> {
  return enqueue(async () => {
    const entries = id === undefined ? [] : (await read()).filter(e => e.id !== id);
    await browser.storage.local.set({ [HISTORY_KEY]: entries });
  });
}

export async function withHistory<T extends object>(result: T, input: HistoryInput): Promise<T & { historyError?: string }> {
  try {
    await recordHistory(input);
    return result;
  } catch (error) {
    console.warn('[1409] History save failed:', error);
    return { ...result, historyError: 'La traducción está lista, pero no se pudo guardar en el historial. Exporta tu historial para conservarlo y libera espacio.' };
  }
}
