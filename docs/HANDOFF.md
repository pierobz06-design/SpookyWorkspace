# HANDOFF — estado actual (se reemplaza en cada sesión, no se acumula)

**Actualizado:** 2026-12-04 · **Agente:** Claude Code (Opus 5.5)
**Fase actual:** 2 — Interfaz · **Estado:** completada, **esperando aprobación del usuario** para la Fase 3.
**Repositorio:** https://github.com/pierobz06-design/SpookyWorkspace (público, rama `main`). Identidad de commits solo en este repo: `pierobz06-design <249880928+pierobz06-design@users.noreply.github.com>`.

## Hecho en la Fase 2
- Interfaz React en `app/web` (sin librerías de UI/enrutado/estado), compilada a `dist/web` y servida por Fastify. Diseño fiel a `referencia-interfaz.webp`; tokens y temas en `docs/DESIGN_SYSTEM.md`.
- Temas: claro, oscuro, mixto y sistema (por defecto). Cambian al instante, persisten (servidor + localStorage) y "sistema" sigue a Windows en vivo.
- Inicio con datos reales de la cola (atención, trabajo en curso, resultados) y acciones reales. Configuración: tema, cierre por inactividad, parada de emergencia, copias, información y botón Cerrar. Búsqueda global (Ctrl+K) y notificaciones reales. Módulos futuros identificados con su fase, sin controles falsos.
- API nueva: `/api/home`, `/api/settings` (GET/PATCH), `/api/search`, `/api/tasks/:id/review|cancel`, `/api/system/shutdown`. Servido estático confinado. Cierre por inactividad (30 min, nunca con tareas en curso).
- Lanzador `scripts/launch.ps1` + `npm run shortcut` (accesos directos creados en el Escritorio y el menú Inicio del usuario) + icono `scripts/spooky.ico`.
- Dependencias nuevas: solo `@types/react` 19.3.3 y `@types/react-dom` 19.3.0 (tipos). E2E sin Playwright: `tests/e2e/cdp.ts` controla el Edge instalado.

## Pruebas
- `npm run check`: tipos OK + 60/60. `npm run test:e2e`: 12/12 (estable en 3 ejecuciones seguidas). `npm audit`: 0.
- Capturas revisadas visualmente en `tmp/screenshots` (claro, oscuro, mixto, contraído, móvil, búsqueda). Defectos encontrados y corregidos: botón ☰ visible en escritorio, aviso aplastado en móvil, doble Escape en la búsqueda y un enlace a un módulo inexistente.
- Real: el lanzador arrancó producción en frío en 1,9 s (servidor listo en 0,48 s, ~96 MB); la segunda apertura no duplicó el servidor; ventana "SpookyWorkspace" abierta; base de producción vacía salvo el registro del arranque.

## Notas para quien continúe
- PowerShell 5 corrompe UTF-8 al editar (BOM/acentos). Edita con Node o con las herramientas del editor. Los `.ps1` sí llevan BOM a propósito (PowerShell 5 lo necesita para los acentos).
- Tras cambiar `app/web`, ejecuta `npm run build`. En producción los archivos se guardan en memoria: reinicia el servidor después de compilar.
- La pantalla "módulo pendiente" se sustituye por el módulo real en su fase (ver `availableInPhase` en `app/web/src/nav.ts`).

## Pendientes del usuario
1. Aprobar la Fase 2 y autorizar la Fase 3 (Proyectos y VS Code).
2. Autorizar la creación de `C:\SpookyProjects` (D-008) cuando empiece la Fase 3.
3. Opcional: restringir los permisos de `data\` (docs/SECURITY.md).
4. Iniciar sesión en Antigravity CLI antes de la Fase 4.

## Siguiente paso exacto (cuando se apruebe)
Fase 3 — Proyectos y VS Code: presentar objetivo, riesgos y criterios (§4). Luego: migración 2 (proyectos, conversaciones, mensajes, archivos, historial), creación/importación con carpetas autorizadas vía `authorizedRoots`/`PathGuard`, apertura con `code` sin ventanas repetidas, vigilancia de cambios (`fs.watch`), chat persistente (sin IA todavía: la IA llega en la Fase 4), modos de supervisión, vista previa y ejecución no bloqueante.

## Rutas útiles (cambian al actualizar las extensiones: detectarlas dinámicamente)
- Claude: `%USERPROFILE%\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude.exe`
- Codex: `%USERPROFILE%\.vscode\extensions\openai.chatgpt-*\bin\windows-x86_64\codex.exe`
- Antigravity: `%USERPROFILE%\.gemini\bin\agy.exe`
