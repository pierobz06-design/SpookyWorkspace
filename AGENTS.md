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

## Estructura de carpetas (desde Fase 1)
`app/` código · `data/` datos reales (no versionar) · `tests/` pruebas · `tmp/` temporales · `backups/` copias · `docs/` documentación.

## Al terminar o al cortarse una sesión (obligatorio)
Actualizar `docs/HANDOFF.md` (reemplazar, no acumular): tarea, archivos tocados, decisiones, pruebas y resultados, errores, siguiente paso exacto. Si cambió el estado de un requisito, actualizar su fila en `docs/TRACEABILITY.md`. Las decisiones nuevas aprobadas van a `docs/DECISIONS.md`.
