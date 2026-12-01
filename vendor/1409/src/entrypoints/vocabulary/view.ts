import type { ExtensionMessage } from '~/core/domain';
import type { HistoryEntry } from '~/core/history';
import { toggleFlip, toggleFluid } from '~/page/view/containers';
import { historyWebUrl } from '~/services/history-source';
import { exportHistory } from '~/services/history-export';

type Send = (message: ExtensionMessage) => Promise<unknown>;
export function mountHistory(doc: Document, send: Send): void {
  const $ = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
  let entries: HistoryEntry[] = [];
  let filter = 'all';
  let page = 0;
  let loading = false;
  const pageSize = 40;
  const status = $('status');
  const search = $<HTMLInputElement>('search');
  const container = $('entries');
  const button = (id: string) => $<HTMLButtonElement>(id);

  function render(): void {
    const query = search.value.trim().toLocaleLowerCase();
    const visible = entries.filter(e => (filter === 'all' || e.kind === filter) &&
      `${e.original} ${e.translated}`.toLocaleLowerCase().includes(query));
    const pages = Math.max(1, Math.ceil(visible.length / pageSize));
    page = Math.min(page, pages - 1);
    $('count').textContent = `${visible.length} de ${entries.length} entradas`;
    $('page').textContent = `${page + 1} / ${pages}`;
    button('previous').disabled = page === 0;
    button('next').disabled = page >= pages - 1;
    for (const id of ['exportTxt', 'exportMd', 'clear']) button(id).disabled = loading || entries.length === 0;
    container.replaceChildren();
    if (!visible.length) {
      const empty = doc.createElement('p');
      empty.className = 'empty';
      empty.textContent = entries.length ? 'No hay coincidencias. Prueba otra búsqueda o categoría.' : 'Tu próxima palabra empieza aquí. Traduce con Alt + doble clic o selecciona una oración y pulsa Ctrl + Shift + K.';
      container.append(empty);
    }
    for (const entry of visible.slice(page * pageSize, (page + 1) * pageSize)) {
      const card = doc.createElement('article');
      card.className = 'entry';
      const meta = doc.createElement('div');
      meta.className = 'meta';
      const kindBadge = doc.createElement('span');
      kindBadge.className = `kind-badge kind-badge--${entry.kind}`;
      kindBadge.textContent = entry.kind === 'word' ? 'PALABRA' : 'ORACIÓN';
      const langPair = doc.createElement('span');
      langPair.className = 'lang-pair';
      langPair.textContent = `${entry.sourceLang === 'auto' ? 'Detección automática' : entry.sourceLang} → ${entry.targetLang}`;
      meta.append(kindBadge, langPair);
      const textRow = doc.createElement('p');
      textRow.className = 'entry-text';
      const flip = doc.createElement('span');
      const fluid = entry.kind === 'phrase' || /\s/.test(entry.translated);
      flip.className = `text ${fluid ? 'ext-trans-fluid-container' : 'ext-trans-container'}`;
      flip.tabIndex = 0;
      flip.setAttribute('role', 'button');
      flip.setAttribute('aria-pressed', 'false');
      flip.setAttribute('aria-label', `Ver traducción: ${entry.original}`);
      flip.dataset.originalText = entry.original;
      flip.dataset.translatedText = entry.translated;
      flip.dataset.showing = 'front';
      flip.textContent = entry.original;
      flip.dir = 'auto';
      if (entry.sourceLang !== 'auto') flip.lang = entry.sourceLang;
      let flipping = false;
      const activate = () => {
        if (flipping) return;
        flipping = true;
        const translated = flip.dataset.showing !== 'back';
        (fluid ? toggleFluid : toggleFlip)(flip);
        flip.setAttribute('aria-pressed', String(translated));
        flip.setAttribute('aria-label', `${translated ? 'Ver original' : 'Ver traducción'}: ${translated ? entry.translated : entry.original}`);
        const lang = translated ? entry.targetLang : entry.sourceLang;
        if (lang !== 'auto') flip.lang = lang;
        else flip.removeAttribute('lang');
        setTimeout(() => { flipping = false; }, 300);
      };
      flip.addEventListener('click', activate);
      flip.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate();
        }
      });
      textRow.append(flip);
      const sources = doc.createElement('ul');
      sources.className = 'sources';
      sources.setAttribute('aria-label', 'Páginas donde se tradujo');
      for (const source of entry.sources ?? []) {
        const url = historyWebUrl(source.url);
        if (!url) continue;
        const parsedUrl = new URL(url);
        const qExternal = parsedUrl.searchParams.get('url');
        const isLocalDoc = parsedUrl.searchParams.has('doc');
        const readableLabel =
          source.title?.trim() ||
          (qExternal ? qExternal.replace(/^https?:\/\/(www\.)?/, '') : url);

        const item = doc.createElement('li');
        const link = doc.createElement('a');
        link.className = 'source-link';
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = readableLabel;
        const fallback = doc.createElement('span');
        fallback.className = 'source-icon-fallback';
        fallback.setAttribute('aria-hidden', 'true');
        fallback.textContent = isLocalDoc
          ? '¶'
          : (qExternal ? new URL(qExternal).hostname : parsedUrl.hostname).charAt(0).toUpperCase();

        const validFav = historyWebUrl(source.faviconUrl);
        if (validFav && !isLocalDoc) {
          const image = doc.createElement('img');
          image.src = validFav;
          image.alt = '';
          image.width = 16;
          image.height = 16;
          image.loading = 'lazy';
          image.referrerPolicy = 'no-referrer';
          image.addEventListener('error', () => image.replaceWith(fallback), { once: true });
          link.append(image);
        } else {
          link.append(fallback);
        }

        const label = doc.createElement('span');
        label.textContent = readableLabel;
        link.append(label);
        item.append(link);
        sources.append(item);
      }
      if (!sources.children.length) {
        const unavailable = doc.createElement('li');
        unavailable.className = 'source-unavailable';
        unavailable.textContent = 'Origen no disponible';
        sources.append(unavailable);
      }
      const bottom = doc.createElement('div');
      bottom.className = 'entry-bottom';
      const detail = doc.createElement('small');
      detail.textContent = `${entry.count} ${entry.count === 1 ? 'consulta' : 'consultas'} · ${new Date(entry.lastSeen).toLocaleDateString('es')}`;
      const remove = doc.createElement('button');
      remove.type = 'button';
      remove.className = 'quiet entry-remove';
      remove.textContent = 'Eliminar';
      remove.setAttribute('aria-label', `Eliminar ${entry.original}`);
      remove.addEventListener('click', () => {
        if (doc.defaultView?.confirm(`¿Eliminar «${entry.original}» del historial?`)) void mutate({ action: 'history-delete', payload: { id: entry.id } });
      });
      bottom.append(detail, remove);
      card.append(meta, textRow, sources, bottom);
      container.append(card);
    }
  }
  async function refresh(): Promise<void> {
    try {
      const response = await send({ action: 'history-list' });
      if (!Array.isArray(response)) throw new Error('No se pudo cargar el historial. Inténtalo recargando esta pestaña.');
      const unchanged = container.childElementCount > 0 && JSON.stringify(entries) === JSON.stringify(response);
      entries = response;
      status.textContent = '';
      if (!unchanged) render();
    } catch (error) { status.textContent = String(error); }
  }
  async function mutate(message: ExtensionMessage): Promise<void> {
    if (loading) return;
    loading = true;
    render();
    try {
      const response = await send(message) as { ok?: boolean; error?: string };
      if (!response?.ok) throw new Error(response?.error ?? 'No se pudo actualizar el historial.');
      await refresh();
    } catch (error) { status.textContent = String(error); }
    finally { loading = false; render(); }
  }
  doc.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach(control => {
    control.addEventListener('click', () => {
      filter = control.dataset.filter!;
      page = 0;
      doc.querySelectorAll('[data-filter]').forEach(el => el.setAttribute('aria-pressed', String(el === control)));
      render();
    });
  });
  search.addEventListener('input', () => { page = 0; render(); });
  button('previous').addEventListener('click', () => { page--; render(); });
  button('next').addEventListener('click', () => { page++; render(); });
  button('clear').addEventListener('click', () => {
    if (doc.defaultView?.confirm('¿Borrar todo el historial? Exporta una copia antes si quieres conservarlo. Esta acción no se puede deshacer.')) void mutate({ action: 'history-clear' });
  });
  for (const format of ['txt', 'md'] as const) {
    button(format === 'txt' ? 'exportTxt' : 'exportMd').addEventListener('click', () => {
      void (async () => {
        try {
          // Reload before exporting so other tabs' recent translations are included.
          const response = await send({ action: 'history-list' });
          if (!Array.isArray(response)) throw new Error('No se pudo exportar el historial.');
          const blob = new Blob([exportHistory(response, format)], { type: `${format === 'txt' ? 'text/plain' : 'text/markdown'};charset=utf-8` });
          const url = URL.createObjectURL(blob);
          const link = doc.createElement('a');
          link.href = url;
          link.download = `vocabulario-${new Date().toISOString().slice(0, 10)}.${format}`;
          doc.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          status.textContent = '';
        } catch (error) { status.textContent = String(error); }
      })();
    });
  }
  doc.defaultView?.addEventListener('focus', () => { if (!loading) void refresh(); });
  void refresh();
}
