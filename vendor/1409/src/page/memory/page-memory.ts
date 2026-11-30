import { browser } from 'wxt/browser';

import { CONTAINER_SELECTOR, PAGE_BADGE_CLASS } from '~/core/config';
import type { AppConfig } from '~/core/domain';
import { SPACELESS_SCRIPT_RE } from '~/core/languages';
import {
  PAGE_MEMORY_CONTEXT_CHARS,
  PAGE_MEMORY_KEY,
  canonicalPageUrl,
  normalizeAnchorContext,
  type SavedPageRecord,
  type SavedTranslationItem,
} from '~/core/page-memory';
import { historyWebUrl } from '~/services/history-source';

import { trackInjection } from '~/page/resilience/self-healing';
import {
  beginBatchInjection,
  endBatchInjection,
  injectRestoredTranslation,
  touchLastUserAction,
} from '~/page/view/containers';
import { blockTags, getBlockParent, isHiddenByAncestor, rescueRootFor } from '~/page/view/dom-utils';
import { isPreservedHostNode } from '~/page/view/host-preserve';
import { findOpenShadowRoots } from '~/page/view/roots';

/**
 * Memoria persistente de traducciones por página (opt-in en Opciones).
 * Captura palabras y oraciones traducidas de forma interactiva con su anclaje
 * contextual y las restaura automáticamente al reabrir la misma URL, sin
 * re-llamar a los motores ni duplicar el historial.
 */

const SKIP_TAG_SELECTOR = 'script, style, noscript, template, iframe, object, svg, select, input, textarea';
const SKIP_CONTEXT_SELECTOR = `${CONTAINER_SELECTOR}, .ext-trans-loading, .${PAGE_BADGE_CLASS}, [data-ct-focus], [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [data-ct-keep-original]`;
const OWN_SELECTOR = `${CONTAINER_SELECTOR}, .ext-trans-loading, .${PAGE_BADGE_CLASS}`;
const WORD_CHAR_UNICODE = /[\p{L}\p{M}\p{Nd}]/u;

const RESTORE_OBSERVER_DEBOUNCE_MS = 300;
const RESTORE_HYDRATION_DELAYS_MS = [800, 2500] as const;
const RESTORE_OBSERVER_MAX_MS = 15000;

function isInsideFocus(node: Node | null): boolean {
  const el = node instanceof Element ? node : node?.parentElement;
  return !!el?.closest('[data-ct-focus]');
}

function isWordBoundary(text: string, idx: number, len: number): boolean {
  const before = idx > 0 ? (text[idx - 1] ?? '') : '';
  const after = text[idx + len] ?? '';
  return !WORD_CHAR_UNICODE.test(before) && !WORD_CHAR_UNICODE.test(after);
}

function normalizeWithOffsets(text: string): {
  normText: string;
  rawStarts: number[];
  rawEnds: number[];
} {
  let normText = '';
  const rawStarts: number[] = [];
  const rawEnds: number[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === '\u00AD') {
      i++;
      continue;
    }
    if (/[\s\u00A0]/.test(ch)) {
      const runStart = i;
      while (i < text.length && (/[\s\u00A0]/.test(text.charAt(i)) || text.charAt(i) === '\u00AD')) {
        i++;
      }
      if (normText.length > 0 && normText[normText.length - 1] === ' ') {
        rawEnds[rawEnds.length - 1] = i;
      } else {
        normText += ' ';
        rawStarts.push(runStart);
        rawEnds.push(i);
      }
      continue;
    }
    normText += ch;
    rawStarts.push(i);
    rawEnds.push(i + 1);
    i++;
  }

  return { normText, rawStarts, rawEnds };
}

function findRangeMatchesInText(
  fullText: string,
  needle: string,
  kind: 'word' | 'phrase',
): Array<{ start: number; end: number }> {
  if (!needle) return [];
  const wholeWord = kind === 'word' && !SPACELESS_SCRIPT_RE.test(needle);
  const exact: Array<{ start: number; end: number }> = [];
  let idx = fullText.indexOf(needle);
  while (idx >= 0) {
    if (!wholeWord || isWordBoundary(fullText, idx, needle.length)) {
      exact.push({ start: idx, end: idx + needle.length });
    }
    idx = fullText.indexOf(needle, idx + 1);
  }
  if (exact.length > 0) return exact;

  const normNeedle = needle.replace(/\u00AD/g, '').replace(/[\s\u00A0]+/g, ' ').trim();
  if (!normNeedle) return [];

  const { normText, rawStarts, rawEnds } = normalizeWithOffsets(fullText);
  const out: Array<{ start: number; end: number }> = [];
  let nIdx = normText.indexOf(normNeedle);
  while (nIdx >= 0) {
    if (!wholeWord || isWordBoundary(normText, nIdx, normNeedle.length)) {
      const start = rawStarts[nIdx];
      const end = rawEnds[nIdx + normNeedle.length - 1];
      if (start !== undefined && end !== undefined) {
        out.push({ start, end });
      }
    }
    nIdx = normText.indexOf(normNeedle, nIdx + 1);
  }
  return out;
}

function nextAncestor(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

function isDisplayHidden(el: Element, cache: Map<Element, boolean>): boolean {
  let cur: Element | null = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    let baseHidden = cache.get(cur);
    if (baseHidden === undefined) {
      baseHidden = window.getComputedStyle(cur).display === 'none' || cur.hasAttribute('hidden');
      cache.set(cur, baseHidden);
    }
    if (baseHidden) return true;
    if (cur.tagName === 'DETAILS' && !(cur as HTMLDetailsElement).open) {
      const summary = el.closest('summary');
      if (!summary || summary.parentElement !== cur) return true;
    }
    cur = nextAncestor(cur);
  }
  return false;
}

function getBlockAncestor(el: Element, displayCache: Map<Element, boolean>): Element {
  let cur: Element | null = el;
  while (cur && cur !== document.body) {
    if (blockTags.has(cur.tagName)) return cur;
    let isBlock = displayCache.get(cur);
    if (isBlock === undefined) {
      const d = window.getComputedStyle(cur).display;
      isBlock = ['block', 'flex', 'grid', 'table', 'list-item'].includes(d);
      displayCache.set(cur, isBlock);
    }
    if (isBlock) return cur;
    cur = nextAncestor(cur);
  }
  return document.body;
}

interface CleanBlockSnapshot {
  text: string;
  targetStart: number;
  nodeStarts: Map<Text, number>;
}

/**
 * Lee el texto LIMPIO de un bloque (sustituyendo cualquier contenedor nuestro
 * por su `dataset.originalText` e ignorando nodos ocultos o ajenos al
 * contenido) y mapea opcionalmente la posición del contenedor objetivo o de
 * cada text node vivo dentro de ese texto limpio.
 */
function readCleanBlock(root: Node, targetContainer?: HTMLElement, targetOriginal?: string): CleanBlockSnapshot {
  const doc = root.ownerDocument ?? document;
  const nodeStarts = new Map<Text, number>();
  let text = '';
  let targetStart = -1;
  if (root instanceof Element && isHiddenByAncestor(root)) {
    return { text, targetStart, nodeStarts };
  }

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        if (
          el.matches(SKIP_TAG_SELECTOR) ||
          el.matches('[data-ct-focus], .ext-trans-loading') ||
          el.classList.contains(PAGE_BADGE_CLASS) ||
          window.getComputedStyle(el).display === 'none' ||
          el.hasAttribute('hidden')
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        if (el.matches(CONTAINER_SELECTOR)) return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      }
      const parent = (node as Text).parentElement;
      if (!parent || parent.closest(CONTAINER_SELECTOR)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el === targetContainer) {
        targetStart = text.length;
        text += targetOriginal ?? el.dataset.originalText ?? '';
      } else {
        text += el.dataset.originalText ?? '';
      }
      continue;
    }
    const tn = node as Text;
    nodeStarts.set(tn, text.length);
    text += tn.data;
  }

  return { text, targetStart, nodeStarts };
}

/**
 * Texto limpio del documento entero (body + shadow roots abiertos), con
 * mapeo de inicio para un contenedor o text node dado para calcular el índice
 * de ocurrencia invariante.
 */
function readCleanDocument(target?: Node): { text: string; targetStart: number; nodeStarts: Map<Text, number> } {
  const roots: Node[] = [];
  if (document.body) roots.push(document.body);
  roots.push(...findOpenShadowRoots());

  let text = '';
  let targetStart = -1;
  const nodeStarts = new Map<Text, number>();

  for (const root of roots) {
    const snap = readCleanBlock(
      root,
      target instanceof HTMLElement ? target : undefined,
      target instanceof HTMLElement ? target.dataset.originalText : undefined,
    );
    const base = text.length;
    if (snap.targetStart >= 0 && targetStart < 0) {
      targetStart = base + snap.targetStart;
    }
    for (const [tn, off] of snap.nodeStarts) {
      nodeStarts.set(tn, base + off);
    }
    text += snap.text + '\n';
  }

  return { text, targetStart, nodeStarts };
}

function countOccurrencesBefore(
  cleanText: string,
  needle: string,
  kind: 'word' | 'phrase',
  limitOffset: number,
): number {
  if (limitOffset < 0) return 0;
  let count = 0;
  for (const match of findRangeMatchesInText(cleanText, needle, kind)) {
    if (match.start < limitOffset) count++;
    else break;
  }
  return count;
}

/**
 * Registra en almacenamiento la traducción recién asentada si el usuario activó
 * la memoria por página. Jamás bloquea la UI ni falla si la extensión se recargó.
 */
export async function rememberContainerTranslation(
  container: HTMLElement,
  kind: 'word' | 'phrase',
  config: AppConfig,
): Promise<void> {
  if (!config.enabled || !config.persistPageTranslations) return;
  if (!container.isConnected || isInsideFocus(container)) return;

  const url = canonicalPageUrl(window.location.href);
  if (!url) return;

  const original = container.dataset.originalText ?? '';
  const translated = container.dataset.translatedText ?? '';
  if (!original.trim() || !translated.trim()) return;

  const blockRoot = getBlockParent(container);
  const blockSnap = readCleanBlock(blockRoot, container, original);
  const charOffset = blockSnap.targetStart >= 0 ? blockSnap.targetStart : 0;
  const prefix =
    blockSnap.targetStart >= 0
      ? normalizeAnchorContext(blockSnap.text.slice(0, charOffset)).slice(-PAGE_MEMORY_CONTEXT_CHARS)
      : '';
  const suffix =
    blockSnap.targetStart >= 0
      ? normalizeAnchorContext(blockSnap.text.slice(charOffset + original.length)).slice(0, PAGE_MEMORY_CONTEXT_CHARS)
      : '';
  const blockTag = blockRoot instanceof Element ? blockRoot.tagName.toUpperCase() : 'BODY';

  const docSnap = readCleanDocument(container);
  const occurrence =
    docSnap.targetStart >= 0
      ? countOccurrencesBefore(docSnap.text, original, kind, docSnap.targetStart)
      : 0;

  const id = container.dataset.ctMemoryId || crypto.randomUUID();
  container.dataset.ctMemoryId = id;

  const faviconUrl = historyWebUrl(
    document.querySelector<HTMLLinkElement>('link[rel~="icon" i]')?.href,
  );

  const item: SavedTranslationItem = {
    id,
    kind,
    original,
    translated,
    prefix,
    suffix,
    blockTag,
    occurrence,
    sourceLang: config.sourceLang,
    targetLang: config.targetLang,
    updatedAt: Date.now(),
  };

  try {
    await browser.runtime.sendMessage({
      action: 'page-memory-save',
      payload: {
        url,
        title: document.title || url,
        ...(faviconUrl ? { faviconUrl } : {}),
        item,
      },
    });
  } catch {
    // Silencioso: si el worker se reinició, la traducción sigue viva en página.
  }
}

/** Elimina del almacenamiento la traducción si el usuario la revirtió o re-tradujo. */
export async function forgetContainerTranslation(container: HTMLElement): Promise<void> {
  const itemId = container.dataset.ctMemoryId;
  if (!itemId) return;
  delete container.dataset.ctMemoryId;
  const url = canonicalPageUrl(window.location.href);
  if (!url) return;
  try {
    await browser.runtime.sendMessage({
      action: 'page-memory-remove-item',
      payload: { url, itemId },
    });
  } catch {
    // Silencioso
  }
}

interface CandidateGroup {
  block: Element;
  anchor: Element | null;
  nodes: Text[];
}

function collectUntranslatedGroups(): CandidateGroup[] {
  if (!document.body) return [];
  const roots: Node[] = [document.body, ...findOpenShadowRoots()];
  const caches = {
    visibility: new Map<Element, boolean>(),
    display: new Map<Element, boolean>(),
  };
  const groups: CandidateGroup[] = [];

  for (const root of roots) {
    const iter = document.createNodeIterator(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return (node as Element).tagName === 'BR'
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    let cur: CandidateGroup | null = null;
    const flush = (): void => {
      if (cur && cur.nodes.some((n) => n.data.trim() !== '')) groups.push(cur);
      cur = null;
    };

    let node: Node | null;
    while ((node = iter.nextNode())) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        flush();
        continue;
      }
      const tn = node as Text;
      const parent = tn.parentElement;
      if (!parent) {
        flush();
        continue;
      }
      if (
        parent.closest(SKIP_TAG_SELECTOR) ||
        parent.closest(SKIP_CONTEXT_SELECTOR) ||
        isPreservedHostNode(tn)
      ) {
        flush();
        continue;
      }
      if (isDisplayHidden(parent, caches.visibility)) {
        continue;
      }
      const block = getBlockAncestor(parent, caches.display);
      const anchor = parent.closest('a[href]');
      if (!cur || cur.block !== block || cur.anchor !== anchor) {
        flush();
        cur = { block, anchor, nodes: [] };
      }
      cur.nodes.push(tn);
    }
    flush();
  }

  return groups;
}

function buildGroupRange(nodes: Text[], start: number, end: number): Range | null {
  let pos = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;

  for (const node of nodes) {
    const len = node.data.length;
    if (!startNode && start >= pos && start < pos + len) {
      startNode = node;
      startOffset = start - pos;
    }
    if (!endNode && end > pos && end <= pos + len) {
      endNode = node;
      endOffset = end - pos;
      break;
    }
    pos += len;
  }
  if (!startNode || !endNode) return null;

  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

function mapGroupOffsetToNode(
  nodes: Text[],
  offset: number,
): { node: Text; localOffset: number } | null {
  let pos = 0;
  for (const node of nodes) {
    const len = node.data.length;
    if (offset >= pos && offset < pos + len) {
      return { node, localOffset: offset - pos };
    }
    pos += len;
  }
  return null;
}

function scoreCandidate(
  item: SavedTranslationItem,
  beforeCtx: string,
  afterCtx: string,
  blockTag: string,
): number {
  let score = 0;
  if (item.prefix) {
    if (beforeCtx === item.prefix) score += 6;
    else if (item.prefix.length >= 6 && beforeCtx.endsWith(item.prefix.slice(-12))) score += 3;
  } else if (beforeCtx === '') {
    score += 3;
  }

  if (item.suffix) {
    if (afterCtx === item.suffix) score += 6;
    else if (item.suffix.length >= 6 && afterCtx.startsWith(item.suffix.slice(0, 12))) score += 3;
  } else if (afterCtx === '') {
    score += 3;
  }

  if (blockTag === item.blockTag) score += 1;
  return score;
}

/**
 * Localiza y restaura en el DOM vivo los ítems guardados para esta URL.
 * Devuelve los ítems que todavía no aparecieron en el DOM (p. ej. contenido
 * diferido en SPAs) para que el observer acotado pueda completarlos luego.
 */
export function locateAndRestoreItems(items: SavedTranslationItem[]): SavedTranslationItem[] {
  if (!document.body || items.length === 0) return items;

  // Oraciones/textos más largos primero para preservar límites de frases antes que palabras sueltas.
  const ordered = [...items].sort((a, b) => b.original.length - a.original.length);
  const pending: SavedTranslationItem[] = [];

  touchLastUserAction();
  beginBatchInjection();
  try {
    let groups: CandidateGroup[] | null = null;
    for (const item of ordered) {
      if (!groups) groups = collectUntranslatedGroups();
      if (groups.length === 0) {
        pending.push(item);
        continue;
      }

      const candidates: Array<{
        group: CandidateGroup;
        start: number;
        end: number;
        range: Range;
      }> = [];

      for (const group of groups) {
        const groupText = group.nodes.map((n) => n.data).join('');
        for (const match of findRangeMatchesInText(groupText, item.original, item.kind)) {
          const range = buildGroupRange(group.nodes, match.start, match.end);
          if (range) {
            candidates.push({ group, start: match.start, end: match.end, range });
          }
        }
      }

      if (candidates.length === 0) {
        pending.push(item);
        continue;
      }

      let bestRange = candidates[0]!.range;
      let bestBlock = candidates[0]!.group.block;
      const docSnap = readCleanDocument();
      const blockCache = new Map<Element, CleanBlockSnapshot>();
      let bestScore = -1;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const cand of candidates) {
        let blockSnap = blockCache.get(cand.group.block);
        if (!blockSnap) {
          blockSnap = readCleanBlock(cand.group.block);
          blockCache.set(cand.group.block, blockSnap);
        }
        const blockTag = cand.group.block.tagName.toUpperCase();

        const startPos = mapGroupOffsetToNode(cand.group.nodes, cand.start);
        const endPos =
          cand.end > cand.start
            ? mapGroupOffsetToNode(cand.group.nodes, cand.end - 1)
            : null;
        const blockNodeStart = startPos ? blockSnap.nodeStarts.get(startPos.node) : undefined;
        const cleanBlockStart =
          blockNodeStart !== undefined && startPos ? blockNodeStart + startPos.localOffset : -1;
        const blockNodeEnd = endPos ? blockSnap.nodeStarts.get(endPos.node) : undefined;
        const cleanBlockEnd =
          blockNodeEnd !== undefined && endPos
            ? blockNodeEnd + endPos.localOffset + 1
            : cleanBlockStart >= 0
              ? cleanBlockStart + item.original.length
              : -1;

        const beforeCtx =
          cleanBlockStart >= 0
            ? normalizeAnchorContext(blockSnap.text.slice(0, cleanBlockStart)).slice(
                -PAGE_MEMORY_CONTEXT_CHARS,
              )
            : '';
        const afterCtx =
          cleanBlockEnd >= 0
            ? normalizeAnchorContext(blockSnap.text.slice(cleanBlockEnd)).slice(
                0,
                PAGE_MEMORY_CONTEXT_CHARS,
              )
            : '';

        const docNodeStart = startPos ? docSnap.nodeStarts.get(startPos.node) : undefined;
        const cleanDocOffset =
          docNodeStart !== undefined && startPos ? docNodeStart + startPos.localOffset : -1;
        const cleanOcc =
          cleanDocOffset >= 0
            ? countOccurrencesBefore(docSnap.text, item.original, item.kind, cleanDocOffset)
            : 0;

        const score = scoreCandidate(item, beforeCtx, afterCtx, blockTag);
        const distance = Math.abs(cleanOcc - item.occurrence);

        if (score > bestScore || (score === bestScore && distance < bestDistance)) {
          bestScore = score;
          bestDistance = distance;
          bestRange = cand.range;
          bestBlock = cand.group.block;
        }
      }

      // Nunca inyectar a ciegas sobre OTRA ocurrencia de la misma palabra si el
      // contexto guardado (prefix/suffix) no coincide con el candidato libre.
      const hasAnchorContext = Boolean(item.prefix || item.suffix);
      if (hasAnchorContext && bestScore < 3) {
        pending.push(item);
        continue;
      }

      try {
        const injected = injectRestoredTranslation(
          bestRange,
          item.original,
          item.translated,
          item.kind,
        );
        injected.dataset.ctMemoryId = item.id;
        trackInjection(injected, bestBlock, rescueRootFor(bestBlock));
        groups = null;
      } catch {
        pending.push(item);
      }
    }
  } finally {
    endBatchInjection();
  }

  return pending;
}

function isOwnMutation(mutations: MutationRecord[]): boolean {
  for (const m of mutations) {
    const el = m.target.nodeType === Node.ELEMENT_NODE ? (m.target as Element) : m.target.parentElement;
    if (!el?.closest(OWN_SELECTOR)) return false;
  }
  return true;
}

/** Controlador de ciclo de vida de memoria por página para ContentSession. */
export class PageMemoryController {
  private observer: MutationObserver | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private maxTimer: ReturnType<typeof setTimeout> | undefined;
  private navTimer: ReturnType<typeof setTimeout> | undefined;
  private hydrationTimers: Array<ReturnType<typeof setTimeout>> = [];
  private readyListeners: Array<{ target: EventTarget; event: string; fn: () => void }> = [];
  private targetItems: SavedTranslationItem[] = [];
  private revertedIds = new Set<string>();
  private runSeq = 0;

  markReverted(id: string): void {
    if (id) this.revertedIds.add(id);
  }

  private async loadRecordForUrl(url: string): Promise<SavedPageRecord | null> {
    try {
      const res = (await browser.runtime.sendMessage({
        action: 'page-memory-get',
        payload: { url },
      })) as SavedPageRecord | null | undefined;
      if (res !== undefined) return res;
    } catch {
      // Service worker en arranque frío: intentamos lectura directa desde storage local.
    }

    try {
      const raw = await browser.storage.local.get(PAGE_MEMORY_KEY);
      const list = raw?.[PAGE_MEMORY_KEY];
      if (!Array.isArray(list)) return null;
      return (list as SavedPageRecord[]).find((r) => r && r.url === url) ?? null;
    } catch {
      return null;
    }
  }

  private reconcile(): void {
    if (!document.body || this.targetItems.length === 0) return;

    const connectedIds = new Set<string>();
    const scanRoot = (root: Document | ShadowRoot): void => {
      for (const el of root.querySelectorAll<HTMLElement>('[data-ct-memory-id]')) {
        const id = el.dataset.ctMemoryId;
        if (id) connectedIds.add(id);
      }
    };
    scanRoot(document);
    for (const sr of findOpenShadowRoots()) scanRoot(sr);

    const missing = this.targetItems.filter(
      (item) => !this.revertedIds.has(item.id) && !connectedIds.has(item.id),
    );
    if (missing.length > 0) {
      locateAndRestoreItems(missing);
    }

    if (this.targetItems.every((item) => this.revertedIds.has(item.id))) {
      this.stopObservation();
    }
  }

  async restoreForCurrentUrl(config: AppConfig): Promise<void> {
    const seq = ++this.runSeq;
    this.stopObservation();
    this.revertedIds.clear();

    const url = canonicalPageUrl(window.location.href);
    if (!config.enabled || !config.persistPageTranslations || !url) return;

    const record = await this.loadRecordForUrl(url);

    if (seq !== this.runSeq) return;
    if (canonicalPageUrl(window.location.href) !== url) return;
    if (!record || !Array.isArray(record.items) || record.items.length === 0) return;

    this.targetItems = [...record.items];
    this.reconcile();
    if (this.targetItems.some((item) => !this.revertedIds.has(item.id))) {
      this.startObservation();
    }
  }

  onNavigate(getConfig: () => AppConfig): void {
    this.runSeq++;
    this.stopObservation();
    if (this.navTimer !== undefined) {
      clearTimeout(this.navTimer);
      this.navTimer = undefined;
    }
    this.navTimer = setTimeout(() => {
      this.navTimer = undefined;
      const cfg = getConfig();
      if (cfg.enabled && cfg.persistPageTranslations) {
        void this.restoreForCurrentUrl(cfg);
      }
    }, 60);
  }

  stop(): void {
    this.runSeq++;
    if (this.navTimer !== undefined) {
      clearTimeout(this.navTimer);
      this.navTimer = undefined;
    }
    this.stopObservation();
  }

  private stopObservation(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.targetItems = [];
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    if (this.maxTimer !== undefined) {
      clearTimeout(this.maxTimer);
      this.maxTimer = undefined;
    }
    for (const t of this.hydrationTimers) clearTimeout(t);
    this.hydrationTimers = [];
    for (const { target, event, fn } of this.readyListeners) {
      target.removeEventListener(event, fn);
    }
    this.readyListeners = [];
  }

  private startObservation(): void {
    if (!this.observer && document.body) {
      const obs = new MutationObserver((mutations) => {
        if (this.targetItems.length === 0 || isOwnMutation(mutations)) return;
        if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
          this.retryTimer = undefined;
          this.reconcile();
        }, RESTORE_OBSERVER_DEBOUNCE_MS);
      });

      const opts: MutationObserverInit = { childList: true, subtree: true, characterData: true };
      obs.observe(document.body, opts);
      for (const root of findOpenShadowRoots()) obs.observe(root, opts);
      this.observer = obs;
    }

    if (this.hydrationTimers.length === 0) {
      for (const delay of RESTORE_HYDRATION_DELAYS_MS) {
        this.hydrationTimers.push(
          setTimeout(() => {
            this.reconcile();
          }, delay),
        );
      }
    }

    if (this.readyListeners.length === 0) {
      const attachReady = (target: EventTarget, event: string): void => {
        const fn = (): void => {
          this.reconcile();
          if (!this.observer && document.body && this.targetItems.length > 0) {
            this.startObservation();
          }
        };
        target.addEventListener(event, fn, { once: true });
        this.readyListeners.push({ target, event, fn });
      };
      if (document.readyState === 'loading') {
        attachReady(document, 'DOMContentLoaded');
      }
      if (document.readyState !== 'complete') {
        attachReady(window, 'load');
      }
    }

    if (this.maxTimer === undefined) {
      this.maxTimer = setTimeout(() => {
        this.stopObservation();
      }, RESTORE_OBSERVER_MAX_MS);
    }
  }
}
