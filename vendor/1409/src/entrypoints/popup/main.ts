import { browser } from 'wxt/browser';

import { PRODUCT_NAME } from '~/core/brand';
import { CONFIG_KEYS, DEFAULT_CONFIG } from '~/core/config';
import {
  FRONTEND_CATALOG,
  FRONTENDS,
  isValidEngine,
  normalizeInstanceUrl,
  parseProxyProviderId,
  proxyProviderId,
} from '~/core/frontends';
import type { FrontendId } from '~/core/frontends';
import { LANGUAGES } from '~/core/languages';
import { ACTIONS } from '~/core/domain';
import type { AppConfig, ConnectionTestResult, ProviderId } from '~/core/domain';
import { requiresKey } from '~/services/translation/registry';
import { EFFECTIVE_ROUTE_KEY, readRoute, type EffectiveRoute } from '~/services/route-store';
import { savePanelState } from '~/services/ui-state-store';
import { ensureLlmOriginPermission } from '~/services/llm-permissions';

import './style.css';

/**
 * Popup estándar de 360px (portado desde new_design_popup_standard.html):
 * matriz front-end×motor×instancia, panel de costo dinámico, efecto Fuego
 * Stablo en desvíos por fallo, banner contextual «Sin respuesta» y
 * apariencia completa.
 */

const $ = <T extends HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);

// ---------------------------------------------------------------------------
// Definiciones declarativas de UI
// ---------------------------------------------------------------------------

/**
 * Proveedores de costo OFRECIDOS en el menú. 'Google directo' quedó fuera
 * por decisión del usuario, pero su icono/fields se conservan para renderizar
 * configs guardadas que aún lo traigan (provider='google-free').
 */
const COST_PROVIDERS: Array<{ key: string; id: ProviderId; label: string }> = [
  { key: 'openai', id: 'openai', label: 'LLM' },
  { key: 'azure', id: 'microsoft', label: 'Azure Translator' },
  { key: 'google', id: 'google', label: 'Google Cloud' },
  { key: 'yandex', id: 'yandex-cloud', label: 'Yandex Cloud' },
];

function costProviderId(key: string): ProviderId {
  return (COST_PROVIDERS.find((p) => p.key === key)?.id ?? 'google-free') as ProviderId;
}

function costLabel(key: string): string {
  return COST_PROVIDERS.find((p) => p.key === key)?.label ?? 'Google directo';
}

function costKeyForProvider(provider: ProviderId): string {
  if (provider === 'google-free') return 'google-free';
  return COST_PROVIDERS.find((p) => p.id === provider)?.key ?? 'openai';
}

const MOZHI_FALLBACK_SVG = `<svg class="provider-icon" viewBox="0 0 24 24" fill="none"><rect width="24" height="24" rx="4" fill="#499BFF"/><path d="M6 17V7l6 6 6-6v10" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const LINGVA_SVG = `<svg class="provider-icon" viewBox="0 0 210 210" xmlns="http://www.w3.org/2000/svg"><g transform="matrix(1.3340125,0,0,1.3180561,-28.946798,-23.266825)"><g><rect style="fill:#3cb371;fill-opacity:1;stroke-width:0.420772" width="90" height="90" x="85.370766" y="21.445843" ry="30.319227"/><g transform="scale(0.98945822,1.0106541)" style="fill:#e4f4ea;fill-opacity:1;stroke:none;stroke-width:1.50595"><path d="m 119.77244,48.005419 c -1.86737,-2.469741 -6.02376,-6.324948 -9.21636,-8.975402 l -2.8914,2.710692 c 3.19259,2.891405 7.16827,6.927324 9.03564,9.457303 z M 117.00151,82.34085 V 56.197732 h -12.52942 v 4.27687 h 8.31278 v 21.806011 c 0,2.469741 -1.26499,3.794968 -2.10831,4.397344 0.72285,0.963802 1.86736,2.891405 2.22879,3.975682 0.90356,-1.144515 2.46974,-2.349267 12.46918,-9.216353 -0.42166,-0.903564 -0.9638,-2.650454 -1.20475,-3.794969 z m 33.61258,-6.927324 v 10.78253 h -20.42055 v -10.78253 z m -24.69742,17.047241 h 4.27687 V 90.1115 h 20.42055 v 2.168554 h 4.39734 V 71.498082 h -29.09476 z m 22.70958,-38.190638 c -0.24096,2.529979 -0.54214,5.541859 -0.90357,8.192314 h -12.28847 c 0.60238,-2.409504 1.26499,-5.240671 1.9276,-8.192314 z m 3.3733,8.192314 c 0.4819,-3.855207 0.9638,-8.252551 1.20475,-12.04752 l -3.19259,-0.301188 -0.66261,0.24095 h -11.14396 c 0.54214,-2.289028 1.02404,-4.638295 1.4457,-6.746611 h 17.34843 v -4.035919 h -34.03424 v 4.035919 h 12.10776 c -0.36143,2.108316 -0.78309,4.457583 -1.32523,6.746611 h -8.55374 v 3.915444 h 7.65017 c -0.66261,2.951643 -1.32522,5.78281 -1.98784,8.192314 h -9.9392 v 4.096156 h 38.1304 v -4.096156 z" style="fill:#e4f4ea;fill-opacity:1;stroke-width:1.50595"/></g></g><g><rect style="fill:#e7f5ed;fill-opacity:1;stroke-width:0.420772" width="90" height="90" x="25.447136" y="83.184448" ry="30.319227"/><path style="fill:#3cb371;fill-opacity:1;stroke-width:0.396874" transform="matrix(0.93840962,0.16603043,-0.17042345,0.98670226,37.939196,73.151738)" d="m 62.212277,7.499999 3.554307,8.904602 9.567122,0.628675 -7.370438,6.13202 2.358497,9.293145 -8.109489,-5.114805 -8.109489,5.114804 2.358498,-9.293144 -7.370438,-6.132021 9.567121,-0.628674 z"/><g transform="matrix(0.95061396,0,0,0.95061396,66.090838,-28.284925)" style="fill:#3cb371;fill-opacity:1;stroke:none"><path d="m -12.873615,185.69496 c 6.902593,-2.76882 17.5637656,0.71579 31.41496,-0.11246 l 1.232521,-0.0737 c 0.234764,-0.014 0.818171,-0.10783 1.750216,-0.28136 1.91128,-1.52792 3.616843,-1.57101 5.11669,-0.12927 1.499847,1.44176 1.542935,2.61815 0.129264,4.58752 -1.199961,1.6032 -5.790964,2.64345 -13.773008,3.12076 l -3.6975644,0.22111 c -8.2027702,0.72612 -15.276744,-2.85522 -20.6533586,-0.17765 -2.056739,1.06541 -4.337715,1.79177 -6.842929,3.23741 -1.850051,0.58184 -3.283214,0.25523 -4.299491,-0.97983 -0.891874,-1.12469 -0.917413,-2.5368 -0.07662,-4.23632 3.927088,-9.18783 6.491205,-17.52845 7.692351,-25.02185 1.318529,-7.50042 2.296411,-13.80244 2.933645,-18.90606 0.747598,-5.22803 1.753557,-11.06051 3.0178765,-17.49747 0.9371193,-2.05868 2.3035991,-2.84721 4.0994402,-2.36559 1.9132246,0.47461 2.8156271,1.77538 2.7072086,3.90231 -1.8212127,8.94411 -3.4006398,17.99157 -4.7382824,27.14236 -1.2272781,9.02641 -3.2315849,18.92199 -6.0129189,27.5701 z" style="fill:#3cb371;fill-opacity:1"/></g></g><g><g><path style="fill:#e4f4ea;fill-opacity:1;stroke-width:0.209149" d="m 139.90603,100.08438 -11.64762,11.375 h 16.79314 c 2.03994,0 4.03091,-0.20129 5.9559,-0.58183 l -11.05222,-10.79317 z"/><path style="fill:#e4f4ea;stroke-width:1.21865" d="M 559.05273 466.72461 L 559.05273 629.24414 L 634.64258 553.44922 L 634.64258 466.72461 L 559.05273 466.72461 z " transform="matrix(0.19833647,0,0,0.20073754,21.699046,17.652378)"/></g><g><path style="fill:#3cb371;fill-opacity:1;stroke-width:1.04819" d="M 472.67188 533.07812 L 416.03125 591.7793 L 416.03125 592.02734 L 470.62109 648.60156 C 471.96307 640.52345 472.67188 632.22851 472.67188 623.76367 L 472.67188 533.07812 z " transform="matrix(0.19833647,0,0,0.20073754,21.699046,17.652378)"/><path style="fill:#3cb371;fill-opacity:1;stroke-width:1.21865" d="M 472.12305 553.6543 L 472.12305 629.24414 L 559.05273 629.24414 L 634.4375 553.6543 L 472.12305 553.6543 z " transform="matrix(0.19833647,0,0,0.20073754,21.699046,17.652378)"/></g></g></g></svg>`;

const FRONTEND_ICONS: Record<FrontendId, string> = {
  mozhi: `<img class="provider-icon" data-mozhi-img="1" src="/icons/mozhi.png" alt="">`,
  simplytranslate: `<img class="provider-icon" src="/icons/simplytranslate.png" alt="">`,
  lingva: LINGVA_SVG,
  translite: `<svg class="provider-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="24" height="24" rx="5" fill="#4f46e5"/><path d="M5.5 7.2H14.2M9.8 7.2V17" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round"/><path d="M16.8 6.8L13.4 12.6H16.8L14.2 17.6" stroke="#7dd3fc" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const COST_ICONS: Record<string, string> = {
  openai: `<img class="provider-icon" src="/icons/openai.svg" alt="">`,
  azure: `<img class="provider-icon" src="/icons/azure.svg" alt="">`,
  google: `<img class="provider-icon" src="/icons/google-cloud.svg" alt="">`,
  yandex: `<img class="provider-icon" src="/icons/yandex-cloud.svg" alt="">`,
  'google-free': `<svg class="provider-icon" viewBox="0 0 24 24" fill="none"><rect width="24" height="24" rx="4" fill="#e8f0fe"/><circle cx="12" cy="12" r="7" stroke="#499BFF" stroke-width="2"/><path d="M5 12h14M12 5c-2.5 2.5-2.5 11.5 0 14M12 5c2.5 2.5 2.5 11.5 0 14" stroke="#499BFF" stroke-width="1.6"/></svg>`,
};

const EYE_ICON = `<svg class="eye-icon eye-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg><svg class="eye-icon eye-closed hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

const badge = (label: string) => `<div class="field-badge">${label}</div>`;
const keyInput = (dataKey: string, placeholder: string) =>
  `<div class="input-wrapper">
    <input type="password" class="field-value api-key-input" data-key="${dataKey}" placeholder="${placeholder}" spellcheck="false" autocomplete="off">
    <button type="button" class="eye-toggle-btn" aria-label="Mostrar/Ocultar Clave API">${EYE_ICON}</button>
  </div>`;
const textInput = (dataKey: string, placeholder: string) =>
  `<input type="text" class="field-value" data-key="${dataKey}" placeholder="${placeholder}" spellcheck="false" autocomplete="off">`;

const COST_FIELDS: Record<string, { layout: 'grid-3' | 'grid-2x2'; html: () => string }> = {
  openai: {
    layout: 'grid-2x2',
    html: () => `
      <div class="stacked-field row-top-right" data-cost-slot="param">${badge('Modelo')}${textInput('model', 'gpt-4o-mini')}</div>
      <div class="stacked-field row-bottom-left" data-cost-slot="endpoint">${badge('URL Base')}${textInput('baseUrl', 'https://api.openai.com/v1')}</div>
      <div class="stacked-field row-bottom-right" data-cost-slot="key">${badge('Clave API')}${keyInput('openaiKey', 'sk-...')}</div>`,
  },
  azure: {
    layout: 'grid-3',
    html: () => `
      <div class="stacked-field row-top-right" data-cost-slot="endpoint">${badge('Región')}${textInput('microsoftRegion', 'global / eastus')}</div>
      <div class="stacked-field span-2 row-full" data-cost-slot="key">${badge('Clave API')}${keyInput('microsoftKey', 'Ocp-Apim key')}</div>`,
  },
  google: {
    layout: 'grid-2x2',
    html: () => `
      <div class="stacked-field row-top-right dropdown-container" data-cost-slot="param">${badge('Versión')}
        <div class="field-value" id="googleVersionText" tabindex="0"></div>
        <div class="dropdown-menu">
          <div class="dropdown-item" data-gversion="v2">v2 (Basic)</div>
          <div class="dropdown-item" data-gversion="v3">v3 (Advanced)</div>
        </div>
      </div>
      <div class="stacked-field row-bottom-left" data-cost-slot="endpoint">${badge('Project ID')}${textInput('googleProjectId', 'mi-proyecto')}</div>
      <div class="stacked-field row-bottom-right" data-cost-slot="key">${badge('Clave API')}${keyInput('googleKey', 'AIza...')}</div>`,
  },
  yandex: {
    layout: 'grid-3',
    html: () => `
      <div class="stacked-field row-top-right" data-cost-slot="endpoint">${badge('ID Carpeta')}${textInput('yandexFolderId', 'b1g...')}</div>
      <div class="stacked-field span-2 row-full" data-cost-slot="key">${badge('Clave API')}${keyInput('yandexKey', 'AQVN...')}</div>`,
  },
  'google-free': {
    layout: 'grid-3',
    html: () => `
      <div class="stacked-field row-top-right"><div class="field-value" title="Google directo (gtx) — sin configuración">Google directo (gtx)</div></div>`,
  },
};

const STABLO_FIRE_PARTICLES: ReadonlyArray<readonly [number, number]> = [
  [0.566706, 45.5], [0.771826, 34.5], [0.280229, 13.6], [0.303622, 91.8], [0.151019, 93.8],
  [0.0298624, 21.5], [0.67807, 34.0], [0.131436, 75.3], [0.542706, 81.2], [0.0172165, 30.3],
  [0.379787, 77.0], [0.419721, 72.9], [0.0459343, 94.0], [0.331203, 94.0], [0.378329, 38.6],
  [0.815228, 54.9], [0.242671, 19.4], [0.364627, 6.8], [0.180914, 47.6], [0.784081, 10.5],
  [0.916434, 76.7], [0.470177, 6.0], [0.744625, 58.6], [0.0896426, 55.4], [0.787429, 46.8],
  [0.712358, 64.1], [0.899488, 25.3], [0.252095, 56.7], [0.503175, 83.5], [0.865332, 76.7],
  [0.08824, 91.1], [0.608929, 14.2], [0.0221472, 39.8], [0.104372, 32.5], [0.195799, 23.6],
  [0.737499, 73.5], [0.967788, 64.1], [0.84266, 43.5], [0.379509, 38.6], [0.405455, 33.6],
  [0.221472, 60.5], [0.408852, 39.4], [0.883858, 32.7], [0.416094, 90.4], [0.802862, 9.6],
  [0.920331, 49.7], [0.716519, 73.6], [0.460658, 27.1], [0.718607, 25.5], [0.698808, 58.2],
];

const SLOT_ANIM_CLASSES = [
  'is-slot-failing',
  'is-slot-firing',
  'is-slot-fire-out',
  'is-slot-fire-instant',
  'is-slot-concealed',
  'is-slot-settled',
];

const FIRE_TIMINGS = {
  enterDelay: 220,
  hideDelay: 460,
  commitDelay: 940,
  exitDelay: 1140,
  cleanupDelay: 1620,
} as const;

// ---------------------------------------------------------------------------
// Estado de UI
// ---------------------------------------------------------------------------

interface UiState {
  mode: 'proxy' | 'cost';
  frontend: FrontendId;
  engine: string;
  costProvider: string;
}

const state: UiState = {
  mode: 'proxy',
  frontend: 'mozhi',
  engine: FRONTEND_CATALOG.mozhi.defaultEngine,
  costProvider: 'openai',
};

let config: AppConfig = { ...DEFAULT_CONFIG };
let fallbackTimers: ReturnType<typeof setTimeout>[] = [];
let activeErrorMsg: string | null = null;

const els = {
  mainToggle: $('#mainToggle') as HTMLElement,
  settingsBtn: $('#settingsBtn') as HTMLButtonElement,
  sourceText: $('#sourceLangText') as HTMLElement,
  targetText: $('#targetLangText') as HTMLElement,
  frontendSwitch: $('#frontendSwitch') as HTMLElement,
  costSwitch: $('#costSwitch') as HTMLElement,
  frontendActions: $('#frontendActions') as HTMLElement,
  costActions: $('#costActions') as HTMLElement,
  providerContainer: $('#providerContainer') as HTMLElement,
  engineContainer: $('#engineContainer') as HTMLElement,
  instanceContainer: $('#instanceContainer') as HTMLElement,
  costProviderContainer: $('#costProviderContainer') as HTMLElement,
  currentFrontendText: $('#currentFrontendText') as HTMLElement,
  currentFrontendIcon: $('#currentFrontendIcon') as HTMLElement,
  frontendMenu: $('#frontendMenu') as HTMLElement,
  currentEngineText: $('#currentEngineText') as HTMLElement,
  engineMenu: $('#engineMenu') as HTMLElement,
  instanceInput: $('#instanceInput') as HTMLInputElement,
  instanceMenuItems: $('#instanceMenuItems') as HTMLElement,
  costProviderMenu: $('#costProviderMenu') as HTMLElement,
  currentCostProviderText: $('#currentCostProviderText') as HTMLElement,
  currentCostProviderIcon: $('#currentCostProviderIcon') as HTMLElement,
  costDynamicFields: $('#costDynamicFields') as HTMLElement,
  frontendError: $('#frontendError') as HTMLButtonElement,
  frontendErrorText: $('#frontendErrorText') as HTMLElement,
  costError: $('#costError') as HTMLButtonElement,
  costErrorText: $('#costErrorText') as HTMLElement,
  appearanceToggle: $('#appearanceToggle') as HTMLElement,
  appearanceArrow: $('#appearanceArrow') as HTMLElement,
  appearanceBody: $('#appearanceBody') as HTMLElement,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let debounceTimer: ReturnType<typeof setTimeout>;
function debounce(fn: () => void): void {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(fn, 500);
}

const hostOf = (url: string): string => url.replace(/^https?:\/\//, '');

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function normalizeText(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function rgbToHex(value: string): string | null {
  const match = value.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match?.[1]) return null;
  return (
    '#' +
    [match[1]!, match[2] ?? '0', match[3] ?? '0']
      .map((c) => parseInt(c).toString(16).padStart(2, '0'))
      .join('')
  );
}

function attachMozhiFallbacks(root: HTMLElement | null): void {
  if (!root) return;
  root.querySelectorAll<HTMLImageElement>('img[data-mozhi-img]').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        img.outerHTML = MOZHI_FALLBACK_SVG;
      },
      { once: true },
    );
  });
}

function saveStorage(entries: Record<string, unknown>): Promise<void> {
  return browser.storage.local.set(entries);
}

async function saveProxyProvider(): Promise<void> {
  const id = proxyProviderId(state.frontend, state.engine);
  config.provider = id;
  await savePanelState({ provider: id, uiMode: 'proxy', uiLastProxy: id });
}

// ---------------------------------------------------------------------------
// Banner contextual de error («Sin respuesta»)
// ---------------------------------------------------------------------------

function renderErrorBanner(message: string | null): void {
  activeErrorMsg = message;
  const showFrontendErr = message !== null && state.mode === 'proxy';
  const showCostErr = message !== null && state.mode === 'cost';

  els.frontendError.classList.toggle('hidden', !showFrontendErr);
  els.costError.classList.toggle('hidden', !showCostErr);

  const label = message?.trim() || 'Sin respuesta';
  if (!showFrontendErr) {
    els.frontendError.classList.remove('is-retrying');
    els.frontendErrorText.textContent = 'Sin respuesta';
  } else {
    els.frontendErrorText.textContent = label;
    els.frontendError.title = `${label} — clic para reintentar`;
  }

  if (!showCostErr) {
    els.costError.classList.remove('is-retrying');
    els.costErrorText.textContent = 'Sin respuesta';
  } else {
    els.costErrorText.textContent = label;
    els.costError.title = `${label} — clic para reintentar`;
  }
}

function retryActiveError(): void {
  const isProxy = state.mode === 'proxy';
  const box = isProxy ? els.frontendError : els.costError;
  const textEl = isProxy ? els.frontendErrorText : els.costErrorText;
  box.classList.add('is-retrying');
  textEl.textContent = 'Reintentando…';
  void testConnection();
}

// ---------------------------------------------------------------------------
// Motor de animación Fuego Stablo (único efecto)
// ---------------------------------------------------------------------------

function ensureSlotFire(root: HTMLElement | null): void {
  if (!root) return;
  const particlesHtml = STABLO_FIRE_PARTICLES
    .map(([delay, left]) => `<div class="particle" style="animation-delay: -${delay}s; left: ${left}%;"></div>`)
    .join('');

  root.querySelectorAll<HTMLElement>('.provider-dropdown-container, .stacked-field').forEach((slot) => {
    if (!slot.querySelector('.fire-container')) {
      const container = document.createElement('div');
      container.className = 'fire-container';
      container.setAttribute('aria-hidden', 'true');
      container.innerHTML = particlesHtml;
      slot.appendChild(container);
    }
  });
}

function cancelFireAnimation(): void {
  fallbackTimers.forEach((id) => clearTimeout(id));
  fallbackTimers = [];

  [els.frontendActions, els.costActions].forEach((grid) => {
    grid.classList.remove('is-animating');
    grid.querySelectorAll<HTMLElement>('.provider-dropdown-container, .stacked-field').forEach((el) => {
      el.classList.remove(...SLOT_ANIM_CLASSES);
    });
  });
}

interface FireAnimationSpec {
  grid: HTMLElement;
  afterGrid?: HTMLElement;
  getInitialSlots: () => HTMLElement[];
  onCommit?: () => void;
  getAfterCommitSlots?: () => HTMLElement[];
  onFinish?: () => void;
}

function runFireSlotAnimation(spec: FireAnimationSpec): void {
  cancelFireAnimation();
  const startSlots = spec.getInitialSlots();
  if (!spec.grid || startSlots.length === 0) {
    spec.onCommit?.();
    spec.onFinish?.();
    return;
  }

  ensureSlotFire(spec.grid);
  let activeSlots = startSlots;
  let activeGrid = spec.grid;

  void spec.grid.offsetWidth;
  spec.grid.classList.add('is-animating');
  activeSlots.forEach((el) => el.classList.add('is-slot-failing'));

  const queue = (delay: number, fn: () => void) => {
    fallbackTimers.push(setTimeout(fn, delay));
  };

  queue(FIRE_TIMINGS.enterDelay, () => {
    activeSlots.forEach((el) => {
      el.classList.remove('is-slot-failing');
      el.classList.add('is-slot-firing');
    });
  });

  queue(FIRE_TIMINGS.hideDelay, () => {
    activeSlots.forEach((el) => el.classList.add('is-slot-concealed'));
  });

  queue(FIRE_TIMINGS.commitDelay, () => {
    spec.onCommit?.();

    const targetGrid = spec.afterGrid ?? spec.grid;
    if (targetGrid !== spec.grid) {
      spec.grid.classList.remove('is-animating');
      targetGrid.classList.add('is-animating');
    }
    ensureSlotFire(targetGrid);

    const nextSlots = spec.getAfterCommitSlots ? spec.getAfterCommitSlots() : activeSlots;
    const slotsReplaced =
      nextSlots.length !== activeSlots.length ||
      nextSlots.some((el, i) => el !== activeSlots[i]);

    if (slotsReplaced) {
      activeSlots.forEach((el) => el.classList.remove(...SLOT_ANIM_CLASSES));
      nextSlots.forEach((el) =>
        el.classList.add('is-slot-firing', 'is-slot-fire-instant', 'is-slot-concealed'),
      );
      activeSlots = nextSlots;
      activeGrid = targetGrid;
    }
  });

  queue(FIRE_TIMINGS.exitDelay, () => {
    activeSlots.forEach((el) => el.classList.remove('is-slot-fire-instant', 'is-slot-concealed'));
    void activeGrid.offsetWidth;
    activeSlots.forEach((el) => el.classList.add('is-slot-fire-out', 'is-slot-settled'));
  });

  queue(FIRE_TIMINGS.cleanupDelay, () => {
    startSlots.forEach((el) => el.classList.remove(...SLOT_ANIM_CLASSES));
    activeSlots.forEach((el) => el.classList.remove(...SLOT_ANIM_CLASSES));
    spec.grid.classList.remove('is-animating');
    spec.afterGrid?.classList.remove('is-animating');
    fallbackTimers = [];
    spec.onFinish?.();
  });
}

// ---------------------------------------------------------------------------
// Idiomas
// ---------------------------------------------------------------------------

function buildLangList(container: HTMLElement, selected: string, excludeAuto = false): void {
  const langs = excludeAuto ? LANGUAGES.filter((l) => l.code !== 'auto') : LANGUAGES;
  container.innerHTML = langs
    .map((l) => {
      const searchStr = escapeHtml(`${l.code} ${l.name} ${l.aliases ?? ''}`);
      return `<div class="dropdown-item${l.code === selected ? ' active' : ''}" data-code="${l.code}" data-search="${searchStr}">${l.name}</div>`;
    })
    .join('');
  const box = container.parentElement?.parentElement?.querySelector('.select-box');
  if (box) box.textContent = langs.find((l) => l.code === selected)?.name ?? selected;
}

function bindLangColumn(
  listSel: string,
  searchSel: string,
  textEl: HTMLElement,
  storageKey: 'sourceLang' | 'targetLang',
): void {
  const list = $(listSel);
  const search = $(searchSel) as HTMLInputElement;
  if (!list || !search) return;

  search.addEventListener('input', () => {
    const query = normalizeText((search.value ?? '').trim());
    list.querySelectorAll<HTMLElement>('.dropdown-item').forEach((item) => {
      const haystack = normalizeText(item.dataset.search || item.textContent || '');
      item.style.display = haystack.includes(query) ? 'flex' : 'none';
    });
  });

  list.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.dropdown-item');
    if (!item) return;
    textEl.textContent = item.textContent;
    list.querySelectorAll<HTMLElement>('.dropdown-item').forEach((el) => {
      el.classList.remove('active');
      el.style.display = 'flex';
    });
    item.classList.add('active');
    search.value = '';
    cancelFireAnimation();
    renderErrorBanner(null);
    void saveStorage({ [storageKey]: item.dataset.code });
    void testConnection();
  });
}

// ---------------------------------------------------------------------------
// Panel front-ends
// ---------------------------------------------------------------------------

function renderFrontendMenu(): void {
  els.frontendMenu.innerHTML = FRONTENDS.map(
    (f) =>
      `<div class="dropdown-item${f.id === state.frontend ? ' active' : ''}" data-frontend="${f.id}">${FRONTEND_ICONS[f.id]}<span>${f.name}</span></div>`,
  ).join('');
  const spec = FRONTEND_CATALOG[state.frontend];
  els.currentFrontendText.textContent = spec.name;
  els.currentFrontendIcon.innerHTML = FRONTEND_ICONS[state.frontend];
  attachMozhiFallbacks(els.frontendMenu);
  attachMozhiFallbacks(els.currentFrontendIcon);
}

function renderEngineMenu(): void {
  const spec = FRONTEND_CATALOG[state.frontend];
  els.engineMenu.innerHTML = spec.engines
    .map((e) => {
      const active = e.id === state.engine ? ' active' : '';
      return `<div class="dropdown-item${active}" data-engine="${e.id}">${e.label}</div>`;
    })
    .join('');
  const current = spec.engines.find((e) => e.id === state.engine);
  els.currentEngineText.textContent = current?.label ?? state.engine;
}

function renderInstanceItems(current: string, query: string): void {
  const spec = FRONTEND_CATALOG[state.frontend];
  const q = query.toLowerCase().trim();
  const matches = spec.instances.filter(
    (u) => !q || u.toLowerCase().includes(q) || hostOf(u).toLowerCase().includes(q),
  );
  let html = matches
    .map(
      (u) =>
        `<div class="dropdown-item${normalizeInstanceUrl(u) === current ? ' active' : ''}" data-instance="${u}">${escapeHtml(hostOf(u))}</div>`,
    )
    .join('');
  const normQ = q ? normalizeInstanceUrl(q).toLowerCase() : '';
  const hasExact =
    Boolean(q) &&
    spec.instances.some(
      (u) => normalizeInstanceUrl(u).toLowerCase() === normQ || hostOf(u).toLowerCase() === q,
    );
  if (q && !hasExact) {
    html += `<div class="dropdown-item" data-custom="1">Usar «${escapeHtml(query.trim())}»</div>`;
  }
  els.instanceMenuItems.innerHTML = html;
}

function renderInstanceUI(overrideInstance?: string): void {
  const spec = FRONTEND_CATALOG[state.frontend];
  const current = normalizeInstanceUrl(
    overrideInstance ?? (config.proxyInstances[state.frontend] || spec.defaultInstance),
  );
  els.instanceInput.value = current;
  renderInstanceItems(current, '');
}

function bindFrontendPanel(): void {
  els.frontendMenu.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.dropdown-item');
    if (!item?.dataset.frontend) return;
    cancelFireAnimation();
    renderErrorBanner(null);
    state.frontend = item.dataset.frontend as FrontendId;
    if (!isValidEngine(state.frontend, state.engine)) {
      state.engine = FRONTEND_CATALOG[state.frontend].defaultEngine;
    }
    renderFrontendMenu();
    renderEngineMenu();
    renderInstanceUI();
    void saveProxyProvider().then(() => void testConnection());
  });

  els.engineMenu.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.dropdown-item');
    if (!item?.dataset.engine) return;
    cancelFireAnimation();
    renderErrorBanner(null);
    state.engine = item.dataset.engine;
    renderEngineMenu();
    void saveProxyProvider().then(() => void testConnection());
  });

  const commitInstance = async (raw: string): Promise<void> => {
    const norm = normalizeInstanceUrl(raw);
    if (!norm) return;
    cancelFireAnimation();
    renderErrorBanner(null);
    els.instanceInput.value = norm;
    const instances = { ...config.proxyInstances, [state.frontend]: norm };
    config.proxyInstances = instances;
    await saveStorage({ proxyInstances: instances });
    renderInstanceItems(norm, '');
    void testConnection();
  };

  els.instanceInput.addEventListener('input', () => {
    renderInstanceItems(
      normalizeInstanceUrl(config.proxyInstances[state.frontend] || ''),
      els.instanceInput.value,
    );
  });

  els.instanceInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commitInstance(els.instanceInput.value);
    } else if (e.key === 'Escape') {
      renderInstanceUI();
    }
  });

  els.instanceMenuItems.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.dropdown-item');
    if (!item) return;
    if (item.dataset.custom) {
      void commitInstance(els.instanceInput.value);
      return;
    }
    if (item.dataset.instance) {
      void commitInstance(item.dataset.instance);
    }
  });
}

// ---------------------------------------------------------------------------
// Panel costo
// ---------------------------------------------------------------------------

function renderCostProviderMenu(): void {
  els.costProviderMenu.innerHTML = COST_PROVIDERS.map(
    (p) =>
      `<div class="dropdown-item${p.key === state.costProvider ? ' active' : ''}" data-cprovider="${p.key}">${COST_ICONS[p.key]}<span>${p.label}</span></div>`,
  ).join('');
  els.currentCostProviderText.textContent = costLabel(state.costProvider);
  els.currentCostProviderIcon.innerHTML = COST_ICONS[state.costProvider] ?? '';
}

function syncGoogleVersionUI(): void {
  const text = $('#googleVersionText');
  if (!text) return;
  const version = config.googleApiVersion === 'v3' ? 'v3' : 'v2';
  text.textContent = version === 'v3' ? 'v3 (Advanced)' : 'v2 (Basic)';
  els.costDynamicFields.querySelectorAll('[data-gversion]').forEach((el) => {
    el.classList.toggle('active', (el as HTMLElement).dataset.gversion === version);
  });
}

function renderCostFields(): void {
  const def = COST_FIELDS[state.costProvider] ?? COST_FIELDS['openai']!;
  els.costActions.classList.remove('grid-3', 'grid-2x2');
  els.costActions.classList.add(def.layout);
  els.costDynamicFields.innerHTML = def.html();

  els.costDynamicFields.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((input) => {
    input.value = String(config[input.dataset.key as keyof AppConfig] ?? '');
  });

  syncGoogleVersionUI();
  bindEyeToggles();
  ensureSlotFire(els.costActions);
}

function bindEyeToggles(): void {
  els.costDynamicFields.querySelectorAll<HTMLButtonElement>('.eye-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const wrapper = btn.closest('.input-wrapper')!;
      const input = wrapper.querySelector('.api-key-input') as HTMLInputElement;
      const open = btn.querySelector<HTMLElement>('.eye-open')!;
      const closed = btn.querySelector<HTMLElement>('.eye-closed')!;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      open.classList.toggle('hidden', show);
      closed.classList.toggle('hidden', !show);
    });
  });
}

async function saveCostGroup(): Promise<void> {
  const entries: Record<string, string> = {};
  els.costDynamicFields.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((input) => {
    entries[input.dataset.key!] = input.value.trim();
  });
  await saveStorage(entries);
  Object.assign(config, entries);
  void testConnection();
}

function bindCostPanel(): void {
  els.costProviderMenu.addEventListener('click', async (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.dropdown-item');
    if (!item?.dataset.cprovider) return;
    cancelFireAnimation();
    renderErrorBanner(null);
    state.costProvider = item.dataset.cprovider;
    renderCostProviderMenu();
    renderCostFields();
    const id = costProviderId(state.costProvider);
    config.provider = id;
    await savePanelState({ provider: id, uiMode: 'cost', uiCostProvider: state.costProvider });
    void testConnection();
  });

  els.costDynamicFields.addEventListener('input', (e) => {
    const field = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-key]');
    if (!field) return;
    if (field.dataset.key === 'baseUrl') void ensureLlmOriginPermission(field.value);
    debounce(() => void saveCostGroup());
  });

  els.costDynamicFields.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-gversion]');
    if (!item) return;
    cancelFireAnimation();
    renderErrorBanner(null);
    config.googleApiVersion = item.dataset.gversion!;
    void saveStorage({ googleApiVersion: config.googleApiVersion }).then(() => {
      syncGoogleVersionUI();
      void testConnection();
    });
  });
}

// ---------------------------------------------------------------------------
// Ruta efectiva (Fuego Stablo en vivo cuando hubo desvío)
// ---------------------------------------------------------------------------

function allCostSlots(): HTMLElement[] {
  return [
    els.costProviderContainer,
    ...els.costActions.querySelectorAll<HTMLElement>('#costDynamicFields .stacked-field'),
  ];
}

function allProxySlots(): HTMLElement[] {
  return [els.providerContainer, els.engineContainer, els.instanceContainer];
}

function engineLabelFor(frontend: FrontendId, engine: string): string {
  return FRONTEND_CATALOG[frontend].engines.find((e) => e.id === engine)?.label ?? engine;
}

function applyRouteFallback(route: EffectiveRoute | null): void {
  if (!route) return;
  if (route.requested !== config.provider) return;

  const parsedEff = parseProxyProviderId(route.effective as string);
  const currentShownInstance = normalizeInstanceUrl(els.instanceInput.value);
  const routeInstance = route.instance ? normalizeInstanceUrl(route.instance) : '';

  const providerDiffers = route.effective !== route.requested;
  const instanceDiffers = Boolean(
    parsedEff &&
      state.mode === 'proxy' &&
      routeInstance &&
      routeInstance !== currentShownInstance,
  );

  if (!providerDiffers && !instanceDiffers) {
    renderErrorBanner(null);
    return;
  }

  renderErrorBanner(null);

  if (parsedEff && isValidEngine(parsedEff.frontend, parsedEff.engine)) {
    const targetFrontend = parsedEff.frontend;
    const targetEngine = parsedEff.engine;
    const targetInstance = routeInstance || FRONTEND_CATALOG[targetFrontend].defaultInstance;

    const commitProxyView = () => {
      state.frontend = targetFrontend;
      state.engine = targetEngine;
      renderFrontendMenu();
      renderEngineMenu();
      renderInstanceUI(targetInstance);
      if (state.mode !== 'proxy') {
        setMode('proxy', { persist: false, keepAnimation: true });
      }
    };

    if (state.mode === 'cost') {
      runFireSlotAnimation({
        grid: els.costActions,
        afterGrid: els.frontendActions,
        getInitialSlots: allCostSlots,
        onCommit: commitProxyView,
        getAfterCommitSlots: allProxySlots,
      });
      return;
    }

    const frontendChanged = targetFrontend !== state.frontend;
    const engineLabelChanged =
      engineLabelFor(targetFrontend, targetEngine) !== engineLabelFor(state.frontend, state.engine);
    const instanceChanged = frontendChanged || targetInstance !== currentShownInstance;
    const changedSlots = [
      frontendChanged ? els.providerContainer : null,
      engineLabelChanged ? els.engineContainer : null,
      instanceChanged ? els.instanceContainer : null,
    ].filter((el): el is HTMLElement => el !== null);

    if (changedSlots.length === 0) return;

    runFireSlotAnimation({
      grid: els.frontendActions,
      getInitialSlots: () => changedSlots,
      onCommit: commitProxyView,
    });
    return;
  }

  // Fallback hacia un proveedor estático (ej. 'google-free')
  const targetCostKey = costKeyForProvider(route.effective);
  const commitCostView = () => {
    state.costProvider = targetCostKey;
    renderCostProviderMenu();
    if (state.mode !== 'cost') {
      setMode('cost', { persist: false, keepAnimation: true });
    } else {
      renderCostFields();
    }
  };

  if (state.mode === 'proxy') {
    runFireSlotAnimation({
      grid: els.frontendActions,
      afterGrid: els.costActions,
      getInitialSlots: allProxySlots,
      onCommit: commitCostView,
      getAfterCommitSlots: allCostSlots,
    });
    return;
  }

  runFireSlotAnimation({
    grid: els.costActions,
    getInitialSlots: allCostSlots,
    onCommit: commitCostView,
    getAfterCommitSlots: allCostSlots,
  });
}

function bindRouteWatcher(): void {
  void readRoute().then(applyRouteFallback);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const change = changes[EFFECTIVE_ROUTE_KEY];
    if (change?.newValue) applyRouteFallback(change.newValue as EffectiveRoute);
  });
}

// ---------------------------------------------------------------------------
// Test de conexión
// ---------------------------------------------------------------------------

const AUTH_ERROR_RE = /401|403|invalid|token|key|unauthorized|credencial|quota/i;

async function testConnection(): Promise<void> {
  const provider = config.provider;
  if (requiresKey(provider)) {
    const needed: Record<string, string[]> = {
      openai: ['openaiKey'],
      google: ['googleKey'],
      'yandex-cloud': ['yandexKey'],
    };
    const fields = needed[provider as string] ?? [];
    if (fields.some((f) => !String(config[f as keyof AppConfig] ?? '').trim())) {
      renderErrorBanner('Faltan credenciales');
      return;
    }
  }
  try {
    const result = (await browser.runtime.sendMessage({
      action: ACTIONS.TEST_CONNECTION,
    })) as ConnectionTestResult | null;

    if (result?.ok) {
      renderErrorBanner(null);
      if (state.mode === 'proxy' && result.effectiveInstance) {
        const nextInst = normalizeInstanceUrl(result.effectiveInstance);
        const shown = normalizeInstanceUrl(els.instanceInput.value);
        if (nextInst && nextInst !== shown) {
          runFireSlotAnimation({
            grid: els.frontendActions,
            getInitialSlots: () => [els.instanceContainer],
            onCommit: () => {
              const instances = { ...config.proxyInstances, [state.frontend]: nextInst };
              config.proxyInstances = instances;
              renderInstanceUI(nextInst);
              void saveStorage({ proxyInstances: instances });
            },
          });
        }
      }
      return;
    }

    const errMsg = result?.label?.trim() || 'Sin respuesta';
    if (state.mode === 'cost' && AUTH_ERROR_RE.test(errMsg)) {
      const keySlot = els.costActions.querySelector<HTMLElement>('[data-cost-slot="key"]');
      if (keySlot) {
        runFireSlotAnimation({
          grid: els.costActions,
          getInitialSlots: () => [keySlot],
          onFinish: () => renderErrorBanner(errMsg),
        });
        return;
      }
    }
    renderErrorBanner(errMsg);
  } catch {
    renderErrorBanner('Error de conexión');
  }
}

// ---------------------------------------------------------------------------
// Modos y arranque
// ---------------------------------------------------------------------------

function setMode(
  mode: UiState['mode'],
  opts: { persist?: boolean; keepAnimation?: boolean } = {},
): void {
  if (!opts.keepAnimation) {
    cancelFireAnimation();
  }
  state.mode = mode;
  const proxyActive = mode === 'proxy';
  els.frontendSwitch.classList.toggle('active', proxyActive);
  els.frontendSwitch.setAttribute('aria-checked', String(proxyActive));
  els.frontendActions.classList.toggle('hidden', !proxyActive);
  els.costSwitch.classList.toggle('active', !proxyActive);
  els.costSwitch.setAttribute('aria-checked', String(!proxyActive));
  els.costActions.classList.toggle('hidden', proxyActive);

  if (!opts.keepAnimation) {
    renderErrorBanner(null);
  } else if (activeErrorMsg !== null) {
    renderErrorBanner(activeErrorMsg);
  }

  if (opts.persist) {
    if (proxyActive) {
      void saveProxyProvider();
    } else {
      const id = costProviderId(state.costProvider);
      config.provider = id;
      void savePanelState({ provider: id, uiMode: 'cost', uiCostProvider: state.costProvider });
    }
  }
  if (!proxyActive) renderCostFields();
}

function deriveStateFromConfig(): void {
  const current = parseProxyProviderId(config.provider as string);
  const last =
    parseProxyProviderId(config.uiLastProxy || '') ??
    parseProxyProviderId(DEFAULT_CONFIG.uiLastProxy);
  const shownProxy =
    current && isValidEngine(current.frontend, current.engine)
      ? current
      : last && isValidEngine(last.frontend, last.engine)
        ? last
        : null;
  if (shownProxy) {
    state.frontend = shownProxy.frontend;
    state.engine = shownProxy.engine;
  }

  if (config.provider === 'google-free') {
    state.costProvider = 'google-free';
  } else {
    const byProvider = COST_PROVIDERS.find((p) => p.id === config.provider);
    if (byProvider) {
      state.costProvider = byProvider.key;
    } else if (COST_PROVIDERS.some((p) => p.key === config.uiCostProvider)) {
      state.costProvider = config.uiCostProvider;
    } else {
      state.costProvider = 'openai';
    }
  }

  if (config.uiMode === 'cost' || config.uiMode === 'proxy') {
    state.mode = config.uiMode;
  } else {
    state.mode = current ? 'proxy' : 'cost';
  }
}

async function loadPopupConfig(): Promise<void> {
  const stored = (await browser.storage.local.get([...CONFIG_KEYS])) as Record<string, unknown>;
  config = { ...DEFAULT_CONFIG };
  for (const key of CONFIG_KEYS) {
    if (stored[key] !== undefined) (config as unknown as Record<string, unknown>)[key] = stored[key];
  }

  deriveStateFromConfig();

  buildLangList($('#sourceLangList')!, config.sourceLang);
  buildLangList($('#targetLangList')!, config.targetLang, true);
  els.sourceText.textContent =
    LANGUAGES.find((l) => l.code === config.sourceLang)?.name ?? config.sourceLang;
  els.targetText.textContent =
    LANGUAGES.find((l) => l.code === config.targetLang)?.name ?? config.targetLang;
  setMainToggleUi(config.enabled);

  renderFrontendMenu();
  renderEngineMenu();
  renderInstanceUI();
  ensureSlotFire(els.frontendActions);
  renderCostProviderMenu();
  setMode(state.mode);

  loadAppearance();
  bindListeners();
  bindRouteWatcher();
}

// ---------------------------------------------------------------------------
// Interruptores, opciones, apariencia y listeners globales
// ---------------------------------------------------------------------------

function setMainToggleUi(enabled: boolean): void {
  els.mainToggle.classList.toggle('is-on', enabled);
  els.mainToggle.classList.toggle('is-off', !enabled);
  els.mainToggle.setAttribute('aria-checked', String(enabled));
  els.mainToggle.querySelector('.on')?.classList.toggle('active', enabled);
  els.mainToggle.querySelector('.off')?.classList.toggle('active', !enabled);

  if (!enabled) {
    cancelFireAnimation();
  }
}

async function openOptionsPage(): Promise<void> {
  if (typeof browser.runtime.openOptionsPage === 'function') {
    try {
      await browser.runtime.openOptionsPage();
      return;
    } catch {
      // fallback a apertura directa
    }
  }
  const getUrl = (browser.runtime as unknown as { getURL?: (path: string) => string }).getURL;
  const url = typeof getUrl === 'function' ? getUrl('/options.html') : 'options.html';
  window.open(url, '_blank', 'noopener');
}

function loadAppearance(): void {
  const styleMode = $('#styleMode') as HTMLSelectElement;
  const originalMarker = $('#originalMarker') as HTMLSelectElement;
  const transColor = $('#transColor') as HTMLInputElement;
  const transColorHex = $('#transColorHex') as HTMLInputElement;
  const transHoverBg = $('#transHoverBg') as HTMLInputElement;
  const transHoverBgHex = $('#transHoverBgHex') as HTMLInputElement;
  const radius = $('#transHoverRadius') as HTMLInputElement;
  const weight = $('#transFontWeight') as HTMLSelectElement;

  styleMode.value = config.styleMode;
  originalMarker.value = config.originalMarker;
  transColor.value = rgbToHex(config.transColor) || config.transColor;
  transColorHex.value = config.transColor;
  transHoverBg.value = rgbToHex(config.transHoverBg) || '#000000';
  transHoverBgHex.value = config.transHoverBg;
  radius.value = String(parseInt(config.transHoverRadius) || 3);
  weight.value = config.transFontWeight;
}

function bindAppearance(): void {
  const styleMode = $('#styleMode') as HTMLSelectElement;
  const originalMarker = $('#originalMarker') as HTMLSelectElement;
  const transColor = $('#transColor') as HTMLInputElement;
  const transColorHex = $('#transColorHex') as HTMLInputElement;
  const transHoverBg = $('#transHoverBg') as HTMLInputElement;
  const transHoverBgHex = $('#transHoverBgHex') as HTMLInputElement;
  const radius = $('#transHoverRadius') as HTMLInputElement;
  const weight = $('#transFontWeight') as HTMLSelectElement;

  styleMode.addEventListener('change', () => void saveStorage({ styleMode: styleMode.value }));
  originalMarker.addEventListener('change', () => void saveStorage({ originalMarker: originalMarker.value }));

  async function saveAppearanceGroup(): Promise<void> {
    await saveStorage({
      transColor: transColorHex.value,
      transHoverBg: transHoverBgHex.value,
      transHoverRadius: (radius.value || '3') + 'px',
      transFontWeight: weight.value,
    });
  }

  transColor.addEventListener('input', () => {
    transColorHex.value = transColor.value;
    void saveAppearanceGroup();
  });
  transColorHex.addEventListener('input', () => {
    const hex = rgbToHex(transColorHex.value);
    if (hex) transColor.value = hex;
    void saveAppearanceGroup();
  });
  transHoverBg.addEventListener('input', () => {
    transHoverBgHex.value = transHoverBg.value;
    void saveAppearanceGroup();
  });
  transHoverBgHex.addEventListener('input', () => {
    const hex = rgbToHex(transHoverBgHex.value);
    if (hex) transHoverBg.value = hex;
    void saveAppearanceGroup();
  });
  radius.addEventListener('change', () => void saveAppearanceGroup());
  weight.addEventListener('change', () => void saveAppearanceGroup());

  els.appearanceToggle.addEventListener('click', () => {
    const isOpen = !els.appearanceBody.classList.contains('hidden');
    els.appearanceBody.classList.toggle('hidden', isOpen);
    els.appearanceArrow.classList.toggle('open', !isOpen);
  });
}

function bindListeners(): void {
  const applyEnabled = (enabled: boolean) => {
    config.enabled = enabled;
    setMainToggleUi(enabled);
    void saveStorage({ enabled });
  };

  els.mainToggle.addEventListener('click', (e) => {
    const onOption = (e.target as HTMLElement).classList.contains('on');
    const offOption = (e.target as HTMLElement).classList.contains('off');
    const enabled = onOption ? true : offOption ? false : !els.mainToggle.classList.contains('is-on');
    applyEnabled(enabled);
  });
  els.mainToggle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      applyEnabled(!els.mainToggle.classList.contains('is-on'));
    }
  });

  els.settingsBtn.addEventListener('click', () => void openOptionsPage());

  els.frontendSwitch.addEventListener('click', () => setMode('proxy', { persist: true }));
  els.costSwitch.addEventListener('click', () => setMode('cost', { persist: true }));
  for (const [el, mode] of [
    [els.frontendSwitch, 'proxy'],
    [els.costSwitch, 'cost'],
  ] as const) {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setMode(mode, { persist: true });
      }
    });
  }

  els.frontendError.addEventListener('click', retryActiveError);
  els.costError.addEventListener('click', retryActiveError);

  bindLangColumn('#sourceLangList', '#sourceLangSearch', els.sourceText, 'sourceLang');
  bindLangColumn('#targetLangList', '#targetLangSearch', els.targetText, 'targetLang');
  bindFrontendPanel();
  bindCostPanel();
  bindAppearance();
}

// ---------------------------------------------------------------------------
// Branding y arranque
// ---------------------------------------------------------------------------

function applyBranding(): void {
  document.title = PRODUCT_NAME;
  const version = browser.runtime.getManifest().version;
  const footer = $('#footerVersion');
  if (footer) footer.textContent = `v${version}`;
}

applyBranding();
document.addEventListener('DOMContentLoaded', () => void loadPopupConfig());
