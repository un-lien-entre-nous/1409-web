# Texto en foco en la extensión

Selecciona una frase de la página y pulsa **Ctrl+Shift+F**. El diálogo contiene
únicamente el texto seleccionado. Sal con **Esc**, el mismo atajo o un clic fuera.
No añade controles ni ajustes al popup y no depende del laboratorio `prototypes/`.

En cada apertura se lee la tipografía, el color y el fondo del bloque seleccionado.
El texto crece un 25 %, con un mínimo de 20 px; conserva su interlineado relativo.
El borde utiliza un acento local con contraste suficiente, o el color del texto si
no hay uno. Se combinan fondos CSS transparentes con los de sus ancestros; las
imágenes y degradados no se reproducen. El fondo desenfocado usa esa misma tinta.

Las herramientas trabajan con los proveedores y motores habituales:

- **Alt+doble clic**: traduce una palabra dentro del foco.
- **Ctrl+Shift+K**: traduce la selección, o todo el foco si no hay una selección.
- **Ctrl+Shift+L**: activa/desactiva la traducción del contenido del foco, una
  instantánea que no recibe contenido nuevo del sitio. No arma la auto-traducción
  de la página; una pulsación durante una traducción de L en vuelo se ignora.
- **Ctrl+Shift+1 / 2**: originales / traducciones únicamente dentro del foco.

Las traducciones existentes se copian como texto y metadatos seguros. El original
conserva el marcador actual del popup y sus cambios en vivo. Las selecciones
parciales conservan su cara sin inventar la contraparte que no se conoce.

El sitio mantiene su DOM: no se mueve el contenido ni se copian eventos, enlaces
o atributos del sitio. Al cerrar se descartan las traducciones del foco y se
restauran selección, foco de teclado y bloqueo de scroll. Se pausa el autopilot
de página y se restituyen las cargas de página pendientes al entrar; las
respuestas tardías se ignoran. Al salir se reanuda únicamente el modo de página
que ya estuviera activado. Navegar, desactivar la extensión o retirar el diálogo
desde el sitio limpia también la sesión.

Requiere la API nativa de diálogo modal, disponible en los navegadores soportados.
Los campos editables y combinaciones con Alt/Meta no disparan el atajo.
