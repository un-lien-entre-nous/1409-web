# Historial de vocabulario

Abre **Mi vocabulario** desde el popup. Se guardan localmente las nuevas traducciones de palabras (Alt + doble clic o selección de una palabra) y oraciones (Ctrl + Shift + K). Las páginas completas de Ctrl + Shift + L y los fragmentos auxiliares que se retraducen al cortar una selección no se guardan.

Cada entrada muestra el original. Pulsa directamente el texto —o usa Tab y Enter/Espacio— para ver la traducción y vuelve a pulsar para regresar. El fundido y los estilos son los mismos de la extensión y respetan tus preferencias de apariencia. Puedes filtrar por palabras/oraciones, buscar en ambos idiomas y eliminar entradas o borrar todo con confirmación. El historial grande se pagina de 40 en 40.

El mismo original, traducción, categoría e idiomas comparte entrada y suma consultas. Traducciones diferentes del mismo original conservan entradas independientes. Se guardan identificador estable, fechas de primera/última consulta, idiomas configurados y contador. Si el idioma origen está en automático, se indica «Detección automática»; no se inventa un idioma detectado. Se conserva la URL del documento donde se tradujo (incluidos los marcos internos) y el favicon de la pestaña cuando está disponible. Si consultas una entrada en varias páginas, sus orígenes se acumulan sin duplicar URL. Las entradas anteriores muestran «Origen no disponible». Nunca se guardan credenciales incrustadas en la URL ni el contexto completo de la página. Los favicons se cargan directamente desde el sitio correspondiente, sin servicios de terceros; si no están disponibles se muestra una inicial.

## Exportación

- **TXT**: UTF-8, una entrada por línea y tres columnas separadas por tabulaciones: original, traducción y categoría (`palabras`/`oraciones`). Sin fila de encabezados. Al importar en Anki, selecciona tabulaciones como separador, anverso/reverso para las primeras columnas y etiquetas para la tercera. Desactiva la interpretación de HTML. Los saltos de línea internos se convierten en espacios.
- **MD**: tablas separadas por palabras/oraciones, con original, traducción, idiomas y contador.

Ambas opciones exportan todo el historial almacenado, independientemente del filtro o página visible. Las repeticiones agrupadas generan una sola tarjeta. El TXT no incluye fechas ni contador.

## Persistencia y límites

El historial empieza al instalar esta versión: las traducciones antiguas no se pueden reconstruir. Usa `browser.storage.local`, clave versionada `translationHistoryV1`; permanece entre reinicios, pero no se sincroniza entre navegadores o dispositivos. Desinstalar la extensión elimina sus datos locales. Exporta copias para conservar tu vocabulario.

Las escrituras y eliminaciones se serializan en el background para evitar pérdidas entre pestañas. No se descartan entradas automáticamente. Si se agota el espacio local, la traducción sigue funcionando y aparece un aviso de que no se guardó: exporta el historial y elimina entradas para liberar espacio. Solo se registran respuestas satisfactorias; una selección dividida en bloques se guarda como oración únicamente si todos sus segmentos seleccionados se traducen.

## Siguientes etapas

Las flashcards, el repaso espaciado y los juegos interactivos quedan fuera de esta entrega. Los ids estables permiten añadir progreso de aprendizaje posteriormente sin mezclarlo con el contador de consultas. No se infiere automáticamente que una palabra consultada sea desconocida ni dominada.
