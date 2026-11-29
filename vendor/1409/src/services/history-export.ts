import type { HistoryEntry } from '~/core/history';

const line = (text: string) => text.replace(/\s+/g, ' ').trim();
const markdown = (text: string) => line(text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\\`*_{}\[\]()#+.!|~-]/g, '\\$&');

export function exportHistory(entries: HistoryEntry[], format: 'txt' | 'md'): string {
  if (format === 'txt') {
    return entries.map(e => [line(e.original), line(e.translated), e.kind === 'word' ? 'palabras' : 'oraciones'].join('\t') + '\n').join('');
  }
  return '# Mi vocabulario\n\n' + (['word', 'phrase'] as const).map(kind => {
    const rows = entries.filter(e => e.kind === kind).map(e =>
      `| ${markdown(e.original)} | ${markdown(e.translated)} | ${markdown(e.sourceLang)} → ${markdown(e.targetLang)} | ${e.count} |`);
    return `## ${kind === 'word' ? 'Palabras' : 'Oraciones'}\n\n| Original | Traducción | Idiomas | Consultas |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n`;
  }).join('\n');
}
