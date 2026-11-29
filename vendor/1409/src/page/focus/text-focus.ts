import type { AppConfig } from '~/core/domain';
import { suspendAutoPage } from '~/page/autopilot/page-auto';
import { cancelPageRun, isPageRunActive, runPageTranslation } from '~/page/engine/page-runner';
import { handleSelectionShortcut } from '~/page/gestures/selection-gesture';
import { collectVisibleSegments } from '~/page/resilience/collector';
import { discardContainersWithin, refreshSiblingSigs, setAllContainersFace, touchLastUserAction } from '~/page/view/containers';
import { showPageNotice } from '~/page/view/page-badge';

import { applyFocusAppearance, focusSource } from './appearance';
import { copyFocusSelection } from './copy';

const isEditable = (node: Node | null): boolean => !!(node instanceof Element ? node : node?.parentElement)
  ?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');

/** One disposable modal per focus; late translations have no live rescue root. */
export class TextFocus {
  private dialog: HTMLDialogElement | null = null;
  private text: HTMLElement | null = null;
  private sourceRange: Range | null = null;
  private returnFocus: Element | null = null;
  private lifetime: AbortController | null = null;
  private removalObserver: MutationObserver | null = null;
  private autoFocus = false;
  private overflow = '';
  private overflowPriority = '';

  constructor(private readonly getConfig: () => AppConfig) {}

  readonly handleKeydown = (event: KeyboardEvent): void => {
    if (this.dialog && (event.key === 'Escape' || event.key === 'Tab')) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key === 'Escape') this.close();
      else this.dialog.focus({ preventScroll: true });
      return;
    }
    const config = this.getConfig();
    const target = (event.composedPath()[0] ?? event.target) as Node | null;
    if (!config.enabled || isEditable(target) || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (event.code === 'KeyF' || key === 'f') {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.repeat) return;
      if (this.dialog) this.close();
      else this.open();
      return;
    }
    if (!this.dialog || !this.text) return;
    const digit = /^(Digit|Numpad)[12]$/.test(event.code) ? event.code.slice(-1) : '';
    if (key !== 'k' && key !== 'l' && !digit) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.repeat) return;
    if (key === 'k') {
      const selection = getSelection();
      if (!selection) return;
      if (selection.isCollapsed || !this.text.contains(selection.anchorNode) || !this.text.contains(selection.focusNode)) {
        const range = document.createRange();
        range.selectNodeContents(this.text);
        selection.removeAllRanges(); selection.addRange(range);
      }
      handleSelectionShortcut(event, config);
    } else if (key === 'l') {
      if (isPageRunActive()) return;
      this.autoFocus = !this.autoFocus;
      if (this.autoFocus) {
        void runPageTranslation(collectVisibleSegments(undefined, this.dialog), config, {
          spans: true, badge: false, signal: this.lifetime?.signal,
        });
      }
    } else {
      setAllContainersFace(digit === '1' ? 'front' : 'back', this.dialog);
    }
  };

  private open(): void {
    const selection = getSelection();
    if (!document.body || !selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0).cloneRange();
    if (!range.toString().trim() || !range.startContainer.isConnected || !range.endContainer.isConnected
      || isEditable(range.startContainer) || isEditable(range.endContainer)) return;
    const dialog = document.createElement('dialog');
    // A native modal uses the top layer and makes the page inert without
    // moving source nodes or modifying their ARIA/interaction attributes.
    if (typeof dialog.showModal !== 'function') return;
    dialog.dataset.ctFocus = '';
    dialog.setAttribute('aria-label', 'Texto en foco');
    dialog.tabIndex = -1;
    const text = document.createElement('p');
    text.dataset.ctFocusText = '';
    text.append(copyFocusSelection(range));
    dialog.append(text);
    if (!text.textContent?.trim()) { discardContainersWithin(dialog); return; }
    applyFocusAppearance(dialog, focusSource(range));
    this.sourceRange = range;
    this.returnFocus = document.activeElement;
    suspendAutoPage(true);
    cancelPageRun();
    this.dialog = dialog;
    this.text = text;
    this.lifetime = new AbortController();
    this.autoFocus = false;
    this.overflow = document.documentElement.style.getPropertyValue('overflow');
    this.overflowPriority = document.documentElement.style.getPropertyPriority('overflow');
    document.documentElement.style.setProperty('overflow', 'hidden', 'important');
    dialog.addEventListener('cancel', event => { event.preventDefault(); this.close(); });
    dialog.addEventListener('close', () => { if (this.dialog === dialog) this.close(); });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) this.close();
    });
    document.body.append(dialog);
    touchLastUserAction();
    refreshSiblingSigs(document.body);
    try { dialog.showModal(); }
    catch { this.close(false); showPageNotice('No se pudo abrir el texto en foco.'); return; }
    dialog.focus({ preventScroll: true });
    selection.removeAllRanges();
    this.removalObserver = new MutationObserver(() => {
      if (!dialog.isConnected) this.close(false);
    });
    this.removalObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  /** Navigation/disable close without reapplying an obsolete selection. */
  close(restoreSelection = true): void {
    const dialog = this.dialog;
    if (!dialog) return;
    this.dialog = null;
    this.text = null;
    this.autoFocus = false;
    this.removalObserver?.disconnect();
    this.removalObserver = null;
    this.lifetime?.abort();
    this.lifetime = null;
    discardContainersWithin(dialog);
    if (dialog.open) dialog.close();
    dialog.remove();
    touchLastUserAction();
    if (document.body) refreshSiblingSigs(document.body);
    if (this.overflow) document.documentElement.style.setProperty('overflow', this.overflow, this.overflowPriority);
    else document.documentElement.style.removeProperty('overflow');
    if (this.returnFocus instanceof HTMLElement && this.returnFocus.isConnected) this.returnFocus.focus({ preventScroll: true });
    const selection = getSelection();
    selection?.removeAllRanges();
    if (restoreSelection && this.sourceRange?.startContainer.isConnected && this.sourceRange.endContainer.isConnected) {
      selection?.addRange(this.sourceRange);
    }
    this.sourceRange = null;
    this.returnFocus = null;
    suspendAutoPage(false);
  }
}
