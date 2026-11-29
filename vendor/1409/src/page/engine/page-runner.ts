import { PAGE_TRANSLATION } from '~/core/config';
import { collapseInlineWhitespace, normalizeForProvider } from '~/core/text';
import type { AppConfig } from '~/core/domain';
import { safeSend } from '~/services/message-link';

import { collectVisibleSegments } from '~/page/resilience/collector';
import { trackInjection } from '~/page/resilience/self-healing';
import {
  beginBatchInjection,
  endBatchInjection,
  injectPhraseFluid,
  touchLastUserAction,
} from '~/page/view/containers';
import { getBlockParent, rescueRootFor } from '~/page/view/dom-utils';
import { createPageBadge } from '~/page/view/page-badge';

import { injectFromLoadingSpan, unwrapLoadingSpans, wrapSegmentsWithLoading } from './loading-spans';

/**
 * Motor compartido para runs de traducción de página (Ctrl+Shift+L y el
 * autopilot). Con `spans`, CADA segmento se envuelve en su loading span
 * pulsante antes de la primera request — toda la zona pulsa a la vez — y cada
 * chunk intercambia sus spans por traducciones según resuelven (máx
 * MAX_IN_FLIGHT en vuelo), con fallos aislados por chunk e ítem. Re-entrada:
 * llamadas concurrentes colapsan al run activo.
 */

export interface PageSegment {
  range: Range;
  text: string;
}

export interface PageRunOptions {
  /** Envuelve cada segmento pendiente in situ con el estilo pulsante. Default false. */
  spans?: boolean;
  /** Badge flotante de progreso. Default true. */
  badge?: boolean;
  progressLabel?: string;
  finishLabel?: string;
  /** Owner lifetime; a closed focus must never settle into a later surface. */
  signal?: AbortSignal;
}

export interface PageRunResult {
  failed: number;
  total: number;
}

interface ActiveRun { cancelled: boolean; cancel: () => void }
let activeRun: ActiveRun | null = null;

export function isPageRunActive(): boolean {
  return activeRun !== null;
}

/** Restore pending originals and ignore late responses before opening focus. */
export function cancelPageRun(): void {
  activeRun?.cancel();
}

/** Parte los segmentos en chunks por tamaño y caracteres (cota de coste/latencia). */
function chunkSegments(segments: PageSegment[]): PageSegment[][] {
  const chunks: PageSegment[][] = [];
  let current: PageSegment[] = [];
  let currentChars = 0;
  for (const seg of segments) {
    current.push(seg);
    currentChars += seg.text.length;
    if (current.length >= PAGE_TRANSLATION.CHUNK_SIZE || currentChars >= PAGE_TRANSLATION.CHUNK_CHARS) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

interface PageChunk {
  segments: PageSegment[];
  loadingEls: (HTMLElement | null)[] | null;
}

/** Un chunk: una request translate-batch; devuelve true si la request respondió con traducciones. */
async function translatePageChunk(chunk: PageChunk, config: AppConfig, run: ActiveRun): Promise<boolean> {
  const { segments, loadingEls } = chunk;
  const rawTexts = segments.map((s) => s.text);
  // El texto viaja con su ESTRUCTURA de líneas: los saltos son parte del
  // contenido del bloque (párrafos de un post, listas) y el render los
  // respeta vía white-space heredado del sitio. Solo se colapsan
  // espacios/tabs DENTRO de cada línea.
  const textsToSend = rawTexts.map((t) => collapseInlineWhitespace(normalizeForProvider(t)));

  const res = await safeSend({
    action: 'translate-batch',
    payload: { texts: textsToSend, sourceLang: config.sourceLang, targetLang: config.targetLang },
  });
  if (run.cancelled) return true;

  if (!res || !('translations' in res) || !res.translations) {
    // El fallo deja cada original intacto (los modos sin spans nunca mutaron
    // el DOM; el modo spans restaura lo envuelto).
    if (loadingEls) unwrapLoadingSpans(loadingEls, rawTexts);
    return false;
  }

  touchLastUserAction();
  beginBatchInjection();
  try {
    segments.forEach((seg, i) => {
      const translated = res.translations[i];
      const original = rawTexts[i]!;
      if (!translated) {
        const el = loadingEls?.[i];
        if (el?.isConnected) el.replaceWith(document.createTextNode(original));
        return;
      }
      try {
        if (loadingEls) {
          const el = loadingEls[i];
          if (!el?.isConnected) return;
          injectFromLoadingSpan(el, original, translated);
        } else {
          if (!seg.range.startContainer.isConnected || !seg.range.endContainer.isConnected) return;
          const block = getBlockParent(seg.range.startContainer);
          trackInjection(
            injectPhraseFluid(seg.range, translated, original),
            block,
            rescueRootFor(block),
          );
        }
      } catch (err) {
        console.warn('[1409] page-mode injection failed:', err);
      }
    });
  } finally {
    endBatchInjection();
  }
  return true;
}

export async function runPageTranslation(
  segments: PageSegment[],
  config: AppConfig,
  opts?: PageRunOptions,
): Promise<PageRunResult> {
  if (activeRun || segments.length === 0 || opts?.signal?.aborted) return { failed: 0, total: 0 };
  const run: ActiveRun = { cancelled: false, cancel: () => {} };
  activeRun = run;
  touchLastUserAction();

  const useSpans = opts?.spans ?? false;
  const useBadge = opts?.badge ?? true;
  const segmentChunks = chunkSegments(segments);

  // Spans opcionales: envolver TODO antes de la primera request (todo pulsa).
  const loadingElsFlat = useSpans ? wrapSegmentsWithLoading(segments) : null;
  let spanOffset = 0;
  const chunks: PageChunk[] = segmentChunks.map((segs) => {
    const loadingEls = loadingElsFlat ? loadingElsFlat.slice(spanOffset, spanOffset + segs.length) : null;
    spanOffset += segs.length;
    return { segments: segs, loadingEls };
  });

  const badge = useBadge
    ? createPageBadge(
        chunks.length,
        opts?.finishLabel ?? '✓ Página traducida',
        opts?.progressLabel ?? 'Traduciendo página…',
      )
    : null;

  run.cancel = () => {
    if (run.cancelled) return;
    run.cancelled = true;
    if (activeRun === run) activeRun = null;
    if (loadingElsFlat) {
      const pending = segments.map((seg, i) => ({ el: loadingElsFlat[i] ?? null, text: seg.text }))
        .filter(item => item.el?.isConnected && item.el.classList.contains('ext-trans-loading'));
      unwrapLoadingSpans(pending.map(item => item.el), pending.map(item => item.text));
    }
    badge?.cancel();
  };
  opts?.signal?.addEventListener('abort', run.cancel, { once: true });

  let failed = 0;
  let done = 0;
  try {
    // Pool acotado de workers: un chunk fallido no aborta el resto y los
    // resultados se renderizan progresivamente.
    const queue = chunks.slice();
    const workers = Array.from(
      { length: Math.min(PAGE_TRANSLATION.MAX_IN_FLIGHT, queue.length) },
      async () => {
        while (queue.length > 0 && !run.cancelled) {
          const chunk = queue.shift()!;
          if (!(await translatePageChunk(chunk, config, run))) {
            failed++;
            if (!useBadge) {
              console.warn('[1409] page-translation chunk failed:', chunk.segments[0]?.text.slice(0, 60));
            }
          }
          done++;
          if (!run.cancelled) badge?.update(done);
        }
      },
    );
    await Promise.all(workers);
  } finally {
    opts?.signal?.removeEventListener('abort', run.cancel);
    if (activeRun === run) activeRun = null;
    if (!run.cancelled) badge?.finish(failed);
  }
  return { failed, total: chunks.length };
}

/**
 * Traducción de página manual (Ctrl+Shift+L): cosecha los segmentos visibles
 * y los pasa por el motor. El colector omite nuestros propios contenedores —
 * el gesto es idempotente.
 */
export async function doTranslatePage(config: AppConfig, opts?: PageRunOptions): Promise<void> {
  await runPageTranslation(collectVisibleSegments(), config, opts);
}
