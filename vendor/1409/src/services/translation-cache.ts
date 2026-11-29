import { CACHE } from '~/core/config';
import type { CacheEntry } from '~/core/domain';

/**
 * Caché de traducciones EN MEMORIA del service worker. Expiración lazy en
 * lectura (TTL) y evicción FIFO por orden de inserción al superar
 * MAX_ENTRIES — simplicidad determinista a propósito (get() no reordena: los
 * hits marginales de un LRU no justifican el estado extra).
 */
export class TranslationCache {
  readonly #store = new Map<string, CacheEntry>();

  #key(type: string, params: string[]): string {
    return `${type}::${params.join('|')}`;
  }

  get(type: string, ...params: string[]): string | undefined {
    const key = this.#key(type, params);
    const entry = this.#store.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.timestamp > CACHE.TTL_MS) {
      this.#store.delete(key);
      return undefined;
    }
    return entry.result;
  }

  /** Último argumento variádico = valor a guardar. */
  set(type: string, ...paramsAndValue: string[]): void {
    const value = paramsAndValue.pop();
    if (value === undefined) return;
    const key = this.#key(type, paramsAndValue);
    if (this.#store.size >= CACHE.MAX_ENTRIES) {
      const oldest = this.#store.keys().next();
      if (oldest.value) this.#store.delete(oldest.value);
    }
    this.#store.set(key, { result: value, timestamp: Date.now() });
  }

  clear(): void {
    this.#store.clear();
  }
}
