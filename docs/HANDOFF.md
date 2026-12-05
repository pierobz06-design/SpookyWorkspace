# HANDOFF — estado actual (se reemplaza en cada sesión, no se acumula)

**Actualizado:** 2026-12-04 · **Agente:** Claude Code (Opus 5.5)
**Fase actual:** 1 — Fundamentos · **Estado:** completada, **esperando aprobación del usuario** para la Fase 2.

## Hecho en la Fase 1
- Git local (`main`) **sin commits**: el `user.email` global es un texto de relleno (`CORREO_DE_ESA_CUENTA`). El usuario debe corregirlo antes del primer commit.
- Dependencias instaladas con versiones exactas y sin scripts: fastify 5.12.8, zod 4.6.7, react/react-dom 19.3.1; dev: typescript 7.0.2, @types/node 24.19.4, vite 8.4.1, @vitejs/plugin-react 6.3.1. `npm audit`: 0 vulnerabilidades. `tsx` no se instaló (Node 24 ejecuta TS de forma nativa).
- Código en `app/core` (config, db, migraciones, copias, ajustes, auditoría, guardián de rutas, carpetas autorizadas, cola, búsqueda, parada de emergencia) y `app/server` (Fastify, arranque, instancia única). Mapa en `docs/ARCHITECTURE.md`.
- Documentación: README, ARCHITECTURE, SECURITY, COST_CONTROL.

## Pruebas
- `npm run check`: tipos OK + **48/48 pruebas** (config, base de datos, guardián de rutas con junctions reales, cola, copias, servidor y arranque real).
- Ejecución real (entorno development): arranque en 194 ms, 88,6 MB de RAM, escucha solo en 127.0.0.1:4318, 401 sin token, bloqueo de segunda instancia, rearranque tras cierre forzado, copia y restauración por CLI (rechazada con el servidor activo), auditoría correcta.
- `data/development` y `backups/development` contienen la base de desarrollo usada en esa verificación (sin datos de usuario). `data/production` aún no existe.

## Pendientes del usuario
1. Aprobar la Fase 1 y autorizar la Fase 2.
2. Corregir el correo de Git: `git config --global user.email "tu-correo"` (o solo para este repositorio, sin `--global`).
3. Opcional: autorizar restringir los permisos (ACL) de `C:\SpookyWorkspace\data` (ver docs/SECURITY.md).
4. Iniciar sesión en Antigravity CLI antes de la Fase 4.

## Siguiente paso exacto (cuando se apruebe)
1. Primer commit de la Fase 0 + Fase 1 (si el correo ya está corregido).
2. Fase 2 — Interfaz: `app/web` con React + Vite servido por Fastify; diseño según `referencia-interfaz.webp` y §26–30; 4 temas con tokens CSS; menú plegable; estados vacíos reales; acceso directo de Windows que abre Edge en modo app con `/auth/session?t=`; `docs/DESIGN_SYSTEM.md`. Antes, presentar objetivo, riesgos y criterios (§4). Las pruebas E2E con navegador requerirán una dependencia nueva (p. ej. `playwright-core` usando el Edge instalado, sin descargar navegadores): pedir autorización.

## Rutas útiles (cambian al actualizar las extensiones: detectarlas dinámicamente)
- Claude: `%USERPROFILE%\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude.exe`
- Codex: `%USERPROFILE%\.vscode\extensions\openai.chatgpt-*\bin\windows-x86_64\codex.exe`
- Antigravity: `%USERPROFILE%\.gemini\bin\agy.exe`
