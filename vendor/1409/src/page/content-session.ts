import { browser } from 'wxt/browser';

import { DEFAULT_CONFIG } from '~/core/config';
import type { AppConfig } from '~/core/domain';

import { installGestures } from '~/page/gestures/orchestrator';
import {
  PageMemoryController,
  forgetContainerTranslation,
} from '~/page/memory/page-memory';
import { installNavigationWatch } from '~/page/resilience/navigation-watch';
import { createMutationSentinel } from '~/page/resilience/mutation-sentinel';
import { applyStyleConfig } from '~/page/view/styles';
import { disableAutoPage } from '~/page/autopilot/page-auto';
import { revertAllTranslations, setUserRevertHook } from '~/page/view/containers';
import type { TextFocus } from '~/page/focus/text-focus';

const STYLE_KEYS = [
  'transColor',
  'transHoverBg',
  'transHoverRadius',
  'transFontWeight',
  'styleMode',
  'originalMarker',
] as const;

/**
 * Sesión del content script: TODO el estado mutable vive en UN objeto
 * explícito (config viva); los consumidores la reciben por getConfig().
 * Arranque: config → estilos → gestos → vigías genéricos (navegación SPA,
 * mutaciones). Ningún módulo instalado aquí conoce un hostname.
 */
export class ContentSession {
  private config: AppConfig = { ...DEFAULT_CONFIG };
  private focus: TextFocus | null = null;
  private pageMemory = new PageMemoryController();

  readonly getConfig = (): AppConfig => this.config;

  async start(): Promise<void> {
    await this.loadConfig();
    applyStyleConfig(this.config);
    browser.storage.onChanged.addListener(this.onConfigChange);
    setUserRevertHook((el) => {
      const id = el.dataset.ctMemoryId;
      if (id) this.pageMemory.markReverted(id);
      void forgetContainerTranslation(el);
    });
    this.focus = installGestures(this);
    // Navegación same-document real → revolver traducciones al original; el
    // contenido nuevo lo traducen los mecanismos corrientes (autopilot/gesto).
    installNavigationWatch(() => {
      this.focus?.close(false);
      revertAllTranslations();
      this.pageMemory.onNavigate(this.getConfig);
    });
    createMutationSentinel();
    if (this.config.enabled && this.config.persistPageTranslations) {
      void this.pageMemory.restoreForCurrentUrl(this.config);
    }
  }

  private async loadConfig(): Promise<void> {
    const stored = await browser.storage.local.get([
      'enabled',
      'sourceLang',
      'targetLang',
      'persistPageTranslations',
      ...STYLE_KEYS,
    ]);
    Object.assign(this.config, DEFAULT_CONFIG, stored);
  }

  private onConfigChange = (changes: Record<string, { newValue?: unknown }>): void => {
    if (changes.enabled) {
      this.config.enabled = Boolean(changes.enabled.newValue);
      if (!this.config.enabled) {
        disableAutoPage();
        this.focus?.close(false);
        this.pageMemory.stop();
      }
    }
    if (changes.sourceLang) this.config.sourceLang = String(changes.sourceLang.newValue);
    if (changes.targetLang) this.config.targetLang = changes.targetLang.newValue as AppConfig['targetLang'];
    if (changes.persistPageTranslations) {
      this.config.persistPageTranslations = Boolean(changes.persistPageTranslations.newValue);
      if (!this.config.persistPageTranslations) {
        this.pageMemory.stop();
      } else if (this.config.enabled) {
        void this.pageMemory.restoreForCurrentUrl(this.config);
      }
    } else if (changes.enabled && this.config.enabled && this.config.persistPageTranslations) {
      void this.pageMemory.restoreForCurrentUrl(this.config);
    }
    for (const key of STYLE_KEYS) {
      const change = changes[key];
      if (change) {
        (this.config as unknown as Record<string, unknown>)[key] = change.newValue;
      }
    }
    applyStyleConfig(this.config);
  };
}

/** Punto de arranque desde el entrypoint. */
export async function startContentSession(): Promise<void> {
  const session = new ContentSession();
  await session.start();
}
