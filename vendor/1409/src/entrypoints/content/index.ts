import { defineContentScript } from 'wxt/utils/define-content-script';

import { startContentSession } from '~/page/content-session';

import './style.css';
import '~/page/focus/focus.css';

/**
 * Entrypoint del content script en el manifest. WXT compila UN bundle IIFE
 * sin chunks (los dynamic imports se inlinan), así el modo de fallo "chunk
 * hasheado desaparecido tras actualizar" NO EXISTE aquí: el bundle completo
 * vive en memoria. El único punto de fallo tras una actualización es la
 * mensajería al service worker — degrade visible en services/message-link.
 */
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  allFrames: true,
  cssInjectionMode: 'manifest',
  main(_ctx) {
    void startContentSession();
  },
});
