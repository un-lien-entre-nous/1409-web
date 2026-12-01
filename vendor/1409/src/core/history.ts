export interface HistorySource {
  url: string;
  title?: string;
  faviconUrl?: string;
}

/** Local vocabulary history. Stable ids leave room for future review progress. */
export interface HistoryEntry {
  id: string;
  kind: 'word' | 'phrase';
  original: string;
  translated: string;
  sourceLang: string;
  targetLang: string;
  firstSeen: number;
  lastSeen: number;
  count: number;
  /** Absent on entries saved before source tracking was introduced. */
  sources?: HistorySource[];
}
export const HISTORY_KEY = 'translationHistoryV1';
export type HistoryInput = Pick<HistoryEntry, 'kind' | 'original' | 'translated' | 'sourceLang' | 'targetLang'> & { source?: HistorySource };
