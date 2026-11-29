import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '~/core/config';
import { handleAction } from '~/services/dispatcher';
import { _clearCacheForTest } from '~/services/translation/service';
import { browser } from '../src/bridge/shim-browser';
import { fetchWithTimeout } from '../src/bridge/http-cors';
import { expandRangeToSentence, segmentSentencesWithOffsets } from '../src/reader/sentence-expander';
import { executeRangeTranslation } from '../src/reader/mobile-gestures';

describe('Expansión de oraciones completas e integración real con 1409', () => {
  beforeEach(async () => {
    localStorage.clear();
    _clearCacheForTest();
    document.body.innerHTML = '';

    window.__tr1409Host = {
      dispatch: (msg, sender) => handleAction(msg, sender),
      getSenderMeta: () => ({ url: 'https://example.github.io/1409-web/?doc=test-1', frameId: 0 }),
    };

    await browser.storage.local.set({
      enabled: true,
      sourceLang: 'en',
      targetLang: 'es',
      provider: 'mozhi:google',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('segmenta oraciones respetando abreviaturas académicas (Dr., et al., Fig. 2)', () => {
    const sample =
      'Dr. Smith et al. showed in Fig. 2 that contextual reading works. Second sentence follows cleanly!';
    const segs = segmentSentencesWithOffsets(sample, 'en');
    expect(segs).toHaveLength(2);
    expect(sample.slice(segs[0]!.start, segs[0]!.end)).toBe(
      'Dr. Smith et al. showed in Fig. 2 that contextual reading works.',
    );
    expect(sample.slice(segs[1]!.start, segs[1]!.end)).toBe(
      'Second sentence follows cleanly!',
    );
  });

  it('expande una palabra dentro de etiquetas inline y traduce la ORACIÓN COMPLETA guardándola en Mi vocabulario', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/translate')) {
        return new Response(
          JSON.stringify({
            'translated-text': 'La traducción de oraciones completas funciona en el celular.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    document.body.innerHTML = `
      <article id="readerArticle">
        <p id="p1">First intro. Complete <strong>sentence translation</strong> works on mobile. Trailing note.</p>
      </article>
    `;

    const strongText = document.querySelector('#p1 strong')!.firstChild as Text;
    const wordRange = document.createRange();
    wordRange.setStart(strongText, 0);
    wordRange.setEnd(strongText, 8); // "sentence"

    const fullSentenceRange = expandRangeToSentence(wordRange, 'en');
    expect(fullSentenceRange).not.toBeNull();
    expect(fullSentenceRange!.toString()).toBe('Complete sentence translation works on mobile.');

    await executeRangeTranslation(fullSentenceRange!, {
      ...DEFAULT_CONFIG,
      enabled: true,
      sourceLang: 'en',
      targetLang: 'es',
      provider: 'mozhi:google',
    });

    expect(fetchMock).toHaveBeenCalled();
    const fluid = document.querySelector<HTMLElement>('.ext-trans-fluid-container');
    expect(fluid).not.toBeNull();
    expect(fluid!.dataset.originalText).toBe('Complete sentence translation works on mobile.');
    expect(fluid!.dataset.translatedText).toBe(
      'La traducción de oraciones completas funciona en el celular.',
    );

    const history = (await browser.runtime.sendMessage({ action: 'history-list' })) as Array<{
      kind: string;
      original: string;
      translated: string;
    }>;
    expect(history).toHaveLength(1);
    expect(history[0]?.kind).toBe('phrase');
    expect(history[0]?.original).toBe('Complete sentence translation works on mobile.');
  });

  it('http-cors jamás filtra claves API de proveedores de Costo hacia proxies CORS públicos', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      calls.push(String(input));
      throw new TypeError('Failed to fetch');
    });

    await expect(
      fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer sk-secret-test' },
        body: '{}',
      }),
    ).rejects.toThrow();

    // Solo hizo el intento directo; cero llamadas a proxies públicos
    expect(calls).toEqual(['https://api.openai.com/v1/chat/completions']);
  });
});
