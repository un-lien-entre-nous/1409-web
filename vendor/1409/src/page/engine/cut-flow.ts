import { collapseInlineWhitespace, normalizeForProvider } from '~/core/text';
import type { AppConfig } from '~/core/domain';
import { safeSend } from '~/services/message-link';
import { isDiscardedFocus } from '~/page/focus/lifetime';
import { rememberContainerTranslation } from '~/page/memory/page-memory';

import { injectAndFlip, injectPhraseFluid, showOriginalFace, touchLastUserAction } from '~/page/view/containers';
import { extractContext, getBlockParent, rescueRootFor } from '~/page/view/dom-utils';
import { trackInjection } from '~/page/resilience/self-healing';

import { restoreAndSplit, type CutPlan } from './cut-planner';
import { noticeChainFailure } from './failure-notice';
import { wrapSegmentsWithLoading } from './loading-spans';
import { settleInteractiveTranslation } from './settle';

/**
 * Flujo cut completo: traduce una selección estrictamente DENTRO de un
 * contenedor fluid front-showing SIN destruir la traducción envolvente (ver
 * cut-planner.ts para la mitad DOM). La selección sigue su flujo normal
 * (palabra o frase) mientras los fragmentos prefix/suffix se re-traducen por
 * batch — ambas requests en paralelo. El usuario venía LEYENDO el original
 * en prefix/suffix: tras el corte quedan como texto llano visible (sin
 * pulso) y al llegar su traducción se convierten en contenedores FRONT con
 * la traducción guardada — solo la pieza seleccionada luce el pulso de
 * carga y, al asentarse, su traducción.
 */

const LETTER_RE = /\p{L}/u;
const hasWhitespace = (s: string): boolean => /\s/.test(s);

/** Range fresco cubriendo un text node entero. */
function rangeOverNode(node: Text): Range {
  const r = document.createRange();
  r.setStart(node, 0);
  r.setEnd(node, node.length);
  return r;
}

export async function doTranslateCut(
  plan: CutPlan,
  config: AppConfig,
  kind: 'word' | 'phrase',
): Promise<void> {
  const owner = getBlockParent(plan.container);
  const node = plan.container.firstChild as Text; // planCut garantiza un text node
  const selRaw = plan.original.slice(plan.start, plan.end);
  const selTrimmed = selRaw.trim();
  if (!selTrimmed) return;

  // El contexto se lee de la oración original ENTERA (el text node
  // del contenedor) ANTES de que el split aísle el nodo de la selección.
  let context = '';
  if (kind === 'word' || config.provider === 'openai') {
    const contextRange = document.createRange();
    contextRange.setStart(node, plan.start);
    contextRange.setEnd(node, plan.end);
    context = extractContext(contextRange, selTrimmed);
  }

  const segments = restoreAndSplit(plan);
  const fragments = [segments.prefix, segments.suffix].filter(
    (n): n is Text => n !== null && LETTER_RE.test(n.textContent ?? ''),
  );

  const pieces: Text[] = [segments.selection, ...fragments];
  const rawTexts = pieces.map((n) => n.textContent ?? '');
  // El pulso de carga cubre SOLO la selección: los fragmentos tras el corte
  // YA son texto original visible en su sitio — envolverlos en loaders
  // pintaba el párrafo entero en pulso azul aunque su destino es mostrar el
  // original (R28), no una traducción.
  const loadingEls = wrapSegmentsWithLoading([
    { range: rangeOverNode(segments.selection), text: rawTexts[0]! },
  ]);
  const selLoading = loadingEls[0] ?? null;

  const selPromise =
    kind === 'word'
      ? safeSend({
          action: 'translate',
          payload: {
            word: normalizeForProvider(selTrimmed),
            context: normalizeForProvider(context),
            sourceLang: config.sourceLang,
            targetLang: config.targetLang,
          },
        })
      : safeSend({
          action: 'translate-phrase',
          payload: {
            text: collapseInlineWhitespace(normalizeForProvider(selRaw)),
            ...(config.provider === 'openai' ? { context: normalizeForProvider(context) } : {}),
            sourceLang: config.sourceLang,
            targetLang: config.targetLang,
          },
        });
  const fragPromise =
    fragments.length > 0
      ? safeSend({
          action: 'translate-batch',
          payload: {
            texts: rawTexts.slice(1).map((t) => collapseInlineWhitespace(normalizeForProvider(t))),
            sourceLang: config.sourceLang,
            targetLang: config.targetLang,
          },
        })
      : Promise.resolve(null);

  const [selRes, fragRes] = await Promise.all([selPromise, fragPromise]);
  if (isDiscardedFocus(owner)) return;
  touchLastUserAction();
  noticeChainFailure(selRes);
  noticeChainFailure(fragRes);

  // Pieza de selección: su loading siempre revierte al original primero (EN
  // el nodo anfitrión preservado); la traducción se inyecta sobre él solo si
  // la request tuvo éxito.
  if (selLoading?.isConnected) {
    const blockRoot = getBlockParent(selLoading);
    const rescueRoot = rescueRootFor(blockRoot);
    const translated =
      selRes && 'translated' in selRes && selRes.translated ? selRes.translated : null;
    const inject =
      translated === null
        ? null
        : (r: Range) =>
            kind === 'word' && !hasWhitespace(translated)
              ? injectAndFlip(r, rawTexts[0]!, translated)
              : injectPhraseFluid(r, translated, rawTexts[0]!);
    const settled = settleInteractiveTranslation(
      selLoading,
      rawTexts[0]!,
      blockRoot,
      rescueRoot,
      inject,
    );
    if (settled) void rememberContainerTranslation(settled, kind, config);
  }

  // Fragmentos: resultados batch mapean 1:1 sobre los NODOS vivos (sin
  // loader previo): cada uno se convierte en contenedor fluid FRONT con su
  // traducción guardada — el usuario sigue viendo el original que leía;
  // la traducción nunca se flashea (showOriginalFace es síncrono).
  // Lotes caídos o traducciones faltantes: NADA que revertir — los nodos ya
  // son texto original llano (mismo resultado que el unwrap anterior).
  if (fragRes && 'translations' in fragRes && fragRes.translations) {
    fragments.forEach((node, i) => {
      const translated = fragRes.translations[i];
      if (!translated || !node.isConnected) return;
      const block = getBlockParent(node);
      const container = injectPhraseFluid(rangeOverNode(node), translated, rawTexts[i + 1]!);
      showOriginalFace(container);
      trackInjection(container, block, rescueRootFor(block));
      void rememberContainerTranslation(container, 'phrase', config);
    });
  }

  getSelection()?.removeAllRanges();
}
