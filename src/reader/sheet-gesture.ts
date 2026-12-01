/**
 * sheet-gesture.ts — Interacción física 1:1 de arrastre para hojas inferiores
 * siguiendo los principios de Emil Kowalski (`gestures` y `apple-design`):
 *  - Fase TRACK: movimiento 1:1 directo sobre `element.style.transform` (cero
 *    variables CSS heredables, cero transiciones mientras el dedo está abajo).
 *  - Histéresis inicial de 6px para no interferir con toques simples en botones
 *    del encabezado (`Listo`).
 *  - Rubber-banding progresivo al arrastrar hacia arriba más allá del borde.
 *  - Opacidad del scrim acoplada continuamente al progreso real del gesto.
 *  - Fase RELEASE: proyección de momento exponencial estilo iOS (`apple-design` §6)
 *    sobre una ventana reciente de velocidad (<100ms), evitando falsos flicks si
 *    el usuario detuvo el dedo antes de soltar.
 */

function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** Proyección exponencial de Apple WWDC Fluid Interfaces (px/ms -> px proyectados). */
function projectDisplacement(velocityPxPerMs: number, decelerationRate = 0.996): number {
  return (velocityPxPerMs * decelerationRate) / (1 - decelerationRate);
}

export function attachBottomSheetGesture(opts: {
  handleEl: HTMLElement;
  sheetEl: HTMLElement;
  backdropEl: HTMLElement;
  onDismiss: () => void;
  isEnabled?: () => boolean;
}): void {
  const { handleEl, sheetEl, backdropEl, onDismiss, isEnabled } = opts;

  let activePointerId: number | null = null;
  let draggingCommitted = false;
  let startY = 0;
  let grabOffsetY = 0;
  let currentDy = 0;
  let samples: Array<{ y: number; t: number }> = [];

  const resetInlineStyles = (): void => {
    delete sheetEl.dataset.dragging;
    sheetEl.style.transform = '';
    backdropEl.style.transition = '';
    backdropEl.style.opacity = '';
  };

  handleEl.addEventListener('pointerdown', (e: PointerEvent) => {
    if (activePointerId !== null) return; // Protección multi-touch
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isEnabled && !isEnabled()) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select')) return;

    // Si la hoja estaba animándose a medio vuelo, partir de su posición actual en pantalla
    const liveMatrix = new DOMMatrixReadOnly(getComputedStyle(sheetEl).transform);
    grabOffsetY = Number.isFinite(liveMatrix.m42) && liveMatrix.m42 > 0 ? liveMatrix.m42 : 0;

    activePointerId = e.pointerId;
    draggingCommitted = grabOffsetY > 1;
    startY = e.clientY;
    currentDy = grabOffsetY;
    samples = [{ y: e.clientY, t: performance.now() }];

    if (draggingCommitted) {
      sheetEl.dataset.dragging = '1';
      backdropEl.style.transition = 'none';
      sheetEl.style.transform = `translate3d(0, ${currentDy.toFixed(1)}px, 0)`;
    }
  });

  handleEl.addEventListener('pointermove', (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return;
    const rawDelta = e.clientY - startY;

    if (!draggingCommitted) {
      if (Math.abs(rawDelta) < 6) return;
      draggingCommitted = true;
      sheetEl.dataset.dragging = '1';
      backdropEl.style.transition = 'none';
      try {
        handleEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const totalRawDy = grabOffsetY + rawDelta;
    const height = Math.max(240, sheetEl.getBoundingClientRect().height);

    // Hacia abajo: seguimiento 1:1; hacia arriba: resistencia progresiva rubber-band
    const dy = totalRawDy >= 0 ? totalRawDy : -rubberband(-totalRawDy, height, 0.32);
    currentDy = dy;

    sheetEl.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;

    const progress = Math.max(0, Math.min(1, dy / height));
    backdropEl.style.opacity = String((1 - progress * 0.88).toFixed(3));

    const now = performance.now();
    samples.push({ y: e.clientY, t: now });
    // Conservar únicamente los últimos ~100ms para medir la velocidad real al soltar
    while (samples.length > 2 && now - samples[0]!.t > 100) {
      samples.shift();
    }
  });

  const finishGesture = (e: PointerEvent, cancelled: boolean): void => {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;

    try {
      if (handleEl.hasPointerCapture(e.pointerId)) {
        handleEl.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (!draggingCommitted || cancelled) {
      draggingCommitted = false;
      resetInlineStyles();
      return;
    }
    draggingCommitted = false;

    const now = performance.now();
    samples.push({ y: e.clientY, t: now });
    while (samples.length > 2 && now - samples[0]!.t > 100) {
      samples.shift();
    }

    const first = samples[0] ?? { y: e.clientY, t: now };
    const dt = now - first.t;
    const velocity = dt >= 8 ? (e.clientY - first.y) / dt : 0; // px/ms (positivo = hacia abajo)
    const height = Math.max(240, sheetEl.getBoundingClientRect().height);

    const projectedY = currentDy + projectDisplacement(velocity);
    const shouldDismiss =
      (velocity > 0.38 && currentDy > 14) ||
      (velocity >= -0.08 && projectedY > height * 0.38) ||
      currentDy > height * 0.45;

    resetInlineStyles();
    if (shouldDismiss) {
      onDismiss();
    }
  };

  handleEl.addEventListener('pointerup', (e) => finishGesture(e, false));
  handleEl.addEventListener('pointercancel', (e) => finishGesture(e, true));
}
