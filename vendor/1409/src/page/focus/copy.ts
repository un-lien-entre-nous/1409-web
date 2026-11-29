import { CONTAINER_SELECTOR } from '~/core/config';
import { copyContainerForFocus } from '~/page/view/containers';
import { blockTags } from '~/page/view/dom-utils';

/** Text and recognized translation metadata only; never clone site behavior. */
export function copyFocusSelection(range: Range): DocumentFragment {
  const copy = document.createDocumentFragment();
  let blockBreak = false;
  const separateBlocks = (): void => {
    if (blockBreak && copy.textContent?.trim()) copy.append(document.createTextNode('\n\n'));
    blockBreak = false;
  };
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const enclosing = start?.closest<HTMLElement>(CONTAINER_SELECTOR);
  if (enclosing?.contains(range.endContainer)) {
    const container = copyContainerForFocus(enclosing, range.toString());
    if (container) { copy.append(container); return copy; }
  }
  const append = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (blockBreak && !node.textContent?.trim()) return;
      separateBlocks();
      copy.append(document.createTextNode(node.textContent ?? ''));
    } else if (node instanceof HTMLElement) {
      if (node.matches('script, style, template, noscript, iframe, object, input, textarea, select, [hidden], [aria-hidden="true"]')) return;
      if (node.matches(CONTAINER_SELECTOR)) {
        const container = copyContainerForFocus(node, node.textContent ?? '');
        if (container) { separateBlocks(); copy.append(container); return; }
      }
      if (node.tagName === 'BR') copy.append(document.createTextNode('\n'));
      else {
        if (blockTags.has(node.tagName) && copy.textContent?.trim()) blockBreak = true;
        node.childNodes.forEach(append);
        if (blockTags.has(node.tagName)) blockBreak = true;
      }
    }
  };
  range.cloneContents().childNodes.forEach(append);
  return copy;
}
