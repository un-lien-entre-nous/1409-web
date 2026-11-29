# 1409 — Extensión de traducción (clic-translate) | WXT + TypeScript

Extensión de navegador para traducción inline de contenido seleccionado. Usa WXT framework con TypeScript y Vitest para testing.

## Stack
- **Framework:** WXT v0.21 (Web Extension Tools)
- **Lenguaje:** TypeScript ~5.9
- **Testing:** Vitest + jsdom + @webext-core/fake-browser
- **Build targets:** Chromium + Firefox MV3

## Comandos
- `npm run dev` — desarrollo (chromium)
- `npm run dev:firefox` — desarrollo (firefox)
- `npm test` — tests unitarios
- `npm run verify` — typecheck + tests + build ambos targets + lint firefox

## Arquitectura de proveedores (modelo dos niveles)

### Front-ends proxy gratuitos (`src/core/frontends.ts` — catálogo, SOLO datos)
Fuente única de verdad: front-end → engines → instancias. Solo HTTPS (sin Tor/I2P).
Los ids de provider proxy son compuestos `'{frontend}:{engine}'` (p. ej. `mozhi:deepl`).

| Front-end | API | Engines |
|---|---|---|
| Mozhi | `/api/translate?engine&from&to&text` → JSON `translated-text` | google, reverso, deepl, libretranslate, yandex, mymemory, duckduckgo |
| SimplyTranslate | `/api/translate/?engine&from&to&text` (barra final) → JSON `translated_text` | google, libre, deepl, iciba, reverso |
| Lingva | `/api/v1/{from}/{to}/{text}` → JSON `translation` | solo google |
| TransLite | `/api/translate?engine&sl&tl&text` → TEXTO PLANO | google, deepl, yandex, googleD, ddg, multi |

Adaptadores por front-end en `src/services/translation/frontends/` (contrato
`FrontendAdapter`: buildUrl/parseTranslation). El registry resuelve ids
compuestos dinámicamente contra el catálogo; la instancia se lee POR-LLAMADA
de `config.proxyInstances[frontend]` (default del catálogo si vacía).

Agregar un front-end/engine/instancia nuevo = UNA entrada en el catálogo:
host_permissions del manifest se GENERAN desde `FRONTENDS` en wxt.config.ts.

### Proveedores estáticos (`PROVIDER_IDS`, registro declarativo)
`openai` (LLM compatible OpenAI), `google` (Cloud v2/v3 con projectId),
`google-free` (gtx), `microsoft` (Azure), `yandex-cloud` (Api-Key+folderId),
`microsoft-free` (dormante). Todos funcionales con credenciales del usuario.

### Fallback
`FALLBACK_CHAIN = [google-free, mozhi:google, simplytranslate:google]` — 1
reintento por eslabón en errores transitorios (regex compartido: los engines
lanzan `Error <status>`).

### Migraciones (`settings-store.ts`)
En memoria en cada carga: ids planos legacy (`mozhi-google`…) → compuestos;
URLs legacy personalizadas siembran `proxyInstances` UNA vez y se limpian.

## Popup BETA (`src/entrypoints/popup/`)
Rediseño desde new_design_popup.html: idiomas con búsqueda, switches
Front-ends/Costo mutuamente excluyentes, matriz front-end×motor×instancia
desde el catálogo, panel costo dinámico, apariencia completa, test de conexión.

## Convenciones
- core/ = SOLO datos y contratos; services/ = decisiones sin estado; tests espejan src/.
- Tests de engines = contrato de REQUEST exacto (fetch stub): un drift rompe el endpoint vivo.
- Cada cambio: commit atómico con motivación/causa/cura + push; `npm run verify` verde antes de push.
