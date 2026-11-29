/** A removed focus is intentional disposal, never a site re-render to rescue. */
export function isDiscardedFocus(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  const focus = element?.closest('[data-ct-focus]');
  return !!focus && !focus.isConnected;
}

/** A late request must not clear the selection restored on exit. */
export function clearTranslationSelection(owner: Node): void {
  if (!isDiscardedFocus(owner)) getSelection()?.removeAllRanges();
}
