import type { HistorySource } from '~/core/history';

/** Only navigation-safe web URLs; never keep embedded HTTP credentials. */
export function historyWebUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    url.username = '';
    url.password = '';
    return url.href;
  } catch {
    return undefined;
  }
}

export interface HistorySender {
  url?: string;
  frameId?: number;
  tab?: { title?: string; favIconUrl?: string };
}

/** Sender metadata identifies the actual document, including child frames. */
export function historySourceFromSender(
  sender: HistorySender,
  documentFavicon?: unknown,
): HistorySource | undefined {
  const url = historyWebUrl(sender.url);
  if (!url) return undefined;
  const parsed = new URL(url);
  const isLocalReaderDoc = parsed.searchParams.has('doc');
  const title = sender.tab?.title?.trim() || undefined;
  const faviconUrl =
    sender.frameId === undefined || sender.frameId === 0
      ? historyWebUrl(sender.tab?.favIconUrl)
      : undefined;
  const resolvedFavicon =
    historyWebUrl(documentFavicon) ??
    faviconUrl ??
    (isLocalReaderDoc ? undefined : new URL('/favicon.ico', url).href);

  return {
    url,
    ...(title ? { title } : {}),
    ...(resolvedFavicon ? { faviconUrl: resolvedFavicon } : {}),
  };
}
