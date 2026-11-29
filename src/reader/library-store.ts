/**
 * library-store.ts — Biblioteca local persistente en IndexedDB (100% navegador)
 * para recordar URLs leídas, archivos `.md`, `.txt`, `.html`, paquetes `.zip`
 * de OCR (incluidos sus Blobs de imágenes) y textos pegados, junto con el
 * progreso de lectura de cada documento.
 */

import type { ZipAssetBlob, ZipTextEntry } from './zip-loader';
import type { TocItem } from './markdown-renderer';

export type DocumentKind = 'url' | 'md' | 'txt' | 'html' | 'zip' | 'paste';

export interface StoredDocumentRecord {
  id: string;
  kind: DocumentKind;
  title: string;
  subtitle: string;
  sourceUrl?: string;
  faviconUrl?: string;
  byline?: string;
  /** Contenido crudo para md / txt / html / paste */
  rawContent?: string;
  /** Vistas ya extraídas para URL */
  readerHtml?: string;
  sanitizedFullHtml?: string;
  toc?: TocItem[];
  /** Contenido empaquetado para archivos .zip de OCR */
  zipEntries?: ZipTextEntry[];
  activeZipEntryPath?: string;
  zipAssets?: ZipAssetBlob[];
  wordCount: number;
  scrollProgress: number;
  createdAt: number;
  updatedAt: number;
}

export type StoredDocumentSummary = Omit<
  StoredDocumentRecord,
  'rawContent' | 'readerHtml' | 'sanitizedFullHtml' | 'zipEntries' | 'zipAssets'
>;

const DB_NAME = 'tr1409_web_reader_v1';
const STORE_NAME = 'documents';
const DB_VERSION = 1;
const MAX_DOCUMENTS = 60;

const memoryFallback = new Map<string, StoredDocumentRecord>();

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB'));
  });
}

export function createStableIdForUrl(url: string): string {
  let hash = 2166136261;
  for (let i = 0; i < url.length; i++) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `url-${(hash >>> 0).toString(36)}`;
}

export function createNewDocId(prefix: DocumentKind): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export async function saveDocumentRecord(record: StoredDocumentRecord): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.set(record.id, record);
    return;
  }

  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await pruneOldDocuments(db);
  } finally {
    db.close();
  }
}

async function pruneOldDocuments(db: IDBDatabase): Promise<void> {
  const summaries = await listAllInternal(db);
  if (summaries.length <= MAX_DOCUMENTS) return;
  const toDelete = summaries.slice(MAX_DOCUMENTS);
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const item of toDelete) {
      store.delete(item.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

function toSummary(r: StoredDocumentRecord): StoredDocumentSummary {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    subtitle: r.subtitle,
    sourceUrl: r.sourceUrl,
    faviconUrl: r.faviconUrl,
    byline: r.byline,
    toc: r.toc,
    activeZipEntryPath: r.activeZipEntryPath,
    wordCount: r.wordCount,
    scrollProgress: r.scrollProgress,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function listAllInternal(db: IDBDatabase): Promise<StoredDocumentSummary[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const list = ((req.result as StoredDocumentRecord[]) ?? [])
        .map(toSummary)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function listLibrarySummaries(): Promise<StoredDocumentSummary[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryFallback.values())
      .map(toSummary)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const db = await openDb();
  try {
    return await listAllInternal(db);
  } finally {
    db.close();
  }
}

export async function getDocumentRecord(id: string): Promise<StoredDocumentRecord | null> {
  if (!hasIndexedDb()) {
    return memoryFallback.get(id) ?? null;
  }
  const db = await openDb();
  try {
    return await new Promise<StoredDocumentRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredDocumentRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function updateScrollProgress(id: string, progress: number): Promise<void> {
  const clamped = Math.max(0, Math.min(1, progress));
  const rec = await getDocumentRecord(id);
  if (!rec) return;
  rec.scrollProgress = clamped;
  if (!hasIndexedDb()) {
    memoryFallback.set(id, rec);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function deleteDocumentRecord(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.delete(id);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearAllDocuments(): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.clear();
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
