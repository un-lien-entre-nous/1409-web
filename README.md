# 1409 · Lector Web (Móvil & Escritorio)

Sitio web-lector **100% en navegador** (estático en **GitHub Pages**) con **1409 v3.0.0** integrado, calibrado especialmente para uso móvil diario (incluido **iPhone 11 con Safari al 125% de zoom**, ~`331px` de ancho lógico) y escritorio.

## Qué puedes abrir y leer

- **Bandeja inteligente unificada (URL o texto / Markdown)**: pega cualquier dirección `https://...` (detectada al vuelo con vista **Lector** limpia estilo Readability y pestaña **HTML Sanitizado**) o pega párrafos / apuntes en Markdown directamente.
- **Paquetes `.zip` de OCR**: descomprime en el navegador archivos `.md` / `.html` / `.txt` junto con sus carpetas de imágenes (`images/...`), priorizando `clean.md` sobre `raw.md` y ofreciendo selector de capítulos cuando hay varios archivos.
- **Archivos `.md`, `.txt` y `.html`**: tablas GFM, bloques de código, índice de secciones y ecuaciones **LaTeX / KaTeX** (`$...$` y `$$...$$`) protegidas con `data-ct-keep-original` para traducir alrededor sin romper fórmulas.
- **Biblioteca local (`IndexedDB`) + Memoria de páginas**: guarda lecturas recientes, paquetes `.zip` con sus imágenes, porcentaje de scroll y restaura palabras y oraciones traducidas al reabrir una lectura.

## Gestos en iPhone / Android y atajos en PC

| Acción | En celular (táctil) | En escritorio |
| :--- | :--- | :--- |
| **Traducir palabra única** | Doble toque con el selector inferior en **`Palabra`** (o seleccionar → **Traducir**) | `Alt + doble clic` (`Alt + clic` en enlaces) |
| **Traducir oración completa** | Cambiar selector inferior a **`Oración`** + doble toque, o seleccionar una palabra/frase → **`Oración`** | Seleccionar oración + `Ctrl + Shift + K` |
| **Traducir selección / párrafos** | Seleccionar texto → píldora flotante **`Traducir`** | `Ctrl + Shift + K` |
| **Voltear traducción ⇄ original** | Un toque simple sobre la palabra u oración traducida | Clic simple |
| **Revertir una traducción** | Mantener pulsada la traducción → **`↺ Revertir`** | `Alt + clic` |
| **Traducir página + Autopilot** | Botón **`Auto`** en la cápsula inferior | `Ctrl + Shift + L` |
| **Texto en foco** | Seleccionar texto → **`Foco`** en píldora flotante | `Ctrl + Shift + F` |
| **Alternar todo (Original ⇄ Trad)** | Botón **`1⇄2`** en la cápsula inferior | `Ctrl + Shift + 1` / `Ctrl + Shift + 2` |
| **Cerrar hojas inferiores** | Deslizar hacia abajo desde el tirador superior (seguimiento 1:1) o tocar fuera | `Escape` o clic fuera |

## Desarrollo y pruebas

```bash
npm install
npm run dev     # Servidor local de desarrollo
npm run verify  # Typecheck + 18 tests unitarios/adversariales + build en dist/
```
