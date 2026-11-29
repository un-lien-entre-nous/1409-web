import { collapseInlineWhitespace, normalizeForProvider } from '~/core/text';
import type { AppConfig, ExtractionBlock } from '~/core/domain';
import { safeSend } from '~/services/message-link';
import { clearTranslationSelection } from '~/page/focus/lifetime';
import { rememberContainerTranslation } from '~/page/memory/page-memory';

import { injectAndFlip, injectPhraseFluid } from '~/page/view/containers';
import { extractContext, getBlockParent, rescueRootFor } from '~/page/view/dom-utils';

import { noticeChainFailure } from './failure-notice';
import { showLoadingSpan, wrapSegmentsWithLoading } from './loading-spans';
import { settleInteractiveTranslation } from './settle';

/**
 * Pipeline de traducciones INTERACTIVAS (gestos del usuario):
 * palabra (Alt+gesto o selección), frase (Ctrl+Shift+K) y batch multi-bloque.
 *
 * Todas las vías comparten la misma estructura: captura de raíces de rescate
 * → loading span pulsante in-situ (con guardia de range hostil) → request al
 * service worker → settle (inyección en DOM vivo, con re-localización si el
 * sitio re-renderizó a mitad de vuelo) → aviso honesto si la cadena agotó.
 */

const hasWhitespace = (s: string): boolean => /\s/.test(s);

/** Elección de contenedor según la forma de la traducción (palabra simple → flip). */
function injectorFor(original: string, translated: string) {
  return (r: Range) =>
    hasWhitespace(translated)
      ? injectPhraseFluid(r, translated, original)
      : injectAndFlip(r, original, translated);
}

/**
 * Flujo de PALABRA con contexto (la oración contenedora). `word` es el texto
 * limpio ya re-localizado por el gesto; `afterOffset` es la pista de posición
 * para un eventual re-find tras un re-render del sitio a mitad de vuelo.
 */
export async function doTranslate(
  range: Range,
  word: string,
  context: string,
  config: AppConfig,
  afterOffset?: number,
): Promise<void> {
  const originalWord = range.toString().trim() || word.trim();
  if (!originalWord) return;

  const blockRoot = getBlockParent(range.startContainer);
  const rescueRoot = rescueRootFor(blockRoot);
  const loadingEl = showLoadingSpan(range, originalWord);
  if (!loadingEl) {
    console.debug('[1409] word flow aborted: range anterior no admite loading span');
    return;
  }

  const res = await safeSend({
    action: 'translate',
    payload: {
      word: normalizeForProvider(originalWord),
      context: normalizeForProvider(context),
      sourceLang: config.sourceLang,
      targetLang: config.targetLang,
    },
  });

  // Guardia TRUTHY (como frase/batch): un '' jamás cuenta como éxito —
  // flippear la palabra a cadena vacía la haría DESAPARECER de la página.
  const translated = res && 'translated' in res && res.translated ? res.translated : null;
  if (translated === null) noticeChainFailure(res);
  const settled = settleInteractiveTranslation(
    loadingEl,
    originalWord,
    blockRoot,
    rescueRoot,
    translated === null ? null : injectorFor(originalWord, translated),
    afterOffset,
  );
  if (settled) void rememberContainerTranslation(settled, 'word', config);
  if (translated !== null) clearTranslationSelection(blockRoot);
}

/**
 * Flujo de FRASE: colapso de whitespace DENTRO de cada línea antes de enviar
 * (los saltos son contenido — descripciones con párrafos viajan con su
 * estructura); el DOM conserva el formato crudo.
 */
export async function doTranslatePhrase(range: Range, config: AppConfig): Promise<void> {
  const rawText = range.toString();
  const textToSend = collapseInlineWhitespace(normalizeForProvider(rawText));
  if (!textToSend) return;
  const context = config.provider === 'openai'
    ? normalizeForProvider(extractContext(range, rawText.trim())) : '';

  const blockRoot = getBlockParent(range.startContainer);
  const rescueRoot = rescueRootFor(blockRoot);
  const loadingEl = showLoadingSpan(range, rawText);
  if (!loadingEl) {
    console.debug('[1409] phrase flow aborted: range anterior no admite loading span');
    return;
  }

  const res = await safeSend({
    action: 'translate-phrase',
    payload: { text: textToSend, sourceLang: config.sourceLang, targetLang: config.targetLang,
      ...(config.provider === 'openai' ? { context } : {}) },
  });

  const translated = res && 'translated' in res && res.translated ? res.translated : null;
  if (translated === null) noticeChainFailure(res);
  const settled = settleInteractiveTranslation(
    loadingEl,
    rawText,
    blockRoot,
    rescueRoot,
    translated === null ? null : (r) => injectPhraseFluid(r, translated, rawText),
  );
  if (settled) void rememberContainerTranslation(settled, 'phrase', config);
  if (translated !== null) clearTranslationSelection(blockRoot);
}

/** Flujo BATCH: un loading por bloque, una request, settle por ítem (aislamiento de fallos). */
export async function doTranslateBatch(
  extractionMap: ExtractionBlock[],
  config: AppConfig,
  historyIndices = extractionMap.map((_, i) => i),
  historyOriginal?: string,
): Promise<void> {
  const rawTexts = extractionMap.map((item) => item.range.toString());
  const textsToSend = rawTexts.map((t) => collapseInlineWhitespace(normalizeForProvider(t)));

  const contexts = config.provider === 'openai'
    ? extractionMap.map((item, i) => normalizeForProvider(extractContext(item.range, rawTexts[i]!.trim())))
    : undefined;

  const roots = extractionMap.map((item) => {
    const block = getBlockParent(item.range.startContainer);
    return { block, rescue: rescueRootFor(block) };
  });
  const loadingEls = wrapSegmentsWithLoading(
    extractionMap.map((item, i) => ({ range: item.range, text: rawTexts[i]! })),
  );

  const res = await safeSend({
    action: 'translate-batch',
    payload: { texts: textsToSend, ...(contexts ? { contexts } : {}), sourceLang: config.sourceLang, targetLang: config.targetLang, historyIndices,
      historyOriginal: historyOriginal ?? historyIndices.map(i => rawTexts[i]).join(' ') },
  });

  const translations = res && 'translations' in res && res.translations ? res.translations : null;
  if (!translations) noticeChainFailure(res);
  let allOk = true;
  loadingEls.forEach((el, i) => {
    const rt = rawTexts[i]!;
    const t = translations?.[i];
    if (!t) allOk = false;
    if (!el) return; // nunca se envolvió: el original sigue intacto in situ
    const settled = settleInteractiveTranslation(
      el,
      rt,
      roots[i]!.block,
      roots[i]!.rescue,
      t ? (r) => injectPhraseFluid(r, t, rt) : null,
    );
    if (settled) void rememberContainerTranslation(settled, 'phrase', config);
  });
  if (translations && allOk && roots[0]) clearTranslationSelection(roots[0].block);
}
