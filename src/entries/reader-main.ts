/**
 * reader-main.ts — Aplicación principal del Lector Web con 1409 integrado,
 * rediseñada bajo los principios de Emil Kowalski (`emil-design-eng`,
 * `apple-design`, `mobile-native`, `animate`, `choreograph`, `gestures`,
 * `break-ui`) para iPhone 11 @ 125% zoom (~331 × 717 px) y escritorio.
 */

import 'katex/dist/katex.min.css';
import '../../vendor/1409/src/entrypoints/content/style.css';
import '../../vendor/1409/src/page/focus/focus.css';
import '../styles/reader.css';

import { browser } from '../bridge/shim-browser';
import { handleAction } from '~/services/dispatcher';
import { ContentSession } from '~/page/content-session';
import {
  disableAutoPage,
  enableAutoPage,
  isAutoPageEnabled,
} from '~/page/autopilot/page-auto';
import { doTranslatePage, isPageRunActive } from '~/page/engine/page-runner';
import {
  revertAllTranslations,
  setAllContainersFace,
} from '~/page/view/containers';
import { showPageNotice } from '~/page/view/page-badge';
import type { ExtensionMessage } from '~/core/domain';

import { extractZipBuffer, createZipAssetUrlResolver } from '../reader/zip-loader';
import {
  renderMarkdownDocument,
  renderPlainTextDocument,
  finalizeRenderedHtml,
  type TocItem,
} from '../reader/markdown-renderer';
import { sanitizeHtmlFragment } from '../reader/html-sanitizer';
import { fetchUrlForReader, normalizeUserUrl } from '../reader/url-loader';
import {
  saveDocumentRecord,
  getDocumentRecord,
  listLibrarySummaries,
  deleteDocumentRecord,
  clearAllDocuments,
  updateScrollProgress,
  createNewDocId,
  createStableIdForUrl,
  type StoredDocumentRecord,
  type StoredDocumentSummary,
} from '../reader/library-store';
import { installMobileGestures, type DoubleTapMode } from '../reader/mobile-gestures';
import { attachBottomSheetGesture } from '../reader/sheet-gesture';
import { DEMO_MARKDOWN } from '../reader/demo-content';

const FIRST_BOOT_KEY = '__tr1409_web_initialized_v1';
const TYPO_PREFS_KEY = '__tr1409_web_typo_v2';

interface TypoPrefs {
  theme: 'light' | 'sepia' | 'dark';
  fontSize: number;
  fontFamily: 'serif' | 'sans';
  width: 'normal' | 'wide';
}

const DEFAULT_TYPO: TypoPrefs = {
  theme: 'light',
  fontSize: 19,
  fontFamily: 'sans',
  width: 'normal',
};

const THEME_CHROME_COLORS: Record<TypoPrefs['theme'], string> = {
  light: '#ffffff',
  sepia: '#faf5eb',
  dark: '#0f1623',
};

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento #${id} no encontrado`);
  return el as T;
};

let activeDoc: StoredDocumentRecord | null = null;
let activeToc: TocItem[] = [];
let activeUrlView: 'reader' | 'html' = 'reader';
let activeZipRevoke: (() => void) | null = null;
let allFacesFlippedBack = true;
let scrollSaveTimer: ReturnType<typeof setTimeout> | undefined;

function revokeCurrentZipUrls(): void {
  if (activeZipRevoke) {
    activeZipRevoke();
    activeZipRevoke = null;
  }
}

/** Limpia cualquier toast flotante antes de abrir una hoja para evitar solapamientos. */
function dismissTransientBadges(): void {
  for (const el of document.querySelectorAll('.ext-page-trans-badge')) {
    el.remove();
  }
}

/** Detecta si la entrada de la bandeja unificada es una URL web de una sola línea. */
export function isLikelySingleUrlInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\n') || /\s/.test(trimmed)) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(trimmed);
}

export function readTypoPrefs(): TypoPrefs {
  try {
    const raw = localStorage.getItem(TYPO_PREFS_KEY);
    if (!raw) return { ...DEFAULT_TYPO };
    const parsed = JSON.parse(raw) as Partial<TypoPrefs>;
    return {
      theme:
        parsed.theme === 'sepia' || parsed.theme === 'dark' ? parsed.theme : 'light',
      fontSize:
        typeof parsed.fontSize === 'number'
          ? Math.min(28, Math.max(14, parsed.fontSize))
          : 19,
      fontFamily: parsed.fontFamily === 'serif' ? 'serif' : 'sans',
      width: parsed.width === 'wide' ? 'wide' : 'normal',
    };
  } catch {
    return { ...DEFAULT_TYPO };
  }
}

/** Propaga el tema del lector a los iframes embebidos (popup, vocabulario, opciones). */
function broadcastThemeToIframes(theme: TypoPrefs['theme']): void {
  for (const id of ['popupIframe', 'sheetIframe']) {
    const frame = document.getElementById(id) as HTMLIFrameElement | null;
    try {
      if (frame?.contentDocument?.documentElement) {
        frame.contentDocument.documentElement.dataset.readerTheme = theme;
      }
      frame?.contentWindow?.postMessage({ type: 'tr1409:reader-theme', theme }, '*');
    } catch {
      // ignore
    }
  }
}

function applyTypoPrefs(prefs: TypoPrefs): void {
  const root = document.documentElement;
  root.dataset.readerTheme = prefs.theme;
  root.dataset.readerFont = prefs.fontFamily;
  root.dataset.readerWidth = prefs.width;
  root.style.setProperty('--r-font-size', `${prefs.fontSize}px`);
  $('fontSizeReadout').textContent = String(prefs.fontSize);

  const chromeColor = THEME_CHROME_COLORS[prefs.theme];
  for (const metaId of ['metaThemeLight', 'metaThemeDark']) {
    document.getElementById(metaId)?.setAttribute('content', chromeColor);
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>('#themeSeg button')) {
    btn.classList.toggle('is-active', btn.dataset.themeVal === prefs.theme);
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('#fontFamSeg button')) {
    btn.classList.toggle('is-active', btn.dataset.fontVal === prefs.fontFamily);
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('#widthSeg button')) {
    btn.classList.toggle('is-active', btn.dataset.widthVal === prefs.width);
  }

  try {
    localStorage.setItem(TYPO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }

  broadcastThemeToIframes(prefs.theme);
}

function updateLiveBadge(cfg: {
  enabled?: boolean;
  sourceLang?: string;
  targetLang?: string;
}): void {
  const btn = $('openPopupBtn');
  const pair = $('liveLangPair');
  const enabled = cfg.enabled !== false;
  const src = String(cfg.sourceLang || 'auto').toUpperCase();
  const tgt = String(cfg.targetLang || 'es').toUpperCase();
  btn.classList.toggle('is-disabled', !enabled);
  pair.textContent = enabled ? `${src}→${tgt}` : 'OFF';
}

function setRouteQuery(params: Record<string, string | null>, replace = false): void {
  const url = new URL(window.location.href);
  url.hash = '';
  for (const [k, v] of Object.entries(params)) {
    if (v === null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  const nextHref = url.pathname + (url.search ? url.search : '');
  const curHref = window.location.pathname + window.location.search;
  if (nextHref === curHref) return;
  if (replace) history.replaceState(null, '', nextHref);
  else history.pushState(null, '', nextHref);
}

function syncAutoPageButtonUi(): void {
  const btn = $('autoPageBtn');
  btn.classList.toggle('is-active', isAutoPageEnabled());
}

function syncFlipButtonState(): void {
  const flipBtn = $('flipAllBtn');
  const count = document.querySelectorAll(
    '#readerArticle .ext-trans-container, #readerArticle .ext-trans-fluid-container',
  ).length;
  flipBtn.dataset.empty = count === 0 ? '1' : '0';
  flipBtn.classList.toggle('is-showing-original', count > 0 && !allFacesFlippedBack);
}

function formatReadingTime(wordCount: number): string {
  const words = Math.max(0, wordCount);
  if (words < 120) {
    const formatted = new Intl.NumberFormat('es').format(words);
    return `${formatted} ${words === 1 ? 'palabra' : 'palabras'}`;
  }
  const mins = Math.max(1, Math.round(words / 210));
  return `${mins} min`;
}

function formatRelativeTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 2) return 'Ahora';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ayer';
  if (diffDays < 7) return `Hace ${diffDays} días`;
  return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' }).format(new Date(ts));
}

function renderDocumentIntoStage(
  doc: StoredDocumentRecord,
  opts: { pushHistory?: boolean; preserveScroll?: boolean } = {},
): void {
  if (isAutoPageEnabled()) disableAutoPage();
  syncAutoPageButtonUi();
  revertAllTranslations();
  revokeCurrentZipUrls();
  allFacesFlippedBack = true;

  activeDoc = doc;
  let titleToShow = doc.title;
  let bodyHtml = '';
  let toc: TocItem[] = [];

  if (doc.kind === 'url') {
    bodyHtml =
      activeUrlView === 'html' && doc.sanitizedFullHtml
        ? doc.sanitizedFullHtml
        : (doc.readerHtml ?? '');
    const finalized = finalizeRenderedHtml(bodyHtml, doc.title);
    bodyHtml = finalized.html;
    toc = finalized.toc;
  } else if (doc.kind === 'zip' && doc.zipEntries && doc.zipEntries.length > 0) {
    const chosenEntry =
      doc.zipEntries.find((e) => e.path === doc.activeZipEntryPath) ?? doc.zipEntries[0]!;
    doc.activeZipEntryPath = chosenEntry.path;

    const resolver = createZipAssetUrlResolver(doc.zipAssets ?? []);
    activeZipRevoke = resolver.revokeAll;
    const mapAsset = (ref: string) => resolver.resolve(ref, chosenEntry.path);

    if (chosenEntry.ext === 'md') {
      const rendered = renderMarkdownDocument(chosenEntry.content, {
        fallbackTitle: doc.title || chosenEntry.name,
        resolveAsset: mapAsset,
      });
      titleToShow = rendered.title || doc.title;
      bodyHtml = rendered.html;
      toc = rendered.toc;
    } else if (chosenEntry.ext === 'html') {
      const clean = sanitizeHtmlFragment(chosenEntry.content, { resolveAsset: mapAsset });
      const rendered = finalizeRenderedHtml(clean, doc.title || chosenEntry.name);
      titleToShow = rendered.title;
      bodyHtml = rendered.html;
      toc = rendered.toc;
    } else {
      const rendered = renderPlainTextDocument(chosenEntry.content, doc.title || chosenEntry.name);
      titleToShow = rendered.title;
      bodyHtml = rendered.html;
      toc = rendered.toc;
    }
  } else if (doc.kind === 'md' || doc.kind === 'paste') {
    const rendered = renderMarkdownDocument(doc.rawContent ?? '', {
      fallbackTitle: doc.title,
    });
    titleToShow = doc.title || rendered.title;
    bodyHtml = rendered.html;
    toc = rendered.toc;
  } else if (doc.kind === 'html') {
    const clean = sanitizeHtmlFragment(doc.rawContent ?? '');
    const rendered = finalizeRenderedHtml(clean, doc.title);
    titleToShow = doc.title || rendered.title;
    bodyHtml = rendered.html;
    toc = rendered.toc;
  } else {
    const rendered = renderPlainTextDocument(doc.rawContent ?? '', doc.title);
    titleToShow = doc.title || rendered.title;
    bodyHtml = rendered.html;
    toc = rendered.toc;
  }

  activeToc = toc;

  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = bodyHtml;
  const firstHeading = tempDiv.firstElementChild;
  if (
    firstHeading &&
    firstHeading.tagName === 'H1' &&
    firstHeading.textContent?.replace(/\s+/g, ' ').trim().toLowerCase() ===
      titleToShow.replace(/\s+/g, ' ').trim().toLowerCase()
  ) {
    firstHeading.remove();
    bodyHtml = tempDiv.innerHTML;
  }

  if (opts.pushHistory !== false) {
    if (doc.kind === 'url' && doc.sourceUrl) {
      setRouteQuery({ url: doc.sourceUrl, doc: null, shared_text: null, shared_title: null });
    } else {
      setRouteQuery({ doc: doc.id, url: null, shared_text: null, shared_title: null });
    }
  }

  document.body.dataset.reading = '1';
  delete document.body.dataset.dockHidden;
  $('navHomeLabel').textContent = 'Inicio';
  $('openTypoBtn').classList.remove('is-hidden');
  $('openLibraryBtn').classList.remove('is-hidden');

  document.title = `${titleToShow} · 1409`;
  $('topbarDocTitle').textContent = titleToShow;
  $('topbarDocTitle').title = titleToShow;
  $('readerLeadTitle').textContent = titleToShow;
  $('readerArticle').innerHTML = bodyHtml;

  const metaEl = $('docSourceMeta');
  metaEl.replaceChildren();
  const badge = document.createElement('span');
  badge.className = `kind-badge ${doc.kind === 'zip' || doc.kind === 'url' ? 'kind-badge--pink' : 'kind-badge--blue'}`;
  badge.textContent = doc.kind.toUpperCase();
  metaEl.append(badge);

  const subParts = [doc.subtitle, doc.byline, formatReadingTime(doc.wordCount)].filter(Boolean);
  const sub = document.createElement('span');
  sub.className = 'meta-pill';
  sub.textContent = subParts.join(' · ');
  metaEl.append(sub);

  if (doc.kind === 'url' && doc.sourceUrl) {
    const extLink = document.createElement('a');
    extLink.href = doc.sourceUrl;
    extLink.target = '_blank';
    extLink.rel = 'noopener noreferrer';
    extLink.className = 'reader-source-link';
    extLink.textContent = 'Original ↗';
    metaEl.append(extLink);
  }

  const isUrlDoc = doc.kind === 'url';
  const hasMultiZip = Boolean(doc.kind === 'zip' && doc.zipEntries && doc.zipEntries.length > 1);
  $('readerControlsBar').classList.toggle('is-hidden', !isUrlDoc && !hasMultiZip);

  const urlTabs = $('urlViewTabs');
  urlTabs.classList.toggle('is-hidden', !isUrlDoc);
  for (const tab of urlTabs.querySelectorAll<HTMLButtonElement>('button[data-url-view]')) {
    tab.classList.toggle('is-active', tab.dataset.urlView === activeUrlView);
  }

  const zipWrap = $('zipSelectWrap');
  const zipSelect = $<HTMLSelectElement>('zipEntrySelect');
  if (hasMultiZip && doc.zipEntries) {
    zipWrap.classList.remove('is-hidden');
    zipSelect.replaceChildren();
    for (const entry of doc.zipEntries) {
      const opt = document.createElement('option');
      opt.value = entry.path;
      opt.textContent = entry.path;
      opt.selected = entry.path === doc.activeZipEntryPath;
      zipSelect.append(opt);
    }
  } else {
    zipWrap.classList.add('is-hidden');
  }

  $('openTocBtn').classList.toggle('is-hidden', activeToc.length === 0);
  syncFlipButtonState();

  $('homeHub').classList.add('is-hidden');
  delete $('homeHub').dataset.initialWave;
  $('readerStage').classList.remove('is-hidden');
  $('readerDock').classList.remove('is-hidden');

  if (!opts.preserveScroll) {
    requestAnimationFrame(() => {
      if (doc.scrollProgress > 0.02 && doc.scrollProgress < 0.98) {
        const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
        if (maxScroll > 100) {
          window.scrollTo({
            top: Math.round(maxScroll * doc.scrollProgress),
            behavior: 'instant' as ScrollBehavior,
          });
          return;
        }
      }
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    });
  }
}

function showHomeHub(pushHistory = true): void {
  if (isAutoPageEnabled()) disableAutoPage();
  syncAutoPageButtonUi();
  revertAllTranslations();
  revokeCurrentZipUrls();
  activeDoc = null;
  activeToc = [];

  if (pushHistory) {
    setRouteQuery({ url: null, doc: null, shared_text: null, shared_title: null });
  }

  delete document.body.dataset.reading;
  delete document.body.dataset.dockHidden;
  delete document.body.dataset.scrolled;
  $('navHomeLabel').textContent = 'Lector';
  $('openTypoBtn').classList.add('is-hidden');
  $('openLibraryBtn').classList.add('is-hidden');

  document.title = '1409 · Lector';
  $('topbarDocTitle').textContent = '';
  $('openTocBtn').classList.add('is-hidden');
  $('readerStage').classList.add('is-hidden');
  $('readerDock').classList.add('is-hidden');
  $('homeHub').classList.remove('is-hidden');
  $('readingProgressBar').style.width = '0%';
  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  void refreshHomeLibraryUi();
}

function renderLibraryItemsInto(
  container: HTMLElement,
  items: StoredDocumentSummary[],
  onAfterSelect?: () => void,
): void {
  container.replaceChildren();
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.style.color = 'var(--muted)';
    empty.style.fontSize = '13.5px';
    empty.textContent = 'Tus lecturas recientes aparecerán aquí.';
    container.append(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('article');
    row.className = 'library-item';

    const top = document.createElement('div');
    top.className = 'library-item-top';

    const chip = document.createElement('span');
    chip.className = `kind-badge ${item.kind === 'zip' || item.kind === 'url' ? 'kind-badge--pink' : 'kind-badge--blue'}`;
    chip.textContent = item.kind.toUpperCase();

    const pct = Math.round((item.scrollProgress || 0) * 100);
    const pill = document.createElement('span');
    pill.className = 'meta-pill';
    const pillParts = [formatReadingTime(item.wordCount)];
    if (pct >= 3) pillParts.push(`${pct}%`);
    pill.textContent = pillParts.join(' · ');
    top.append(chip, pill);

    const title = document.createElement('div');
    title.className = 'library-item-title';
    title.textContent = item.title;
    title.title = item.title;

    const bottom = document.createElement('div');
    bottom.className = 'library-item-bottom';

    const relTime = formatRelativeTime(item.updatedAt);
    const info = document.createElement('span');
    info.className = 'library-item-sub';
    info.textContent = [item.subtitle, relTime].filter(Boolean).join(' · ');

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'library-delete-btn';
    delBtn.setAttribute('aria-label', `Eliminar ${item.title}`);
    delBtn.textContent = 'Eliminar';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void deleteDocumentRecord(item.id).then(async () => {
        await refreshHomeLibraryUi();
        if ($('sheetPanel').dataset.open === 'true' && $('sheetTitle').textContent === 'Biblioteca') {
          await openLibrarySheet();
        }
      });
    });

    bottom.append(info, delBtn);

    row.addEventListener('click', () => {
      void getDocumentRecord(item.id).then((full) => {
        if (!full) return;
        onAfterSelect?.();
        activeUrlView = 'reader';
        renderDocumentIntoStage(full);
      });
    });

    row.append(top, title, bottom);

    if (pct >= 2) {
      const bar = document.createElement('div');
      bar.className = 'library-item-progress';
      bar.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('span');
      fill.style.width = `${Math.min(100, pct)}%`;
      bar.append(fill);
      row.append(bar);
    }

    container.append(row);
  }
}

async function refreshHomeLibraryUi(): Promise<void> {
  const items = await listLibrarySummaries();
  const section = $('homeLibrarySection');
  const listEl = $('homeLibraryList');
  section.classList.toggle('is-hidden', items.length === 0);
  if (items.length > 0) {
    $('libraryCountLabel').textContent = `${items.length} ${items.length === 1 ? 'lectura guardada' : 'lecturas guardadas'}`;
    renderLibraryItemsInto(listEl, items.slice(0, 12));
  }
}

// ---------------------------------------------------------------------------
// Gestión de Overlays interrumpibles (data-open + Bottom Sheet 1:1 en móvil)
// ---------------------------------------------------------------------------

let popupPreloaded = false;

function ensurePopupLoaded(): void {
  const iframe = $<HTMLIFrameElement>('popupIframe');
  if (!popupPreloaded) {
    popupPreloaded = true;
    iframe.addEventListener('load', () => {
      broadcastThemeToIframes(readTypoPrefs().theme);
    });
    iframe.src = './popup.html';
  } else {
    broadcastThemeToIframes(readTypoPrefs().theme);
  }
}

function setOverlayState(el: HTMLElement, open: boolean): void {
  el.dataset.open = open ? 'true' : 'false';
  el.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function syncBackdropState(): void {
  const isMobile = window.matchMedia('(max-width: 640px)').matches;
  const anyOpen =
    $('sheetPanel').dataset.open === 'true' ||
    $('popupPopover').dataset.open === 'true' ||
    (isMobile && $('typoPopover').dataset.open === 'true');
  setOverlayState($('overlayBackdrop'), anyOpen);
}

function closeAllOverlays(): void {
  setOverlayState($('popupPopover'), false);
  setOverlayState($('sheetPanel'), false);
  setOverlayState($('typoPopover'), false);
  setOverlayState($('overlayBackdrop'), false);
}

function togglePopupPopover(): void {
  const pop = $('popupPopover');
  const opening = pop.dataset.open !== 'true';
  closeAllOverlays();
  if (opening) {
    dismissTransientBadges();
    ensurePopupLoaded();
    setOverlayState(pop, true);
    syncBackdropState();
  }
}

function toggleTypoPopover(): void {
  const typo = $('typoPopover');
  const opening = typo.dataset.open !== 'true';
  closeAllOverlays();
  if (opening) {
    dismissTransientBadges();
    setOverlayState(typo, true);
    syncBackdropState();
  }
}

function openExtensionSheet(panel: 'vocabulary' | 'options'): void {
  closeAllOverlays();
  dismissTransientBadges();
  const sheet = $('sheetPanel');
  const iframe = $<HTMLIFrameElement>('sheetIframe');
  const body = $('sheetScrollBody');

  sheet.classList.remove('is-narrow');
  sheet.classList.add('is-iframe-mode');
  body.classList.add('is-hidden');
  iframe.classList.remove('is-hidden');

  $('sheetTitle').textContent = panel === 'vocabulary' ? 'Mi vocabulario' : 'Opciones';
  iframe.onload = () => broadcastThemeToIframes(readTypoPrefs().theme);
  iframe.src = panel === 'vocabulary' ? './vocabulary.html' : './options.html';

  setOverlayState(sheet, true);
  syncBackdropState();
}

async function openLibrarySheet(): Promise<void> {
  closeAllOverlays();
  dismissTransientBadges();
  const sheet = $('sheetPanel');
  const iframe = $<HTMLIFrameElement>('sheetIframe');
  const body = $('sheetScrollBody');

  sheet.classList.add('is-narrow');
  sheet.classList.remove('is-iframe-mode');
  iframe.classList.add('is-hidden');
  body.classList.remove('is-hidden');
  $('sheetTitle').textContent = 'Biblioteca';

  const items = await listLibrarySummaries();
  renderLibraryItemsInto(body, items, () => closeAllOverlays());

  setOverlayState(sheet, true);
  syncBackdropState();
}

function openTocSheet(): void {
  if (activeToc.length === 0) return;
  closeAllOverlays();
  dismissTransientBadges();
  const sheet = $('sheetPanel');
  const iframe = $<HTMLIFrameElement>('sheetIframe');
  const body = $('sheetScrollBody');

  sheet.classList.add('is-narrow');
  sheet.classList.remove('is-iframe-mode');
  iframe.classList.add('is-hidden');
  body.classList.remove('is-hidden');
  $('sheetTitle').textContent = 'Índice';

  body.replaceChildren();
  for (const item of activeToc) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `toc-item-btn toc-level-${item.level}`;
    btn.textContent = item.text;
    btn.addEventListener('click', () => {
      closeAllOverlays();
      document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    body.append(btn);
  }

  setOverlayState(sheet, true);
  syncBackdropState();
}

// ---------------------------------------------------------------------------
// Flujos de apertura: URL, ZIP OCR / Archivo local, Texto o Markdown
// ---------------------------------------------------------------------------

async function openExternalUrl(
  rawUrl: string,
  pushHistory = true,
  resetComposerUi?: () => void,
): Promise<void> {
  const statusEl = $('composerStatus');
  const submitBtn = $<HTMLButtonElement>('composerSubmitBtn');
  statusEl.classList.remove('is-error');
  submitBtn.disabled = true;

  try {
    const normalized = normalizeUserUrl(rawUrl);
    const id = createStableIdForUrl(normalized);
    const existing = await getDocumentRecord(id);

    const loaded = await fetchUrlForReader(normalized, (msg) => {
      statusEl.textContent = msg;
    });

    statusEl.textContent = '';
    const now = Date.now();
    const host = new URL(loaded.finalUrl).hostname.replace(/^www\./, '');
    const record: StoredDocumentRecord = {
      id,
      kind: 'url',
      title: loaded.title,
      subtitle: loaded.siteName || host,
      sourceUrl: loaded.finalUrl,
      faviconUrl: loaded.faviconUrl,
      byline: loaded.byline,
      readerHtml: loaded.readerHtml,
      sanitizedFullHtml: loaded.sanitizedFullHtml,
      toc: loaded.toc,
      wordCount: loaded.wordCount,
      scrollProgress: existing?.scrollProgress ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await saveDocumentRecord(record);
    $<HTMLTextAreaElement>('composerInput').value = '';
    resetComposerUi?.();
    activeUrlView = 'reader';
    renderDocumentIntoStage(record, { pushHistory });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    statusEl.classList.add('is-error');
    statusEl.textContent = msg;
    showPageNotice(msg.slice(0, 90));
  } finally {
    submitBtn.disabled = false;
  }
}

async function handleUploadedFile(file: File): Promise<void> {
  const statusEl = $('fileStatus');
  statusEl.classList.remove('is-error');
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') {
    statusEl.classList.add('is-error');
    statusEl.textContent =
      'El OCR directo de PDF se activará al conectar tu API. Por ahora importa el paquete .zip o .md.';
    return;
  }

  try {
    statusEl.textContent = `Importando ${file.name}…`;
    const now = Date.now();
    const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || file.name;

    if (lowerName.endsWith('.zip') || file.type.includes('zip')) {
      const buffer = await file.arrayBuffer();
      const zipPkg = await extractZipBuffer(buffer);
      const firstEntry =
        zipPkg.entries.find((e) => e.path === zipPkg.defaultEntryPath) ?? zipPkg.entries[0]!;
      const previewRender =
        firstEntry.ext === 'md'
          ? renderMarkdownDocument(firstEntry.content, { fallbackTitle: baseTitle })
          : finalizeRenderedHtml(firstEntry.content, baseTitle);

      const subtitleParts = [file.name];
      if (zipPkg.entries.length > 1) subtitleParts.push(`${zipPkg.entries.length} archivos`);
      if (zipPkg.assets.length > 0) {
        subtitleParts.push(
          `${zipPkg.assets.length} ${zipPkg.assets.length === 1 ? 'imagen' : 'imágenes'}`,
        );
      }

      const record: StoredDocumentRecord = {
        id: createNewDocId('zip'),
        kind: 'zip',
        title: previewRender.title || baseTitle,
        subtitle: subtitleParts.join(' · '),
        zipEntries: zipPkg.entries,
        activeZipEntryPath: zipPkg.defaultEntryPath,
        zipAssets: zipPkg.assets,
        toc: previewRender.toc,
        wordCount: previewRender.wordCount,
        scrollProgress: 0,
        createdAt: now,
        updatedAt: now,
      };

      await saveDocumentRecord(record);
      statusEl.textContent = '';
      renderDocumentIntoStage(record);
      return;
    }

    const rawText = await file.text();
    if (!rawText.trim()) {
      throw new Error('El archivo está vacío.');
    }

    let kind: 'md' | 'html' | 'txt' = 'md';
    if (lowerName.endsWith('.html') || lowerName.endsWith('.htm') || file.type === 'text/html') {
      kind = 'html';
    } else if (lowerName.endsWith('.txt')) {
      kind = 'txt';
    }

    const rendered =
      kind === 'md'
        ? renderMarkdownDocument(rawText, { fallbackTitle: baseTitle })
        : kind === 'html'
          ? finalizeRenderedHtml(sanitizeHtmlFragment(rawText), baseTitle)
          : renderPlainTextDocument(rawText, baseTitle);

    const record: StoredDocumentRecord = {
      id: createNewDocId(kind),
      kind,
      title: rendered.title || baseTitle,
      subtitle: file.name,
      rawContent: rawText,
      toc: rendered.toc,
      wordCount: rendered.wordCount,
      scrollProgress: 0,
      createdAt: now,
      updatedAt: now,
    };

    await saveDocumentRecord(record);
    statusEl.textContent = '';
    renderDocumentIntoStage(record);
  } catch (err) {
    statusEl.classList.add('is-error');
    statusEl.textContent = err instanceof Error ? err.message : String(err);
  }
}

async function openComposerInput(
  rawInput: string,
  customTitle?: string,
  resetComposerUi?: () => void,
): Promise<void> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    $<HTMLTextAreaElement>('composerInput').focus();
    return;
  }

  if (!customTitle && isLikelySingleUrlInput(trimmed)) {
    await openExternalUrl(trimmed, true, resetComposerUi);
    return;
  }

  const now = Date.now();
  const hasMarkdownSyntax =
    /^(#{1,6}\s|>\s|[-*+]\s|\d+\.\s|```|\|.+\|)/m.test(trimmed) ||
    /\*\*[^*]+\*\*|\$[^$]+\$/.test(trimmed);
  const firstLine = trimmed
    .split('\n')[0]!
    .replace(/^[#>*-\s]+/, '')
    .trim()
    .slice(0, 80);
  const fallbackTitle = customTitle || firstLine || 'Texto pegado';

  const rendered = hasMarkdownSyntax
    ? renderMarkdownDocument(trimmed, { fallbackTitle })
    : renderPlainTextDocument(trimmed, fallbackTitle);

  const record: StoredDocumentRecord = {
    id: createNewDocId('paste'),
    kind: hasMarkdownSyntax ? 'md' : 'txt',
    title: rendered.title || fallbackTitle,
    subtitle: 'Nota local',
    rawContent: trimmed,
    toc: rendered.toc,
    wordCount: rendered.wordCount,
    scrollProgress: 0,
    createdAt: now,
    updatedAt: now,
  };

  await saveDocumentRecord(record);
  $<HTMLTextAreaElement>('composerInput').value = '';
  resetComposerUi?.();
  renderDocumentIntoStage(record);
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

async function boot(): Promise<void> {
  try {
    if (!localStorage.getItem(FIRST_BOOT_KEY)) {
      localStorage.setItem(FIRST_BOOT_KEY, '1');
      const existing = await browser.storage.local.get('persistPageTranslations');
      if (existing.persistPageTranslations === undefined) {
        await browser.storage.local.set({ persistPageTranslations: true });
      }
    }
  } catch {
    // ignore
  }

  window.__tr1409Host = {
    dispatch: (msg: ExtensionMessage, sender) => handleAction(msg, sender),
    openPanel: (panel) => {
      if (panel === 'popup') togglePopupPopover();
      else openExtensionSheet(panel);
    },
    getSenderMeta: () => ({
      url: window.location.href,
      frameId: 0,
      tab: {
        title: activeDoc?.title || undefined,
        favIconUrl: activeDoc?.faviconUrl || undefined,
      },
    }),
  };

  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    void handleAction(msg as ExtensionMessage, sender as Record<string, unknown>)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  });

  let typoPrefs = readTypoPrefs();
  applyTypoPrefs(typoPrefs);

  const contentSession = new ContentSession();
  await contentSession.start();

  const initialCfg = await browser.storage.local.get(['enabled', 'sourceLang', 'targetLang']);
  updateLiveBadge(initialCfg as { enabled?: boolean; sourceLang?: string; targetLang?: string });

  browser.storage.onChanged.addListener((changes) => {
    if (changes.enabled || changes.sourceLang || changes.targetLang) {
      updateLiveBadge(contentSession.getConfig());
      syncAutoPageButtonUi();
    }
  });

  // Observar mutaciones en #readerArticle para mantener actualizado el botón de voltear
  const articleObserver = new MutationObserver(() => {
    if (activeDoc) syncFlipButtonState();
  });
  articleObserver.observe($('readerArticle'), { childList: true, subtree: true });

  // Control segmentado Palabra | Oración (la pastilla deslizante da confirmación inmediata sin toast redundante)
  const updateDblTapUi = (mode: DoubleTapMode): void => {
    $('dblTapSegmented').dataset.mode = mode;
    $('modeWordBtn').classList.toggle('is-active', mode === 'word');
    $('modeSentenceBtn').classList.toggle('is-active', mode === 'sentence');
  };

  const mobileGestures = installMobileGestures({
    articleEl: $('readerArticle'),
    pillEl: $('selectionPill'),
    getConfig: contentSession.getConfig,
    onDoubleTapModeChange: updateDblTapUi,
  });
  updateDblTapUi(mobileGestures.getDoubleTapMode());

  $('modeWordBtn').addEventListener('click', () => {
    mobileGestures.setDoubleTapMode('word');
  });
  $('modeSentenceBtn').addEventListener('click', () => {
    mobileGestures.setDoubleTapMode('sentence');
  });

  // Gestos físicos 1:1 swipe-to-dismiss en los tres Bottom Sheets móviles
  const isMobileViewport = () => window.matchMedia('(max-width: 640px)').matches;
  const backdropEl = $('overlayBackdrop');

  attachBottomSheetGesture({
    handleEl: $('popupDragHandle'),
    sheetEl: $('popupPopover'),
    backdropEl,
    onDismiss: closeAllOverlays,
    isEnabled: isMobileViewport,
  });
  attachBottomSheetGesture({
    handleEl: $('typoDragHandle'),
    sheetEl: $('typoPopover'),
    backdropEl,
    onDismiss: closeAllOverlays,
    isEnabled: isMobileViewport,
  });
  attachBottomSheetGesture({
    handleEl: $('sheetDragHandle'),
    sheetEl: $('sheetPanel'),
    backdropEl,
    onDismiss: closeAllOverlays,
    isEnabled: isMobileViewport,
  });

  // Bandeja unificada inteligente con auto-grow limpio (sin barra '//' nativa)
  const composerInput = $<HTMLTextAreaElement>('composerInput');
  const modeBadge = $('composerModeBadge');
  const submitBtn = $<HTMLButtonElement>('composerSubmitBtn');
  const submitLabel = $('composerSubmitLabel');
  const clearBtn = $('composerClearBtn');

  const syncComposerIntent = (): void => {
    const val = composerInput.value;
    const hasContent = val.trim().length > 0;

    composerInput.style.height = 'auto';
    composerInput.style.height = `${Math.min(200, Math.max(82, composerInput.scrollHeight))}px`;

    clearBtn.classList.toggle('is-hidden', !hasContent);
    submitBtn.classList.toggle('is-idle', !hasContent);

    if (!hasContent) {
      modeBadge.textContent = 'URL · Markdown · Texto';
      modeBadge.className = 'field-badge';
      submitLabel.textContent = 'Abrir en lector';
      $('composerStatus').textContent = '';
    } else if (isLikelySingleUrlInput(val)) {
      modeBadge.textContent = 'Enlace web';
      modeBadge.className = 'field-badge is-url';
      submitLabel.textContent = 'Abrir URL';
    } else {
      modeBadge.textContent = 'Markdown · Texto';
      modeBadge.className = 'field-badge is-text';
      submitLabel.textContent = 'Leer texto';
    }
  };

  composerInput.addEventListener('input', syncComposerIntent);
  composerInput.addEventListener('keydown', (e) => {
    if (
      e.key === 'Enter' &&
      (e.metaKey || e.ctrlKey || (!e.shiftKey && isLikelySingleUrlInput(composerInput.value)))
    ) {
      e.preventDefault();
      void openComposerInput(composerInput.value, undefined, syncComposerIntent);
    }
  });

  clearBtn.addEventListener('click', () => {
    composerInput.value = '';
    syncComposerIntent();
    composerInput.focus();
  });

  $('composerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    void openComposerInput(composerInput.value, undefined, syncComposerIntent);
  });

  $('composerPasteBtn').addEventListener('click', async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip.trim()) {
        composerInput.value = clip;
        syncComposerIntent();
        if (isLikelySingleUrlInput(clip)) {
          void openExternalUrl(clip.trim(), true, syncComposerIntent);
        }
      }
    } catch {
      composerInput.focus();
    }
  });

  // Barra superior y overlays
  $('navHomeBtn').addEventListener('click', () => {
    closeAllOverlays();
    syncComposerIntent();
    showHomeHub(true);
  });
  $('openLibraryBtn').addEventListener('click', () => void openLibrarySheet());
  $('openTocBtn').addEventListener('click', openTocSheet);
  $('openVocabBtn').addEventListener('click', () => openExtensionSheet('vocabulary'));
  $('openPopupBtn').addEventListener('click', togglePopupPopover);
  $('openTypoBtn').addEventListener('click', toggleTypoPopover);
  $('closeSheetBtn').addEventListener('click', closeAllOverlays);
  backdropEl.addEventListener('click', closeAllOverlays);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const anyOpen =
        $('popupPopover').dataset.open === 'true' ||
        $('sheetPanel').dataset.open === 'true' ||
        $('typoPopover').dataset.open === 'true';
      if (anyOpen) closeAllOverlays();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    const typo = $('typoPopover');
    if (
      !isMobileViewport() &&
      typo.dataset.open === 'true' &&
      !(e.target as Element | null)?.closest('#typoPopover, #openTypoBtn')
    ) {
      setOverlayState(typo, false);
    }
  });

  // Controles de tipografía y papel (Aa)
  $('themeSeg').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-theme-val]');
    const val = btn?.dataset.themeVal as TypoPrefs['theme'] | undefined;
    if (!val) return;
    typoPrefs = { ...typoPrefs, theme: val };
    applyTypoPrefs(typoPrefs);
  });
  $('fontFamSeg').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-font-val]');
    const val = btn?.dataset.fontVal as TypoPrefs['fontFamily'] | undefined;
    if (!val) return;
    typoPrefs = { ...typoPrefs, fontFamily: val };
    applyTypoPrefs(typoPrefs);
  });
  $('widthSeg').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-width-val]');
    const val = btn?.dataset.widthVal as TypoPrefs['width'] | undefined;
    if (!val) return;
    typoPrefs = { ...typoPrefs, width: val };
    applyTypoPrefs(typoPrefs);
  });
  $('fontDecBtn').addEventListener('click', () => {
    typoPrefs = { ...typoPrefs, fontSize: Math.max(14, typoPrefs.fontSize - 1) };
    applyTypoPrefs(typoPrefs);
  });
  $('fontIncBtn').addEventListener('click', () => {
    typoPrefs = { ...typoPrefs, fontSize: Math.min(28, typoPrefs.fontSize + 1) };
    applyTypoPrefs(typoPrefs);
  });

  // Autopilot Página y Flip global
  $('autoPageBtn').addEventListener('click', () => {
    const cfg = contentSession.getConfig();
    if (!cfg.enabled) {
      showPageNotice('Activa 1409 desde el botón superior');
      return;
    }
    if (isAutoPageEnabled()) {
      if (isPageRunActive()) return;
      disableAutoPage();
      syncAutoPageButtonUi();
      showPageNotice('Autopilot desactivado');
      return;
    }
    enableAutoPage(contentSession.getConfig);
    syncAutoPageButtonUi();
    void doTranslatePage(contentSession.getConfig(), {
      spans: true,
      finishLabel: '✓ Página traducida',
    });
  });

  $('flipAllBtn').addEventListener('click', () => {
    const count = document.querySelectorAll(
      '#readerArticle .ext-trans-container, #readerArticle .ext-trans-fluid-container',
    ).length;
    if (count === 0) {
      showPageNotice('Aún no hay traducciones en esta lectura');
      return;
    }
    allFacesFlippedBack = !allFacesFlippedBack;
    setAllContainersFace(allFacesFlippedBack ? 'back' : 'front');
    syncFlipButtonState();
    showPageNotice(allFacesFlippedBack ? 'Mostrando traducciones' : 'Mostrando originales');
  });

  $('urlViewTabs').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-url-view]');
    if (!btn || !activeDoc || activeDoc.kind !== 'url') return;
    const nextView = btn.dataset.urlView === 'html' ? 'html' : 'reader';
    if (nextView === activeUrlView) return;
    activeUrlView = nextView;
    renderDocumentIntoStage(activeDoc, { pushHistory: false, preserveScroll: false });
  });

  $<HTMLSelectElement>('zipEntrySelect').addEventListener('change', (e) => {
    const nextPath = (e.target as HTMLSelectElement).value;
    if (!activeDoc || activeDoc.kind !== 'zip') return;
    activeDoc.activeZipEntryPath = nextPath;
    void saveDocumentRecord(activeDoc);
    renderDocumentIntoStage(activeDoc, { pushHistory: false, preserveScroll: false });
  });

  // Enlaces dentro de un artículo abren dentro del mismo lector 1409
  $('readerArticle').addEventListener('click', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('.ext-trans-container, .ext-trans-fluid-container, .ext-trans-loading')) {
      return;
    }
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    const rawHref = anchor.getAttribute('href') ?? '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:')) return;

    try {
      const resolved = new URL(anchor.href, window.location.href);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        e.preventDefault();
        showPageNotice('Abriendo enlace en el lector…');
        void openExternalUrl(resolved.href, true, syncComposerIntent);
      }
    } catch {
      // ignore
    }
  });

  $('copyBookmarkletBtn').addEventListener('click', async () => {
    const baseHref = window.location.origin + window.location.pathname;
    const bookmarklet = `javascript:void(location.href='${baseHref}?url='+encodeURIComponent(location.href))`;
    try {
      await navigator.clipboard.writeText(bookmarklet);
      showPageNotice('✓ Atajo copiado — guárdalo como marcador en Safari');
    } catch {
      prompt('Copia este atajo y guárdalo como marcador en Safari:', bookmarklet);
    }
  });

  const fileInput = $<HTMLInputElement>('fileInput');
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (f) void handleUploadedFile(f);
    fileInput.value = '';
  });

  const dropzone = $('fileDropzone');
  for (const evt of ['dragenter', 'dragover'] as const) {
    window.addEventListener(evt, (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
      }
    });
  }
  window.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  window.addEventListener('drop', (e) => {
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      e.preventDefault();
      void handleUploadedFile(file);
    }
  });

  $('loadDemoBtn').addEventListener('click', () => {
    void openComposerInput(DEMO_MARKDOWN, 'Reading Without Borders · Guía 1409', syncComposerIntent);
  });

  $('clearLibraryHomeBtn').addEventListener('click', () => {
    if (confirm('¿Vaciar las lecturas recientes de este navegador?')) {
      void clearAllDocuments().then(refreshHomeLibraryUi);
    }
  });

  // Mensajes desde popup.html / vocabulary.html / options.html
  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; height?: number; url?: string } | null;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'tr1409:popup-height' && typeof data.height === 'number') {
      const iframe = $<HTMLIFrameElement>('popupIframe');
      const maxH = Math.round(window.innerHeight * 0.84) - 22;
      const clamped = Math.max(300, Math.min(maxH, data.height));
      iframe.style.height = `${clamped}px`;
    } else if (data.type === 'tr1409:navigate-source' && typeof data.url === 'string') {
      closeAllOverlays();
      void openRouteFromHref(data.url, true);
    }
  });

  // Progreso de scroll + borde dinámico de topbar + repliegue suave del dock al bajar leyendo
  let lastScrollY = window.scrollY;
  window.addEventListener(
    'scroll',
    () => {
      const y = Math.max(0, window.scrollY);
      if (y > 8) document.body.dataset.scrolled = '1';
      else delete document.body.dataset.scrolled;

      if (!activeDoc) {
        lastScrollY = y;
        return;
      }

      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      const progress = maxScroll > 40 ? Math.max(0, Math.min(1, y / maxScroll)) : 0;
      $('readingProgressBar').style.width = `${Math.round(progress * 100)}%`;

      const dy = y - lastScrollY;
      const nearBottom = maxScroll - y < 72;
      if (y < 64 || nearBottom || dy < -7) {
        delete document.body.dataset.dockHidden;
      } else if (dy > 14 && y > 96) {
        document.body.dataset.dockHidden = '1';
      }
      lastScrollY = y;

      if (scrollSaveTimer !== undefined) clearTimeout(scrollSaveTimer);
      const docId = activeDoc.id;
      scrollSaveTimer = setTimeout(() => {
        void updateScrollProgress(docId, progress);
      }, 500);
    },
    { passive: true },
  );

  // Enrutamiento inicial (?url=..., ?doc=..., shared_text) y botón Atrás
  const openRouteFromHref = async (href: string, pushHistory: boolean): Promise<boolean> => {
    try {
      const parsed = new URL(href, window.location.href);
      if (parsed.origin !== window.location.origin) {
        await openExternalUrl(parsed.href, pushHistory, syncComposerIntent);
        return true;
      }
      const qUrl = parsed.searchParams.get('url');
      const qDoc = parsed.searchParams.get('doc');
      const sharedText = parsed.searchParams.get('shared_text');
      const sharedTitle = parsed.searchParams.get('shared_title') ?? undefined;

      if (qUrl) {
        composerInput.value = qUrl;
        syncComposerIntent();
        await openExternalUrl(qUrl, pushHistory, syncComposerIntent);
        return true;
      }
      if (qDoc) {
        const stored = await getDocumentRecord(qDoc);
        if (stored) {
          renderDocumentIntoStage(stored, { pushHistory });
          return true;
        }
      }
      if (sharedText) {
        const urlInShared = /https?:\/\/\S+/i.exec(sharedText)?.[0];
        if (urlInShared && sharedText.trim() === urlInShared) {
          await openExternalUrl(urlInShared, pushHistory, syncComposerIntent);
        } else {
          await openComposerInput(sharedText, sharedTitle, syncComposerIntent);
        }
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  };

  window.addEventListener('popstate', () => {
    void openRouteFromHref(window.location.href, false).then((handled) => {
      if (!handled) showHomeHub(false);
    });
  });

  const handledInitial = await openRouteFromHref(window.location.href, false);
  if (!handledInitial) {
    $('homeHub').dataset.initialWave = '1';
    await refreshHomeLibraryUi();
  }

  setTimeout(ensurePopupLoaded, 450);
}

void boot();
