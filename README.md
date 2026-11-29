# 1409 · Lector Web (Móvil & Escritorio)

Sitio web-lector **100% en navegador** (estático, listo para **GitHub Pages**) con la extensión **1409 v3.0.0** integrada de forma íntegra y sin modificar ni un archivo del código fuente original de `1409`.

Diseñado para leer y traducir desde el celular (donde los navegadores móviles no permiten extensiones) o desde cualquier computadora.

## Qué puedes abrir y leer

- **URLs (`http://` / `https://`)**: cascada automática de proxies CORS gratuitos (+ opción de proxy propio en *Opciones*), con **Vista Lector** limpia (estilo Readability con imágenes y enlaces navegables dentro del propio lector) y pestaña **HTML Sanitizado**.
- **Paquetes `.zip` de OCR**: descomprime en el navegador archivos `.md` / `.html` / `.txt` junto con sus carpetas de imágenes (`images/...`), priorizando `clean.md` sobre `raw.md` y permitiendo cambiar de archivo si el `.zip` trae varios capítulos.
- **Archivos `.md`, `.txt` y `.html`**: tablas GFM, bloques de código, índice de secciones (TOC) y fórmulas matemáticas **LaTeX / KaTeX** (`$...$` y `$$...$$`) protegidas para que las traducciones nunca rompan ecuaciones.
- **Pegar texto o Markdown directo**: pega cualquier texto o apunte y léelo al instante.
- **Biblioteca local (`IndexedDB`)**: conserva tus lecturas recientes, paquetes `.zip` con imágenes y el porcentaje de avance de scroll en tu navegador.
- *(Próximamente)* **PDF directo con OCR**: preparado en la interfaz para conectar en el futuro el flujo directo de extracción OCR al subir un PDF.

## Gestos táctiles en celular y atajos en PC

| Acción | En celular (táctil) | En escritorio (teclado/ratón) |
| :--- | :--- | :--- |
| **Traducir palabra** | Doble toque en modo `2× Palabra` (o seleccionar → **Traducir**) | `Alt + doble clic` (`Alt + clic` en enlaces) |
| **Traducir oración completa** | Cambiar chip inferior a **`2× Oración`** + doble toque, **triple toque**, o seleccionar una palabra/frase → botón **`Oración`** | Seleccionar oración + `Ctrl + Shift + K` |
| **Traducir selección / párrafos** | Seleccionar texto → píldora flotante **`Traducir`** | `Ctrl + Shift + K` |
| **Voltear traducción ⇄ original** | Un toque simple sobre la palabra u oración traducida | Clic simple sobre la traducción |
| **Revertir una traducción** | Mantener pulsada la traducción → **`↺ Revertir`** | `Alt + clic` |
| **Traducir página + Autopilot** | Botón **`Página · Auto`** en barra inferior | `Ctrl + Shift + L` |
| **Texto en foco** | Seleccionar texto → **`Foco`** en píldora flotante | `Ctrl + Shift + F` |
| **Alternar todas (Original ⇄ Trad)** | Botón **`1 ⇄ 2`** en barra inferior | `Ctrl + Shift + 1` / `Ctrl + Shift + 2` |
| **Popup 1409 (360px), Vocabulario y Opciones** | Botón azul **`1409`** y botón de libros en la barra superior | Botón azul **`1409`** en la barra superior |

## Desarrollo y sincronización con 1409

```bash
npm install
npm run dev        # Servidor local de desarrollo
npm run verify     # Typecheck + tests unitarios/integración + build estático en dist/
npm run sync:1409  # Re-sincroniza vendor/1409 intacto desde el repositorio original de 1409
```
