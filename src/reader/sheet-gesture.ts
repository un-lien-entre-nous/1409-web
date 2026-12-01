/**
 * sheet-gesture.ts — Interacción física 1:1 de arrastre para hojas inferiores
 * (bottom sheets) siguiendo los principios de Emil Kowalski (`gestures` y
 * `apple-design`):
 *  - Fase TRACK: movimiento 1:1 directo sobre `element.style.transform` (sin
 *    variables CSS heredables ni transiciones activas mientras el dedo está abajo).
 *  - Rubber-banding progresivo si se arrastra hacia arriba más allá del tope.
 *  - Opacidad del fondo (`backdrop`) acoplada continuamente al progreso del gesto.
 *  - Fase RELEASE: cierre por distancia (>35%) O velocidad de flick (>0.42 px/ms),
 *    con protección multi-touch y captura de puntero (`setPointerCapture`).
 */

function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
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
  let startY = 0;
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

    activePointerId = e.pointerId;
    startY = e.clientY;
    currentDy = 0;
    samples = [{ y: e.clientY, t: performance.now() }];

    sheetEl.dataset.dragging = '1';
    backdropEl.style.transition = 'none';
    try {
      handleEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  handleEl.addEventListener('pointermove', (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return;
    const rawDy = e.clientY - startY;
    const height = Math.max(240, sheetEl.getBoundingClientRect().height);

    // Hacia abajo: seguimiento 1:1; hacia arriba: resistencia elástica suave
    const dy = rawDy >= 0 ? rawDy : -rubberband(-rawDy, height, 0.35);
    currentDy = dy;

    sheetEl.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;

    const progress = Math.max(0, Math.min(1, dy / height));
    backdropEl.style.opacity = String((1 - progress * 0.85).toFixed(3));

    const now = performance.now();
    samples.push({ y: e.clientY, t: now });
    if (samples.length > 5) samples.shift();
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

    if (cancelled) {
      resetInlineStyles();
      return;
    }

    const now = performance.now();
    const first = samples[0] ?? { y: e.clientY, t: now };
    const dt = Math.max(1, now - first.t);
    const velocity = (e.clientY - first.y) / dt; // px / ms (positivo = hacia abajo)
    const height = Math.max(240, sheetEl.getBoundingClientRect().height);

    const shouldDismiss =
      currentDy > height * 0.34 || (currentDy > 18 && velocity > 0.42);

    resetInlineStyles();
    if (shouldDismiss) {
      onDismiss();
    }
  };

  handleEl.addEventListener('pointerup', (e) => finishGesture(e, false));
  handleEl.addEventListener('pointercancel', (e) => finishGesture(e, true));
}
