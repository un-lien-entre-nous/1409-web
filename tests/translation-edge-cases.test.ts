import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '~/core/config';
import type { AppConfig } from '~/core/domain';
import { handleAction } from '~/services/dispatcher';
import { _clearCacheForTest } from '~/services/translation/service';
import { ContentSession } from '~/page/content-session';
import { translateWordAtPoint, _resetAbortNoticeForTest } from '~/page/gestures/word-gesture';
import { locateAndRestoreItems } from '~/page/memory/page-memory';
import { revertAllTranslations } from '~/page/view/containers';
import { findTextInBlock } from '~/page/view/dom-utils';

import { browser } from '../src/bridge/shim-browser';
import {
  executeRangeTranslation,
  installMobileGestures,
  snapRangeAroundWordContainers,
} from '../src/reader/mobile-gestures';
import { expandRangeToSentence } from '../src/reader/sentence-expander';

const TEST_CONFIG: AppConfig = {
  ...DEFAULT_CONFIG,
  enabled: true,
  sourceLang: 'en',
  targetLang: 'es',
  provider: 'mozhi:google',
  persistPageTranslations: true,
};

function mockTranslationEndpoint(
  dictionary: Record<string, string>,
  delayMs = 0,
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    const u = new URL(String(input));
    const q = u.searchParams.get('text') ?? u.searchParams.get('q') ?? '';
    if (q in dictionary) {
      const val = dictionary[q]!;
      if (val === '__FAIL__') {
        return new Response('Server Error', { status: 500 });
      }
      return new Response(JSON.stringify({ 'translated-text': val }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ 'translated-text': `[ES:${q}]` }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

const waitWordFlip = () => new Promise((r) => setTimeout(r, 210));

describe('Batería adversarial de errores de uso de traducción', () => {
  beforeEach(async () => {
    localStorage.clear();
    _clearCacheForTest();
    _resetAbortNoticeForTest();
    revertAllTranslations();
    document.body.innerHTML = '';
    history.replaceState(null, '', 'http://localhost:3000/1409-web/?doc=edge-test');

    window.__tr1409Host = {
      dispatch: (msg, sender) => handleAction(msg, sender),
      getSenderMeta: () => ({ url: window.location.href, frameId: 0 }),
    };

    await browser.storage.local.set({
      enabled: true,
      sourceLang: 'en',
      targetLang: 'es',
      provider: 'mozhi:google',
      persistPageTranslations: true,
    });
  });

  afterEach(() => {
    revertAllTranslations();
    vi.restoreAllMocks();
  });

  it('1. Palabra repetida (1ª ocurrencia): traducir SOLO la primera deja la segunda 100% intacta', async () => {
    mockTranslationEndpoint({ the: 'el' });
    document.body.innerHTML = `<article id="readerArticle"><p id="p">the cat saw the dog</p></article>`;

    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;
    const range = document.createRange();
    range.setStart(tn, 0);
    range.setEnd(tn, 3); // 1er "the"

    await executeRangeTranslation(range, TEST_CONFIG);
    await waitWordFlip();

    const containers = p.querySelectorAll<HTMLElement>('.ext-trans-container');
    expect(containers).toHaveLength(1);
    expect(containers[0]!.dataset.originalText).toBe('the');
    expect(containers[0]!.dataset.translatedText).toBe('el');
    expect(p.textContent).toBe('el cat saw the dog');
  });

  it('2. Palabra repetida (2ª ocurrencia): traducir SOLO la segunda deja la primera 100% intacta', async () => {
    mockTranslationEndpoint({ the: 'el' });
    document.body.innerHTML = `<article id="readerArticle"><p id="p">the cat saw the dog</p></article>`;

    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;
    const secondIdx = tn.data.lastIndexOf('the'); // offset 12
    const range = document.createRange();
    range.setStart(tn, secondIdx);
    range.setEnd(tn, secondIdx + 3);

    await executeRangeTranslation(range, TEST_CONFIG);
    await waitWordFlip();

    const containers = p.querySelectorAll<HTMLElement>('.ext-trans-container');
    expect(containers).toHaveLength(1);
    expect(p.textContent).toBe('the cat saw el dog');
  });

  it('3. Palabra repetida 3 veces: traducir solo la del medio no toca ni la 1ª ni la 3ª', async () => {
    mockTranslationEndpoint({ go: 've' });
    document.body.innerHTML = `<article id="readerArticle"><p id="p">go now, go fast, and go home</p></article>`;

    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;
    const middleIdx = tn.data.indexOf('go fast'); // offset 8
    const range = document.createRange();
    range.setStart(tn, middleIdx);
    range.setEnd(tn, middleIdx + 2);

    await executeRangeTranslation(range, TEST_CONFIG);
    await waitWordFlip();

    expect(p.querySelectorAll('.ext-trans-container')).toHaveLength(1);
    expect(p.textContent).toBe('go now, ve fast, and go home');
  });

  it('4. Tormenta táctil touchend×2 + dblclick sintético: jamás dispara doble traducción sobre la 2ª palabra igual', async () => {
    const fetchSpy = mockTranslationEndpoint({ time: 'tiempo' }, 30);
    document.body.innerHTML = `
      <article id="readerArticle"><p id="p">time after time we read</p></article>
      <div id="selectionPill" class="is-hidden" data-reader-ui="1"></div>
    `;

    const articleEl = document.getElementById('readerArticle')!;
    const pillEl = document.getElementById('selectionPill')!;
    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;

    // Simular caretRangeFromPoint apuntando siempre al PRIMER "time" (offset 1)
    (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint =
      () => {
        // Si el primer "time" ya está envuelto, el navegador apuntaría al span en vuelo
        const loading = p.querySelector('.ext-trans-loading');
        const targetNode = (loading?.firstChild as Text | null) ?? tn;
        const r = document.createRange();
        r.setStart(targetNode, Math.min(1, targetNode.length));
        r.collapse(true);
        return r;
      };

    installMobileGestures({
      articleEl,
      pillEl,
      getConfig: () => TEST_CONFIG,
    });

    const mkTouch = (type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as Event & {
        touches: Array<{ clientX: number; clientY: number }>;
        changedTouches: Array<{ clientX: number; clientY: number }>;
      };
      ev.touches = type === 'touchend' ? [] : [{ clientX: 20, clientY: 20 }];
      ev.changedTouches = [{ clientX: 20, clientY: 20 }];
      return ev;
    };

    // Toque 1 + Toque 2
    p.dispatchEvent(mkTouch('touchstart'));
    p.dispatchEvent(mkTouch('touchend'));
    p.dispatchEvent(mkTouch('touchstart'));
    p.dispatchEvent(mkTouch('touchend'));
    // El navegador móvil emite además dblclick sintético tras el segundo toque
    p.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));

    await new Promise((r) => setTimeout(r, 280));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(p.querySelectorAll('.ext-trans-container')).toHaveLength(1);
    expect(p.textContent).toBe('tiempo after time we read');
  });

  it('5. findTextInBlock con cota de deriva: si la 1ª ocurrencia ya está cubierta, rehúsa saltar a la 2ª', () => {
    document.body.innerHTML = `<p id="p"><span class="ext-trans-container" data-original-text="the">el</span> cat saw the dog</p>`;
    const p = document.getElementById('p')!;

    // Buscando "the" cerca del offset 0 (donde ya está el contenedor): NO debe saltar al offset 12
    const jumped = findTextInBlock(p, 'the', 0);
    expect(jumped).toBeNull();

    // En cambio, buscando explícitamente cerca del offset 12 (el 2º "the"), sí lo encuentra
    const second = findTextInBlock(p, 'the', 12);
    expect(second).not.toBeNull();
    expect(second!.toString()).toBe('the');
  });

  it('6. PageMemory + suplantación: traducir la 1ª palabra repetida y luego cubrirla con frase NO resucita la palabra sobre la 2ª ocurrencia', async () => {
    mockTranslationEndpoint({
      house: 'casa',
      'The house near': 'La casa cerca de',
    });

    document.body.innerHTML = `<article id="readerArticle"><p id="p">The house near the house is quiet.</p></article>`;
    const session = new ContentSession();
    await session.start();

    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;

    // Paso A: traducir SOLO el primer "house" (offset 4..9)
    const r1 = document.createRange();
    r1.setStart(tn, 4);
    r1.setEnd(tn, 9);
    await executeRangeTranslation(r1, session.getConfig());
    await waitWordFlip();
    expect(p.textContent).toBe('The casa near the house is quiet.');

    // Verificar que al restaurar desde memoria sobre texto virgen solo restaura el 1º
    const saved = await browser.runtime.sendMessage({
      action: 'page-memory-get',
      payload: { url: window.location.href },
    });
    expect(saved.items).toHaveLength(1);

    // Si el 1º ya está traducido y se llama locateAndRestoreItems con el mismo ítem,
    // el 2º "house" tiene distinto prefix/suffix y NO debe ser pisado.
    locateAndRestoreItems(saved.items);
    expect(p.textContent).toBe('The casa near the house is quiet.');

    // Paso B: traducir la frase "The house near" cubriendo el 1er "house"
    const phraseRange = document.createRange();
    phraseRange.setStart(p, 0);
    phraseRange.setEnd(p.lastChild!, 5); // incluye " near"
    await executeRangeTranslation(phraseRange, session.getConfig());

    // Esperar ventana de debounce de MutationObserver
    await new Promise((r) => setTimeout(r, 400));

    // El segundo "house" sigue intacto en inglés
    expect(p.textContent).toBe('La casa cerca de the house is quiet.');
  });

  it('7. Trampa de subcadena («he» frente a «the Netherlands»): jamás parte palabras ajenas', async () => {
    mockTranslationEndpoint({ he: 'él' });
    document.body.innerHTML = `<article id="readerArticle"><p id="p">In the Netherlands he writes books.</p></article>`;

    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;
    const heIdx = tn.data.indexOf(' he ') + 1;
    const range = document.createRange();
    range.setStart(tn, heIdx);
    range.setEnd(tn, heIdx + 2);

    await executeRangeTranslation(range, TEST_CONFIG);
    await waitWordFlip();
    expect(p.textContent).toBe('In the Netherlands él writes books.');
  });

  it('8. Selección imprecisa con el dedo empezando a mitad de una palabra ya traducida se expande y traduce limpio', async () => {
    mockTranslationEndpoint({
      quick: 'rápido',
      'quick brown fox': 'zorro marrón rápido',
    });

    document.body.innerHTML = `<article id="readerArticle"><p id="p">The quick brown fox jumps.</p></article>`;
    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;

    // Primero traducimos la palabra "quick"
    const wRange = document.createRange();
    wRange.setStart(tn, 4);
    wRange.setEnd(tn, 9);
    await executeRangeTranslation(wRange, TEST_CONFIG);
    await waitWordFlip();
    expect(p.textContent).toBe('The rápido brown fox jumps.');

    // Ahora el usuario selecciona con el dedo desde la mitad de "rápido" hasta "fox"
    const wordSpan = p.querySelector('.ext-trans-container')!;
    const spanText = wordSpan.firstChild as Text;
    const tailText = p.lastChild as Text; // " brown fox jumps."
    const sloppyRange = document.createRange();
    sloppyRange.setStart(spanText, 2); // mitad de "rápido"
    sloppyRange.setEnd(tailText, 10); // hasta final de "fox"

    const snapped = snapRangeAroundWordContainers(sloppyRange);
    await executeRangeTranslation(snapped, TEST_CONFIG);

    expect(p.textContent).toBe('The zorro marrón rápido jumps.');
  });

  it('9. Escalar de palabras sueltas traducidas a ORACIÓN COMPLETA fusiona todo sin duplicar ni romper KaTeX vecino', async () => {
    mockTranslationEndpoint({
      authentic: 'auténticos',
      flow: 'flujo',
      'Read authentic books without breaking your flow.':
        'Lee libros auténticos sin romper tu flujo.',
    });

    document.body.innerHTML = `
      <article id="readerArticle">
        <p id="p">Read authentic books without breaking your flow. Let <span data-ct-keep-original="1" class="katex">x^2</span> be real.</p>
      </article>
    `;
    const p = document.getElementById('p')!;

    // Traducir 2 palabras sueltas primero
    const t1 = p.firstChild as Text;
    const rAuth = document.createRange();
    rAuth.setStart(t1, 5);
    rAuth.setEnd(t1, 14);
    await executeRangeTranslation(rAuth, TEST_CONFIG);

    const tail = Array.from(p.childNodes).find(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').includes('flow'),
    ) as Text;
    const flowIdx = tail.data.indexOf('flow');
    const rFlow = document.createRange();
    rFlow.setStart(tail, flowIdx);
    rFlow.setEnd(tail, flowIdx + 4);
    await executeRangeTranslation(rFlow, TEST_CONFIG);

    expect(p.querySelectorAll('.ext-trans-container')).toHaveLength(2);

    // Ahora expandir desde cualquier palabra de la 1ª oración a ORACIÓN COMPLETA
    const probe = document.createRange();
    probe.setStart(p.firstChild!, 0);
    probe.setEnd(p.firstChild!, 4); // "Read"
    const fullSent = expandRangeToSentence(probe, 'en')!;
    await executeRangeTranslation(fullSent, TEST_CONFIG);

    expect(p.querySelectorAll('.ext-trans-container')).toHaveLength(0);
    expect(p.querySelectorAll('.ext-trans-fluid-container')).toHaveLength(1);
    expect(p.querySelector('.katex')?.textContent).toBe('x^2');
    expect(p.textContent).toContain('Lee libros auténticos sin romper tu flujo.');
  });

  it('10. Fallo total de red/proveedor: jamás borra palabras ni deja spans .ext-trans-loading colgados', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Error 503: Service Unavailable'));

    document.body.innerHTML = `<article id="readerArticle"><p id="p">Resilient word stays visible.</p></article>`;
    const p = document.getElementById('p')!;
    const tn = p.firstChild as Text;

    const r = document.createRange();
    r.setStart(tn, 10);
    r.setEnd(tn, 14); // "word"
    await executeRangeTranslation(r, TEST_CONFIG);

    expect(p.querySelectorAll('.ext-trans-loading')).toHaveLength(0);
    expect(p.textContent).toBe('Resilient word stays visible.');
  });

  it('11. Traducir la 1ª ocurrencia y luego también la 2ª ocurrencia de la misma palabra mantiene ambas independientes al voltear', async () => {
    mockTranslationEndpoint({ day: 'día' });
    document.body.innerHTML = `<article id="readerArticle"><p id="p">day by day we learn</p></article>`;
    const session = new ContentSession();
    await session.start();

    const p = document.getElementById('p')!;
    const firstText = p.firstChild as Text;
    const r1 = document.createRange();
    r1.setStart(firstText, 0);
    r1.setEnd(firstText, 3);
    await executeRangeTranslation(r1, TEST_CONFIG);
    await waitWordFlip();
    expect(p.textContent).toBe('día by day we learn');

    // Ahora traducir la segunda ocurrencia ("day" después de " by ")
    const tailNode = Array.from(p.childNodes).find(
      (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').includes('day'),
    ) as Text;
    const secondIdx = tailNode.data.indexOf('day');
    const r2 = document.createRange();
    r2.setStart(tailNode, secondIdx);
    r2.setEnd(tailNode, secondIdx + 3);
    await executeRangeTranslation(r2, TEST_CONFIG);
    await waitWordFlip();
    expect(p.textContent).toBe('día by día we learn');

    // Al hacer clic solo sobre el PRIMER "día", solo el primero vuelve a "day"
    const spans = p.querySelectorAll<HTMLElement>('.ext-trans-container');
    expect(spans).toHaveLength(2);
    spans[0]!.click();
    await waitWordFlip();
    expect(p.textContent).toBe('day by día we learn');
  });
});
