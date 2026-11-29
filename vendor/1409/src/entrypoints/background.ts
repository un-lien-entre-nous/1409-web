import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';

import type { ExtensionMessage } from '~/core/domain';
import { handleAction } from '~/services/dispatcher';

/**
 * Service worker stateless: el ÚNICO registro es el listener de mensajería.
 * La config se carga fresca por mensaje (nada sobrevive entre suspensiones
 * del worker salvo el caché en memoria y el token dormante de edge-free).
 */
export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: ExtensionMessage, sender, sendResponse: (res: unknown) => void) => {
      void handleAction(message, sender).then(sendResponse);
      return true; // canal abierto para la respuesta async
    },
  );
});
