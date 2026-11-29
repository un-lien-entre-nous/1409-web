import type { ExtensionMessage } from '~/core/domain';
import type { SavedPageRecord } from '~/core/page-memory';
import { historyWebUrl } from '~/services/history-source';

export type SendMessage = (message: ExtensionMessage) => Promise<unknown>;

export interface OptionsStorage {
  get: (key: string) => Promise<Record<string, unknown>>;
  set: (values: Record<string, unknown>) => Promise<void>;
}

const PAGE_SIZE = 20;

export function mountOptions(
  doc: Document,
  send: SendMessage,
  storage: OptionsStorage,
): {
  refresh: () => Promise<void>;
  syncPersistFlag: (enabled: boolean) => void;
} {
  const $ = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;

  const persistToggle = $<HTMLButtonElement>('persistToggle');
  const persistStateBadge = $<HTMLSpanElement>('persistStateBadge');
  const pagesSummary = $<HTMLParagraphElement>('pagesSummary');
  const searchInput = $<HTMLInputElement>('pageSearch');
  const clearAllBtn = $<HTMLButtonElement>('clearAllPages');
  const statusEl = $<HTMLParagraphElement>('optionsStatus');
  const pagesList = $<HTMLDivElement>('pagesList');
  const prevBtn = $<HTMLButtonElement>('prevPage');
  const nextBtn = $<HTMLButtonElement>('nextPage');
  const pageIndicator = $<HTMLSpanElement>('pageIndicator');

  let records: SavedPageRecord[] = [];
  let persistEnabled = false;
  let page = 0;
  let loading = false;
  const expandedUrls = new Set<string>();

  function syncPersistFlag(enabled: boolean): void {
    persistEnabled = enabled;
    persistToggle.classList.toggle('active', enabled);
    persistToggle.setAttribute('aria-checked', String(enabled));
    persistStateBadge.textContent = enabled ? 'Activado' : 'Desactivado';
    persistStateBadge.classList.toggle('is-active', enabled);
    if (records.length === 0) render();
  }

  function matchesQuery(record: SavedPageRecord, query: string): boolean {
    if (!query) return true;
    const base = `${record.title} ${record.host} ${record.url}`.toLocaleLowerCase();
    if (base.includes(query)) return true;
    return record.items.some((item) =>
      `${item.original} ${item.translated}`.toLocaleLowerCase().includes(query),
    );
  }

  function countKinds(list: SavedPageRecord[]): { words: number; phrases: number } {
    let words = 0;
    let phrases = 0;
    for (const r of list) {
      for (const item of r.items) {
        if (item.kind === 'word') words++;
        else phrases++;
      }
    }
    return { words, phrases };
  }

  function formatCount(n: number, singular: string, plural: string): string {
    return `${n} ${n === 1 ? singular : plural}`;
  }

  function render(): void {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const visible = records.filter((r) => matchesQuery(r, query));
    const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    page = Math.min(page, totalPages - 1);

    const visibleCounts = countKinds(visible);
    const pageCountText = query
      ? `${visible.length} de ${formatCount(records.length, 'página', 'páginas')}`
      : formatCount(records.length, 'página', 'páginas');
    pagesSummary.textContent = `${pageCountText} · ${formatCount(visibleCounts.words, 'palabra', 'palabras')} · ${formatCount(visibleCounts.phrases, 'oración', 'oraciones')}`;

    pageIndicator.textContent = `${page + 1} / ${totalPages}`;
    prevBtn.disabled = page === 0;
    nextBtn.disabled = page >= totalPages - 1;
    clearAllBtn.disabled = loading || records.length === 0;

    const hostCounts = new Map<string, number>();
    for (const r of records) {
      const h = r.host.toLowerCase();
      hostCounts.set(h, (hostCounts.get(h) ?? 0) + 1);
    }

    pagesList.replaceChildren();
    if (visible.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'empty';
      if (records.length > 0) {
        empty.textContent = 'No hay coincidencias. Prueba otra búsqueda.';
      } else if (persistEnabled) {
        empty.textContent =
          'Aún no hay páginas guardadas. Traduce palabras o selecciona oraciones en cualquier sitio para recordarlas aquí.';
      } else {
        empty.textContent =
          'No hay páginas guardadas. Activa «Recordar traducciones en cada página» para conservar tus traducciones al reabrir un sitio.';
      }
      pagesList.append(empty);
      return;
    }

    for (const record of visible.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
      const card = doc.createElement('article');
      card.className = 'page-card';

      const head = doc.createElement('div');
      head.className = 'page-card-head';

      const identity = doc.createElement('div');
      identity.className = 'page-identity';

      const safeUrl = historyWebUrl(record.url);
      const fallback = doc.createElement('span');
      fallback.className = 'source-icon-fallback';
      fallback.setAttribute('aria-hidden', 'true');
      fallback.textContent = (record.host || '?').charAt(0).toUpperCase();

      const safeFavicon = historyWebUrl(record.faviconUrl) ?? (safeUrl ? new URL('/favicon.ico', safeUrl).href : undefined);
      if (safeFavicon) {
        const img = doc.createElement('img');
        img.src = safeFavicon;
        img.alt = '';
        img.width = 20;
        img.height = 20;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => img.replaceWith(fallback), { once: true });
        identity.append(img);
      } else {
        identity.append(fallback);
      }

      const titles = doc.createElement('div');
      titles.className = 'page-titles';
      const titleEl = doc.createElement('strong');
      titleEl.className = 'page-title';
      titleEl.textContent = record.title || record.host || record.url;
      titles.append(titleEl);

      if (safeUrl) {
        const link = doc.createElement('a');
        link.className = 'page-url';
        link.href = safeUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = safeUrl;
        titles.append(link);
      } else {
        const invalidUrl = doc.createElement('span');
        invalidUrl.className = 'page-url';
        invalidUrl.textContent = record.host || 'Origen no disponible';
        titles.append(invalidUrl);
      }
      identity.append(titles);

      const badges = doc.createElement('div');
      badges.className = 'page-badges';
      const wordCount = record.items.filter((i) => i.kind === 'word').length;
      const phraseCount = record.items.filter((i) => i.kind === 'phrase').length;
      if (wordCount > 0) {
        const b = doc.createElement('span');
        b.className = 'kind-badge kind-badge--word';
        b.textContent = formatCount(wordCount, 'palabra', 'palabras');
        badges.append(b);
      }
      if (phraseCount > 0) {
        const b = doc.createElement('span');
        b.className = 'kind-badge kind-badge--phrase';
        b.textContent = formatCount(phraseCount, 'oración', 'oraciones');
        badges.append(b);
      }

      head.append(identity, badges);

      const footer = doc.createElement('div');
      footer.className = 'page-card-footer';
      const dateEl = doc.createElement('small');
      dateEl.textContent = `Actualizado · ${new Date(record.updatedAt).toLocaleDateString('es')}`;

      const actions = doc.createElement('div');
      actions.className = 'page-actions';

      const isExpanded = expandedUrls.has(record.url);
      const toggleItemsBtn = doc.createElement('button');
      toggleItemsBtn.type = 'button';
      toggleItemsBtn.className = 'btn-soft-toggle';
      toggleItemsBtn.setAttribute('aria-expanded', String(isExpanded));
      toggleItemsBtn.textContent = isExpanded
        ? 'Ocultar traducciones'
        : `Ver traducciones (${record.items.length})`;
      toggleItemsBtn.addEventListener('click', () => {
        if (expandedUrls.has(record.url)) expandedUrls.delete(record.url);
        else expandedUrls.add(record.url);
        render();
      });
      actions.append(toggleItemsBtn);

      const hostTotal = hostCounts.get(record.host.toLowerCase()) ?? 1;
      if (hostTotal > 1) {
        const deleteHostBtn = doc.createElement('button');
        deleteHostBtn.type = 'button';
        deleteHostBtn.className = 'btn-danger-ghost';
        deleteHostBtn.textContent = 'Eliminar sitio';
        deleteHostBtn.addEventListener('click', () => {
          if (
            doc.defaultView?.confirm(
              `¿Eliminar las ${hostTotal} páginas guardadas de «${record.host}»?`,
            )
          ) {
            void mutate({ action: 'page-memory-delete-host', payload: { host: record.host } });
          }
        });
        actions.append(deleteHostBtn);
      }

      const deletePageBtn = doc.createElement('button');
      deletePageBtn.type = 'button';
      deletePageBtn.className = 'btn-danger-ghost';
      deletePageBtn.textContent = 'Eliminar página';
      deletePageBtn.setAttribute('aria-label', `Eliminar página ${record.title || record.url}`);
      deletePageBtn.addEventListener('click', () => {
        void mutate({ action: 'page-memory-delete-page', payload: { url: record.url } });
      });
      actions.append(deletePageBtn);

      footer.append(dateEl, actions);
      card.append(head, footer);

      if (isExpanded) {
        const ul = doc.createElement('ul');
        ul.className = 'page-items';
        for (const item of record.items) {
          const li = doc.createElement('li');
          li.className = 'saved-item';

          const itemMain = doc.createElement('div');
          itemMain.className = 'saved-item-main';
          const badge = doc.createElement('span');
          badge.className = `kind-badge kind-badge--${item.kind}`;
          badge.textContent = item.kind === 'word' ? 'PALABRA' : 'ORACIÓN';

          const pair = doc.createElement('span');
          pair.className = 'saved-item-pair';
          const origSpan = doc.createElement('span');
          origSpan.className = 'saved-original';
          origSpan.textContent = item.original;
          const arrowSpan = doc.createElement('span');
          arrowSpan.className = 'saved-arrow';
          arrowSpan.textContent = '→';
          const transSpan = doc.createElement('span');
          transSpan.className = 'saved-translated';
          transSpan.textContent = item.translated;
          pair.append(origSpan, arrowSpan, transSpan);

          itemMain.append(badge, pair);

          const removeBtn = doc.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'entry-remove';
          removeBtn.textContent = 'Eliminar';
          removeBtn.setAttribute('aria-label', `Eliminar traducción ${item.original}`);
          removeBtn.addEventListener('click', () => {
            void mutate({
              action: 'page-memory-remove-item',
              payload: { url: record.url, itemId: item.id },
            });
          });

          li.append(itemMain, removeBtn);
          ul.append(li);
        }
        card.append(ul);
      }

      pagesList.append(card);
    }
  }

  async function refresh(): Promise<void> {
    try {
      const [stored, response] = await Promise.all([
        storage.get('persistPageTranslations'),
        send({ action: 'page-memory-list' }),
      ]);
      persistEnabled = Boolean(stored.persistPageTranslations);
      persistToggle.classList.toggle('active', persistEnabled);
      persistToggle.setAttribute('aria-checked', String(persistEnabled));
      persistStateBadge.textContent = persistEnabled ? 'Activado' : 'Desactivado';
      persistStateBadge.classList.toggle('is-active', persistEnabled);

      if (!Array.isArray(response)) {
        throw new Error('No se pudo cargar la memoria de páginas.');
      }
      records = response as SavedPageRecord[];
      statusEl.textContent = '';
      render();
    } catch (err) {
      statusEl.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  async function mutate(message: ExtensionMessage): Promise<void> {
    if (loading) return;
    loading = true;
    render();
    try {
      const res = (await send(message)) as { ok?: boolean; error?: string } | null;
      if (res?.error || res?.ok === false) {
        throw new Error(res.error ?? 'No se pudo actualizar la memoria de páginas.');
      }
      await refresh();
    } catch (err) {
      statusEl.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
      render();
    }
  }

  persistToggle.addEventListener('click', () => {
    const next = !persistEnabled;
    syncPersistFlag(next);
    void storage.set({ persistPageTranslations: next }).catch((err) => {
      statusEl.textContent = err instanceof Error ? err.message : String(err);
    });
  });

  searchInput.addEventListener('input', () => {
    page = 0;
    render();
  });

  prevBtn.addEventListener('click', () => {
    page--;
    render();
  });

  nextBtn.addEventListener('click', () => {
    page++;
    render();
  });

  clearAllBtn.addEventListener('click', () => {
    if (
      doc.defaultView?.confirm(
        '¿Eliminar todas las páginas y traducciones guardadas? Esta acción no se puede deshacer.',
      )
    ) {
      void mutate({ action: 'page-memory-clear' });
    }
  });

  doc.defaultView?.addEventListener('focus', () => {
    if (!loading) void refresh();
  });

  void refresh();

  return { refresh, syncPersistFlag };
}
