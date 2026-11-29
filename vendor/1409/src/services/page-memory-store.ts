import { browser } from 'wxt/browser';

import {
  PAGE_MEMORY_KEY,
  canonicalPageUrl,
  type PageMemorySaveInput,
  type SavedPageRecord,
} from '~/core/page-memory';

import { historyWebUrl } from './history-source';

/**
 * Almacén serializado de traducciones guardadas por página.
 * Todas las mutaciones comparten una cola secuencial en el background worker
 * para evitar pérdida de escrituras entre pestañas concurrentes.
 */

let pending: Promise<unknown> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result;
}

async function read(): Promise<SavedPageRecord[]> {
  const data = await browser.storage.local.get(PAGE_MEMORY_KEY);
  const raw = data[PAGE_MEMORY_KEY];
  return Array.isArray(raw) ? (raw as SavedPageRecord[]) : [];
}

export async function listPageMemory(): Promise<SavedPageRecord[]> {
  await pending;
  const records = await read();
  return [...records].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getPageMemory(rawUrl: string): Promise<SavedPageRecord | null> {
  const url = canonicalPageUrl(rawUrl);
  if (!url) return null;
  await pending;
  const records = await read();
  return records.find((r) => r.url === url) ?? null;
}

export function savePageTranslation(input: PageMemorySaveInput): Promise<SavedPageRecord | null> {
  return enqueue(async () => {
    const url = canonicalPageUrl(input.url);
    if (!url || !input.item.original.trim() || !input.item.translated.trim()) return null;

    const records = await read();
    const now = Date.now();
    const idx = records.findIndex((r) => r.url === url);
    const previous = idx < 0 ? undefined : records.splice(idx, 1)[0];
    const items = [...(previous?.items ?? [])];

    const matchIdx = items.findIndex(
      (existing) =>
        existing.id === input.item.id ||
        (existing.original === input.item.original &&
          existing.prefix === input.item.prefix &&
          existing.suffix === input.item.suffix &&
          (existing.prefix !== '' ||
            existing.suffix !== '' ||
            existing.occurrence === input.item.occurrence)),
    );

    const savedItem =
      matchIdx >= 0
        ? { ...input.item, id: items[matchIdx]!.id }
        : { ...input.item };

    if (matchIdx >= 0) items[matchIdx] = savedItem;
    else items.push(savedItem);

    const faviconUrl = historyWebUrl(input.faviconUrl) ?? previous?.faviconUrl;
    const title = input.title?.trim() || previous?.title || url;
    const record: SavedPageRecord = {
      url,
      host: new URL(url).hostname,
      title,
      ...(faviconUrl ? { faviconUrl } : {}),
      items,
      createdAt: previous?.createdAt ?? now,
      updatedAt: Math.max(now, input.item.updatedAt || now),
    };

    records.unshift(record);
    await browser.storage.local.set({ [PAGE_MEMORY_KEY]: records });
    return record;
  });
}

export function removePageTranslationItem(rawUrl: string, itemId: string): Promise<void> {
  return enqueue(async () => {
    const url = canonicalPageUrl(rawUrl);
    if (!url || !itemId) return;
    const records = await read();
    const idx = records.findIndex((r) => r.url === url);
    if (idx < 0) return;

    const current = records[idx]!;
    const remaining = current.items.filter((item) => item.id !== itemId);
    if (remaining.length === current.items.length) return;

    if (remaining.length === 0) {
      records.splice(idx, 1);
    } else {
      records[idx] = { ...current, items: remaining, updatedAt: Date.now() };
    }
    await browser.storage.local.set({ [PAGE_MEMORY_KEY]: records });
  });
}

export function deletePageMemory(rawUrl: string): Promise<void> {
  return enqueue(async () => {
    const canonical = canonicalPageUrl(rawUrl);
    const records = await read();
    const next = records.filter((r) => r.url !== rawUrl && (!canonical || r.url !== canonical));
    if (next.length === records.length) return;
    await browser.storage.local.set({ [PAGE_MEMORY_KEY]: next });
  });
}

export function deleteHostMemory(host: string): Promise<void> {
  return enqueue(async () => {
    const target = host.trim().toLowerCase();
    if (!target) return;
    const records = await read();
    const next = records.filter((r) => r.host.toLowerCase() !== target);
    if (next.length === records.length) return;
    await browser.storage.local.set({ [PAGE_MEMORY_KEY]: next });
  });
}

export function clearPageMemory(): Promise<void> {
  return enqueue(async () => {
    await browser.storage.local.set({ [PAGE_MEMORY_KEY]: [] });
  });
}
