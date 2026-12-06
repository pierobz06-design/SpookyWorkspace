# Fase 8 — Validación del Workspace

Fecha: 2026-12-05 · Equipo: Ryzen 5 4600G, 14 GB visibles, Windows 11 Pro, Node 24.16.

## Resumen
El módulo de proyectos se puede usar de verdad: crear o importar, chatear con las tres IA (respuesta en vivo, supervisión por etapas, relevo, revisión independiente), trabajar en VS Code con los cambios detectados, ejecutar y previsualizar, memoria validada, copias y recuperación. Todas las pruebas automáticas pasan y las verificaciones reales se hicieron en este equipo.

## Pruebas automáticas
| Conjunto | Resultado |
|---|---|
| Unitarias e integración (`npm test`) | **113/113** |
| Interfaz real en Edge (`npm run test:e2e`) | **21/21**, sin errores de consola ni violaciones CSP |
| Seguridad transversal (`tests/validation.test.ts`) | Todas las rutas de la API (≥ 45, enumeradas del propio servidor) rechazan peticiones sin sesión; peticiones de otro sitio → 403; un archivo con instrucciones maliciosas no cambia los permisos de la IA |
| Recuperación | Corte con una IA trabajando → al reiniciar, la tarea vuelve a la cola, se completa y la base queda íntegra |

## Rendimiento medido (`node tools/bench.ts`)

| Medición | Resultado |
|---|---|
| Arranque del servidor (base nueva, migraciones incluidas) | 894.4 ms |
| Memoria del servidor en reposo (RSS) | 95 MB |
| Indexación completa en segundo plano (1500 archivos, 60,000 funciones) | 7907.0 ms |
| Bloqueo máximo del servidor durante esa indexación | 340 ms |
| Reindexación sin cambios (incremental) | 102.1 ms |
| Actualización de 1 archivo cambiado (vigilante) | 18.1 ms |
| Búsqueda en el código (1 resultado) | 4.3 ms |
| Mapa del proyecto para la IA (5880 caracteres) | 51.2 ms |
| API Inicio /api/home (mediana de 30) | 2.64 ms |
| API lista de proyectos (mediana de 30) | 1.83 ms |
| API archivos de una carpeta (50 archivos) (mediana de 30) | 6.89 ms |
| API mensajes de una conversación (200) (mediana de 30) | 2.94 ms |
| API búsqueda en el código (mediana de 30) | 2.20 ms |
| API búsqueda global (mediana de 30) | 1.76 ms |
| Memoria del servidor tras la carga (RSS) | 137 MB |

Notas: la indexación inicial de proyectos grandes corre en segundo plano por tandas de 20 archivos. Tras la corrección de esta fase, el servidor nunca queda bloqueado más de unos 0,3 s, cuando antes indexaba unos 6 s de una sola vez. El arranque varía entre 0,3 y 0,9 s según la carga del equipo, porque al arrancar también se comprueba el estado de las tres IA en segundo plano.

## Comparación con las herramientas originales (§17)
Misma tarea ("¿Qué hacen los archivos de este proyecto y hay algún error? Máximo 4 líneas"), mismo proyecto de dos archivos con un error deliberado.

| IA | Directo (CLI) | Desde SpookyWorkspace | Calidad |
|---|---|---|---|
| Claude | 10,5 s · 149 137 tokens de entrada · 578 de salida | 6,8 s · 57 733 de entrada · 387 de salida | Ambas encontraron el error `a - b` |
| Codex | 19,7 s · 76 129 de entrada · 294 de salida | 13,3 s · 54 303 de entrada · 152 de salida | Ambas encontraron el error |
| Gemini (2026-12-06) | 44,7 s · 16 857 de entrada · 1 823 de salida | 28,5 s · 17 431 de entrada · 1 904 de salida | Ambas describieron los dos archivos y detectaron que `a - b` devuelve `-1` en vez de `5` |

Claude y Codex usaron menos tiempo y tokens en SpookyWorkspace. Gemini tardó menos y usó más tokens. El primer intento directo de Gemini, con los permisos predeterminados del CLI, terminó sin respuesta visible. La comparación de la tabla usa un segundo intento directo con la misma regla de lectura que la app. Hay una sola muestra comparable por IA y quedan pendientes las comparaciones sistemáticas de los modos colaborativo y económico.

## VS Code y continuidad
Verificado de forma real: apertura de una carpeta y de un archivo en VS Code desde la app, reutilización de la ventana al repetir, cambios guardados fuera de la app que aparecen en Archivos, Historial e índice, e historial y sesiones que se conservan entre reinicios.

## Correcciones hechas en esta fase
- Indexación por tandas (`indexProjectAsync`) para no bloquear la app con proyectos grandes.
- Registro de rutas del servidor para la validación automática de seguridad.
- Limpieza de carpetas temporales de prueba tolerante a bloqueos momentáneos de Windows.

## Limitaciones conocidas
- La extracción de símbolos usa expresiones regulares por lenguaje, no un AST.
- Los cambios sin guardar en el editor no son visibles desde el disco.
- El selector de carpetas "Examinar…" no tiene prueba automática, porque abre un diálogo de Windows.
- Los agentes se ejecutan con el usuario de Windows; las protecciones son las de cada CLI oficial (ver docs/SECURITY.md).
