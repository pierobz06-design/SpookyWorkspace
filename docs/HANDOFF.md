# HANDOFF — estado actual (se reemplaza en cada sesión, no se acumula)

**Actualizado:** 2026-12-04 · **Agente:** Claude Code (Opus 5.5)
**Fase actual:** 3 — Proyectos y VS Code · **Estado:** completada, **esperando aprobación del usuario** para la Fase 4.
**Repositorio:** https://github.com/pierobz06-design/SpookyWorkspace (público, `main`). Identidad de commits solo de este repositorio: `pierobz06-design <249880928+pierobz06-design@users.noreply.github.com>`.

## Hecho en esta sesión
1. **Rediseño al estilo macOS/iOS** (pedido del usuario; D-020): `tokens.css` y `app.css` reescritos, Inicio, Configuración, búsqueda y páginas pendientes rehechas. Contraste WCAG verificado.
2. **Lanzador**: reutiliza la ventana abierta (la restaura si está minimizada) y cierra solo ventanas de Edge caducadas (D-025). Los títulos de ventana empiezan siempre por "SpookyWorkspace".
3. **Fase 3**: migración 2 (projects, conversations, messages, attachments, project_events, project_commands, command_runs); módulo `app/workspace`; API `app/server/routes/workspace.ts`; interfaz `pages/Projects.tsx` y `pages/project/*` (Chat, Archivos, Ejecución, Historial, Ajustes). Detalles en `docs/ARCHITECTURE.md` (sección Proyectos).

## Pruebas
- `npm run check`: tipos OK + **75/75** (incluye procesos reales, junctions, Git real, vigilante de cambios, decodificación OEM 850).
- `npm run test:e2e`: **18/18** (crear e importar desde la interfaz, chat en cola, archivos modificados por fuera, ejecución con vista previa, supervisión, quitar sin borrar archivos, temas, móvil, CSP sin violaciones).
- Producción real: servidor antiguo cerrado de forma ordenada; la migración 2 se aplicó con la copia `antes-de-migrar`; el lanzador cerró las 2 ventanas antiguas, abrió una y en las siguientes aperturas enfocó esa misma (no hay duplicados). La base de producción no tiene proyectos (ninguno de ejemplo).
- No automatizado (requiere al usuario): ver una ventana real de VS Code abierta desde la app (sí se verificó la invocación del CLI) y el selector de carpetas "Examinar…".

## Notas para quien continúe
- Edita los archivos con Node o con las herramientas del editor, nunca con `Set-Content` de PowerShell 5 (corrompe los acentos). Los `.ps1` llevan BOM a propósito.
- `node -e` con comillas desde PowerShell falla: usa Bash o archivos.
- En las pruebas E2E, `page.waitFor()` ya convierte el resultado a booleano; los selectores de la interfaz principal deben limitarse a `main` (el panel de notificaciones también usa `.group`).
- El chat encola tareas `chat.reply` con `payload { projectId, conversationId, messageId }`: **la Fase 4 debe consumirlas** (TaskQueue.lease con kinds `['chat.reply']`), leer el historial y los adjuntos e insertar el mensaje `role='assistant'` con `author` = agente.
- El modo de supervisión (`projects.supervision_mode`) debe aplicarse en los adaptadores de la Fase 4.

## Pendientes del usuario
1. Aprobar la Fase 3 y autorizar la Fase 4 (IA inicial: adaptadores de Claude, Codex y Gemini).
2. Iniciar sesión en Antigravity CLI (`%USERPROFILE%\.gemini\bin\agy.exe`) antes de la Fase 4.
3. Opcional: restringir los permisos de `data\` (docs/SECURITY.md).

## Siguiente paso exacto (cuando se apruebe)
Fase 4: presentar objetivo, riesgos, costes y criterios (§4). Comprobar la política vigente de cada proveedor. Adaptadores con los CLI oficiales (`claude -p --output-format stream-json`, `codex exec --json`, `agy -p` solo si está permitido o en transferencia manual), detección dinámica de rutas, selección manual de IA en el chat, modo directo, acceso a archivos según el modo de supervisión, pruebas pequeñas reales sin agotar cuotas.

## Rutas útiles (cambian al actualizar las extensiones: detectarlas dinámicamente)
- Claude: `%USERPROFILE%\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude.exe`
- Codex: `%USERPROFILE%\.vscode\extensions\openai.chatgpt-*\bin\windows-x86_64\codex.exe`
- Antigravity: `%USERPROFILE%\.gemini\bin\agy.exe`
- VS Code CLI: la ruta de `cli.js` está dentro de `…\Microsoft VS Code\bin\code.cmd`
