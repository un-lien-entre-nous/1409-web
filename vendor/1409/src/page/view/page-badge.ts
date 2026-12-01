import { PAGE_BADGE_CLASS } from '~/core/config';

/**
 * Badge flotante estilo Sonner para runs de traducción de página y avisos
 * transitorios. Reutiliza el aviso transitorio activo si ya hay uno en pantalla
 * para evitar apilamientos desordenados en toques rápidos.
 */
export interface PageBadge {
  update(done: number): void;
  finish(failed: number): void;
  cancel(): void;
}

const FADE_OUT_MS = 200;

let activeTransientBadge: HTMLElement | null = null;
let transientHideTimer: ReturnType<typeof setTimeout> | undefined;
let transientRemoveTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleRemoval(badge: HTMLElement, holdMs: number): void {
  setTimeout(() => {
    badge.classList.remove(`${PAGE_BADGE_CLASS}--visible`);
    setTimeout(() => badge.remove(), FADE_OUT_MS);
  }, holdMs);
}

export function createPageBadge(
  totalChunks: number,
  finishLabel: string,
  progressLabel: string,
): PageBadge {
  const badge = document.createElement('div');
  badge.className = PAGE_BADGE_CLASS;
  badge.setAttribute('role', 'status');
  document.body.appendChild(badge);

  const update = (done: number): void => {
    badge.textContent = `${progressLabel} ${done}/${totalChunks}`;
    badge.classList.add(`${PAGE_BADGE_CLASS}--visible`);
  };
  update(0);

  const finish = (failed: number): void => {
    badge.textContent =
      failed === 0
        ? finishLabel
        : `⚠ ${failed} ${failed === 1 ? 'parte no se tradujo' : 'partes no se tradujeron'}`;
    scheduleRemoval(badge, failed === 0 ? 1400 : 3200);
  };
  return { update, finish, cancel: () => badge.remove() };
}

/** Aviso transitorio de estado con re-targeting limpio sin duplicar nodos. */
export function showPageNotice(text: string): void {
  if (transientHideTimer !== undefined) clearTimeout(transientHideTimer);
  if (transientRemoveTimer !== undefined) clearTimeout(transientRemoveTimer);

  let badge = activeTransientBadge;
  if (!badge || !badge.isConnected) {
    badge = document.createElement('div');
    badge.className = PAGE_BADGE_CLASS;
    badge.dataset.transient = '1';
    badge.setAttribute('role', 'status');
    document.body.appendChild(badge);
    activeTransientBadge = badge;
    requestAnimationFrame(() => {
      badge?.classList.add(`${PAGE_BADGE_CLASS}--visible`);
    });
  } else {
    badge.classList.add(`${PAGE_BADGE_CLASS}--visible`);
  }

  badge.textContent = text;

  transientHideTimer = setTimeout(() => {
    badge?.classList.remove(`${PAGE_BADGE_CLASS}--visible`);
    transientRemoveTimer = setTimeout(() => {
      badge?.remove();
      if (activeTransientBadge === badge) activeTransientBadge = null;
    }, FADE_OUT_MS);
  }, 1650);
}
