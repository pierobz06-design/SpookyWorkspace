# AGENTS.md — Instrucciones compartidas (Claude, Codex, Gemini/Antigravity)

Fuente maestra: `REQUISITOS_MAESTROS.md` (§N = sección). **No modificarlo, resumirlo ni borrarlo sin autorización del usuario.** No lo cargues completo en cada tarea: lee solo las secciones que cita la tarea.

## Al empezar cualquier sesión (orden, mínimo de tokens)
1. `docs/HANDOFF.md` — estado actual, tarea en curso y siguiente paso.
2. Solo si hace falta: `docs/PROGRESS.md` (fases), `docs/DECISIONS.md` (decisiones aprobadas), `docs/TRACEABILITY.md` (requisito → fase → estado).
3. Las secciones §N del documento maestro que afecten a la tarea.

## Reglas no negociables
- Trabajar por fases (§60). **Fase actual: ver HANDOFF.** No avanzar de fase sin aprobación explícita del usuario.
- Pedir permiso antes de: instalar (npm, winget, extensiones), gastar dinero, cambiar arquitectura o seguridad, usar carpetas fuera de `C:\SpookyWorkspace`, acciones destructivas, `git init`/commits/push, publicar o desplegar.
- Cero datos ficticios en producción (§57): sin proyectos, clientes, negocios ni métricas de ejemplo. Estados vacíos útiles.
- Sin secretos en código, chats, memoria, docs ni commits. Nunca leer ni copiar `auth.json`, tokens o cookies de los CLI.
- No reutilizar credenciales de suscripción fuera de los CLI oficiales; no automatizar interfaces gráficas para eludir límites (§8).
- No instalar ni ejecutar ECC, ni repositorios/hooks/MCP de referencia (§6): son solo referencia conceptual.
- Conservar ediciones del usuario; si hay conflicto, preguntar (§55).
- Diseño: ver §26–27 y `referencia-interfaz.webp` (no sobrescribir).
- Idioma: español natural, explicaciones comprensibles para principiantes.
- No declarar algo terminado sin probarlo; distinguir simulación de prueba real (§58).

## Estructura de carpetas
`app/core` servicios · `app/server` API · `app/web` interfaz · `scripts/` lanzador · `tests/` pruebas (`e2e/` con Edge) · `docs/` documentación · sin versionar: `data/` datos reales, `dist/` interfaz compilada, `tmp/`, `backups/`.

## Convenciones técnicas
- Comprobar antes de entregar: `npm run check` y, si cambia la interfaz, `npm run test:e2e`.
- Archivos de texto en UTF-8 sin BOM (los `.ps1` sí llevan BOM). No editarlos con `Set-Content`/`Out-File` de Windows PowerShell 5: corrompe los acentos.
- Nuevas tablas o columnas: siempre con una migración nueva en `app/core/db/migrations.ts`; nunca editar una ya aplicada.
- Commits pequeños y específicos en español, con la identidad local del repositorio.

## Al terminar o al cortarse una sesión (obligatorio)
Actualizar `docs/HANDOFF.md` (reemplazar, no acumular): tarea, archivos tocados, decisiones, pruebas y resultados, errores, siguiente paso exacto. Si cambió el estado de un requisito, actualizar su fila en `docs/TRACEABILITY.md`. Las decisiones nuevas aprobadas van a `docs/DECISIONS.md`.
