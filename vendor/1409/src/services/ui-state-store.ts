import { browser } from 'wxt/browser';

/**
 * Estado del PANEL del popup (switches Interfaz/Costo) — claves tipadas de
 * AppConfig escrituras de forma ATÓMICA desde los handlers del popup:
 *  - uiMode: pestaña activa ('' = legado, se infiere de la forma del provider)
 *  - uiCostProvider: último proveedor de costo seleccionado en la UI
 *  - uiLastProxy: último '{frontend}:{engine}' para restaurar al volver
 *  - provider: el backend EFECTIVO — con la semántica elegida por el usuario,
 *    alternar un switch CAMBIA TODO: reasigna también el traductor activo.
 */
export interface PanelState {
  uiMode?: 'proxy' | 'cost' | '';
  uiCostProvider?: string;
  uiLastProxy?: string;
  provider?: string;
}

export async function savePanelState(state: PanelState): Promise<void> {
  await browser.storage.local.set(state);
}

export async function readPanelState(): Promise<{
  uiMode: PanelState['uiMode'];
  uiCostProvider: string;
  uiLastProxy: string;
}> {
  const stored = await browser.storage.local.get(['uiMode', 'uiCostProvider', 'uiLastProxy']);
  return {
    uiMode: (stored['uiMode'] as PanelState['uiMode']) ?? '',
    uiCostProvider: (stored['uiCostProvider'] as string) ?? 'openai',
    uiLastProxy: (stored['uiLastProxy'] as string) ?? 'mozhi:google',
  };
}
