import { PAGE_BADGE_CLASS } from '~/core/config';

/**
 * Badge flotante para los runs de traducción de página y avisos transitorios.
 * Vive fuera del flujo: fixed bottom-right, z-index máximo, pointer-events
 * none (los estilos en content.css). role="status" para lectores de pantalla.
 */
export interface PageBadge {
  update(done: number): void;
  finish(failed: number): void;
  cancel(): void;
}

const FADE_OUT_MS = 250;

/** Oculta y elimina el badge tras `holdMs` en pantalla. */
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
    scheduleRemoval(badge, failed === 0 ? 1500 : 3500);
  };
  return { update, finish, cancel: () => badge.remove() };
}

/** Aviso transitorio de estado (mismos visuales, texto fijo, auto-descarte). */
export function showPageNotice(text: string): void {
  const badge = document.createElement('div');
  badge.className = `${PAGE_BADGE_CLASS} ${PAGE_BADGE_CLASS}--visible`;
  badge.setAttribute('role', 'status');
  badge.textContent = text;
  document.body.appendChild(badge);
  scheduleRemoval(badge, 1800);
}
