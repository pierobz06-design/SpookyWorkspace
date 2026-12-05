# Decisiones

Formato: ID · fecha · decisión · motivo · estado (propuesta / aprobada / rechazada / sustituida).
Solo las **aprobadas** por el usuario son vinculantes.

| ID | Fecha | Decisión | Motivo | Estado |
|---|---|---|---|---|
| D-001 | 2026-12-04 | `AGENTS.md` es la instrucción canónica; `CLAUDE.md` y `GEMINI.md` solo remiten a él | Evitar duplicación y ahorrar tokens (§56, §63) | Aprobada (2026-12-04) |
| D-002 | 2026-12-04 | App web local en 127.0.0.1 abierta con Edge en modo app; sin Electron | RAM libre limitada, controles nativos de Windows (§26, §28, §59) | Aprobada (2026-12-04) |
| D-003 | 2026-12-04 | Node 24 + TypeScript, monolito modular, Fastify, React + Vite | §9; ecosistema ya instalado | Aprobada (2026-12-04) |
| D-004 | 2026-12-04 | SQLite integrado (`node:sqlite`) con WAL, FTS5 y migraciones propias | Cero dependencias nativas; verificado en este PC | Aprobada (2026-12-04) |
| D-005 | 2026-12-04 | IA mediante los CLI oficiales (`claude -p`, `codex exec`, `agy -p`) en el propio PC; nunca leer tokens | Cumplir políticas de los proveedores (§8) | Aprobada (2026-12-04) |
| D-006 | 2026-12-04 | Gemini: transferencia manual asistida hasta confirmar que la invocación automática está permitida | Sin política oficial encontrada | Aprobada (2026-12-04) |
| D-007 | 2026-12-04 | Concurrencia por defecto: 1 agente simultáneo (configurable) | 1,4 GB de RAM libre medidos | Aprobada (2026-12-04) |
| D-008 | 2026-12-04 | Ubicación de proyectos por defecto: `C:\SpookyProjects` | §32 | Aprobada (2026-12-04) |
| D-009 | 2026-12-04 | No usar `tsx`: Node 24 ejecuta TypeScript de forma nativa; código solo con sintaxis borrable | Una dependencia menos (§5) | Aplicada dentro de lo autorizado; revisable |
| D-010 | 2026-12-04 | `.npmrc` con `ignore-scripts=true` y `save-exact=true` | Seguridad de dependencias (§54) | Aplicada dentro de lo autorizado; revisable |
| D-011 | 2026-12-04 | TypeScript 7 (compilador nativo) solo para comprobar tipos | Versión vigente y rápida | Aplicada dentro de lo autorizado; revisable |
| D-012 | 2026-12-04 | Tareas con efectos externos usan `resume_policy='verify'`: tras una interrupción requieren revisión humana | Evitar duplicar mensajes o cotizaciones (§25) | Aplicada dentro de lo autorizado; revisable |
| D-013 | 2026-12-04 | Commits firmados con el correo privado de GitHub (`…@users.noreply.github.com`) configurado solo en este repositorio; el `user.email` global sigue siendo un texto de relleno | Autoría correcta sin publicar el correo personal en un repositorio público | Aplicada al subir al repositorio indicado; revisable |
| D-014 | 2026-12-04 | Repositorio remoto: `github.com/pierobz06-design/SpookyWorkspace` (público), rama `main` | Indicado por el usuario | Aprobada |
| D-015 | 2026-12-04 | Pruebas de interfaz con el Edge instalado mediante CDP y el WebSocket de Node, sin `playwright-core` | Cero dependencias y descargas nuevas | Aplicada dentro de lo autorizado; revisable |
| D-016 | 2026-12-04 | `@types/react` y `@types/react-dom` como dependencias de desarrollo (solo tipos) | Necesarias para comprobar tipos de la interfaz React autorizada | Aplicada dentro de lo autorizado; revisable |
| D-017 | 2026-12-04 | Interfaz servida por el propio Fastify desde `dist/web` (un solo origen), sin servidor de Vite en uso diario | Misma seguridad (cookie, CSP) y menos procesos | Aplicada dentro de lo autorizado; revisable |
| D-018 | 2026-12-04 | Lanzador PowerShell + Edge `--app` con el perfil habitual de Edge; cierre por inactividad (30 min, nunca con tareas en curso) | RAM: no se mantiene un segundo navegador ni el servidor sin uso | Aplicada dentro de lo autorizado; revisable |
| D-019 | 2026-12-04 | Módulos futuros visibles en el menú con texto "En desarrollo · Fase N" y sin controles; se ocultarán en la versión final | §29 | Aplicada dentro de lo autorizado; revisable |
