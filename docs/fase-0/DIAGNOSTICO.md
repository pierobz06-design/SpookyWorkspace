# Fase 0 — Diagnóstico y viabilidad

Fecha: 2026-12-04 · Autor: Claude Code (Opus 5.5) · Estado: **pendiente de aprobación del usuario**

## 1. Carpeta y archivos
| Elemento | Resultado |
|---|---|
| `C:\SpookyWorkspace` | Existe. Contenía solo `REQUISITOS_MAESTROS.md` (36 KB) y `referencia-interfaz.webp` (58 KB). Ambos se conservan sin cambios. |
| Git | La carpeta **no** es un repositorio. `git init` queda pendiente de autorización (§55). |
| `C:\SpookyProjects` | No existe. Se propone como ubicación por defecto de proyectos (§32); se creará solo con autorización, en Fase 3. |
| Disco C | 174,6 GB libres de ~930 GB. Suficiente. |
| Permisos | Usuario sin privilegios de administrador (correcto, no hacen falta). Política de ejecución de PowerShell: Bypass. |

## 2. Imagen de referencia (`referencia-interfaz.webp`)
Tema oscuro neutro. Barra superior con título "Workspace" e iconos de búsqueda, notificaciones y configuración. Menú lateral compacto con icono + texto: Inicio, Negocios, Clientes, Proyectos, Mensajes, Reuniones, Agentes IA, Finanzas, Memoria. Contenido "Resumen de hoy" con tres bloques: **Requiere tu atención** (lista con borde fino y separadores), **Trabajo en curso** (punto de estado verde/naranja + agente + tarea) y **Resultados recientes** (texto plano). Sin degradados, tarjetas grandes ni gráficos.
Notas de interpretación:
- El selector "Claro / Oscuro / Mixto / Sistema" de la imagen es la vista previa de temas; en la app irá en Configuración (§27), no como barra permanente.
- Los datos de la imagen (Clínica dental, S/1,500…) son **ilustrativos**: no se cargarán (§57).
- "Configuración" falta en el menú de la imagen pero §29 lo exige: irá al final del menú (y el engranaje superior también lleva allí).

## 3. Hardware y sistema
| Recurso | Valor | Implicación |
|---|---|---|
| SO | Windows 11 Pro 10.0.26200 | Compatible con todo lo propuesto. |
| CPU | Ryzen 5 4600G, 6 núcleos / 12 hilos | Suficiente. |
| RAM | 13,9 GB visibles (2 GB reservados a la iGPU). **Solo 1,4 GB libres** al medir. | Restricción principal. Descarta Electron y modelos locales; concurrencia por defecto = 1 agente. |
| GPU | Radeon integrada | Sin aceleración útil para IA local. |

## 4. Herramientas instaladas
| Herramienta | Versión | Estado |
|---|---|---|
| Node.js | 24.16.0 (LTS) | OK. Incluye `node:sqlite` (SQLite 3.53 con **FTS5, WAL y JSON verificados**), `fetch`, `fs.watch`, `node:test`. |
| npm | 11.15.0 | OK. Globales: typescript 5.9.3, generator-jhipster (no se usará). |
| Git | 2.48.1 | OK. `user.name` configurado. |
| Python | 3.14.0 | Disponible; no necesario por ahora. |
| GitHub CLI | 2.103.3 | Disponible; no se publicará nada sin permiso. |
| VS Code | 1.149.0, comando `code` en PATH | OK (§33). |
| winget | disponible | Solo con permiso. |
| pnpm / bun / Ollama / Firebase CLI | no instalados | No necesarios ahora. |

## 5. Proveedores de IA
| | Claude | Codex (OpenAI) | Gemini (Google) |
|---|---|---|---|
| Extensión VS Code | `anthropic.claude-code` 2.1.336 | `openai.chatgpt` 26.1201 | `google.google-antigravity` 1.14.0 |
| CLI | `claude.exe` 2.1.336 incluido en la extensión (no está en PATH) | `codex.exe` 0.174.0-alpha.17 incluido en la extensión (no en PATH) | `agy.exe` 1.5.24 en `%USERPROFILE%\.gemini\bin` (no en PATH) |
| Sesión | Iniciada (cuenta claude.ai, expira 2026-12-30) | Iniciada ("Logged in using ChatGPT") | **CLI sin sesión**. Hay que ejecutar `agy` una vez e iniciar sesión personalmente. |
| Modo no interactivo | `claude -p` (texto/JSON/stream-json) | `codex exec --json`, `-C <dir>`, sandbox, `resume` | `agy -p`, `--output-format json`, `--mode plan/accept-edits`, `--sandbox`, `acp` |
| Cuota visible | `/usage` en la sesión | `/status` en la sesión | `agy usage` |

Gemini CLI fue sustituido por Antigravity CLI; Google dejó de atender Gemini CLI para AI Pro/Ultra el 18-06-2026. No se instalará Gemini CLI (sería una herramienta obsoleta, §8).

### Políticas de uso (documentación oficial consultada)
- **Claude:** las credenciales de Pro/Max solo valen para Claude Code y apps nativas de Anthropic; está prohibido que apps de terceros ofrezcan login con claude.ai. Para **uso personal propio**, `claude -p` y el Agent SDK sí consumen del plan o de un crédito mensual del Agent SDK; esta política cambió varias veces en 2026. → SpookyWorkspace invocará **el CLI oficial `claude` en tu propio equipo**, nunca leerá ni reutilizará tokens. Comprobaremos la política vigente en la Fase 4.
- **Codex:** incluido en todos los planes de ChatGPT, **también Free y Go** (con límites menores y cambiantes; Codex Cloud no está en Free). → Al pasar de Plus a Free, el mismo adaptador sigue funcionando con menos cuota (§13). El límite real se mostrará como "desconocido" hasta poder leerlo.
- **Antigravity (Gemini):** `agy -p` existe y es oficial, pero **no encontré una declaración oficial** de Google que permita invocarlo desde otra herramienta con el plan AI Pro; hay informes de cuotas de 5 h/semana muy ajustadas. → Inicialmente: **transferencia manual asistida** (AGENTS.md + HANDOFF.md dentro de Antigravity/VS Code), etiquetada como tal. Se activará la invocación automática solo si se confirma que está permitida, o con una API key de Gemini con nivel gratuito si la autorizas.
- Referencias del §6 (ECC, Aider, LangGraph…): solo conceptuales. No se ha instalado ni ejecutado nada de ellas.

## 6. Arquitectura propuesta (monolito modular, §9)
- **Aplicación web local** servida en `127.0.0.1` (nunca expuesta a Internet) con token de sesión local.
- **Ventana:** Microsoft Edge en modo app (`msedge --app=http://127.0.0.1:PUERTO`) desde un acceso directo → ventana con controles nativos de Windows, sin barra del navegador y **sin Electron** (ahorra ~200–400 MB de RAM). Opción PWA instalable.
- **Backend:** Node 24 + TypeScript. Módulos `core` (AI Core: orquestador, adaptadores, cola, memoria, costes), `workspace` (proyectos, chat, archivos, VS Code), `business` (Fase 9+). Servicios comunes desacoplados.
- **Base de datos:** `node:sqlite` integrado (sin dependencias nativas): transacciones, WAL, migraciones versionadas propias, índices, FTS5 para búsqueda global, backups con `VACUUM INTO`. BD de producción `data/spooky.db` y de pruebas separada (`tests/` usa una BD temporal).
- **Frontend:** React + Vite, carga bajo demanda por módulo; tokens de diseño CSS propios para los 4 temas (sin librería de UI pesada).
- **Adaptadores de IA:** procesos hijos de los CLI oficiales (`claude -p`, `codex exec`, `agy -p`) con salida JSON, cancelables, con timeout, reintentos limitados, circuit breaker y detección de cuota. La ruta de cada binario se detecta dinámicamente (las extensiones cambian de carpeta al actualizarse). Adaptador "transferencia manual" como respaldo universal.
- **Remoto (Fase 15):** se evaluará Firebase/otras opciones sin activar facturación.

## 7. Riesgos principales
| Riesgo | Mitigación |
|---|---|
| Cambios de política o cuota de los proveedores | Adaptadores aislados, transferencia manual siempre disponible, cuotas desconocidas mostradas como desconocidas. |
| RAM libre baja | Sin Electron; un agente simultáneo por defecto; procesos CLI liberados al terminar. |
| Rutas de CLI dentro de extensiones (auto-actualización, Codex en versión alpha) | Detección dinámica + verificación de `--version` al iniciar. |
| Agentes editando archivos reales | Mínimo privilegio, lista de carpetas autorizadas, protección frente a traversal/symlinks/junctions, supervisión por etapas, Git local. |
| Prompt injection desde archivos o webs | Contenido externo tratado como dato; acciones sensibles requieren aprobación humana. |
| Sobreingeniería | Fases pequeñas; solo lo esencial primero. |

## 8. Costes
Gasto adicional: **0**. Todo usa las suscripciones existentes y software gratuito. Firebase, dominios, APIs de pago y Ollama quedan fuera salvo autorización.

## 9. Viabilidad
Viable en local con las herramientas actuales. Limitaciones conocidas: (a) Gemini automático depende de confirmar la política o de una API key; (b) sin PC encendido no hay ejecución hasta la Fase 15 y con costes por evaluar; (c) chats internos de las extensiones no se sincronizan: la continuidad se basa en archivos compartidos (HANDOFF/DECISIONS/PROGRESS).

## 10. Plan concreto de la Fase 1 — Fundamentos
**Objetivo:** esqueleto real, seguro y probado sobre el que se construirán todas las fases. Sin interfaz final todavía (eso es Fase 2).

Subetapas:
1. **Git local** (`git init`, `.gitignore` que excluye `data/`, `tmp/`, `backups/`, `node_modules/`, secretos).
2. **Estructura:** `app/server`, `app/web`, `app/core`, `tests/`, `data/`, `tmp/`, `backups/`, `docs/`.
3. **Configuración:** `package.json` con versiones fijas + `package-lock.json`, TypeScript estricto, configuración por entorno (desarrollo / pruebas / producción) sin secretos.
4. **Base de datos:** capa SQLite con migraciones versionadas, transacciones, WAL, FTS5; esquema inicial mínimo (configuración, carpetas autorizadas, registro de auditoría, cola de tareas persistente con idempotencia). **Vacía**: sin datos de ejemplo.
5. **Seguridad base:** servidor solo en 127.0.0.1, token local, validación de entradas, guardia de rutas (traversal/symlink/junction), cabeceras de seguridad, registro de auditoría, parada de emergencia.
6. **Recuperación:** backup y restauración de la BD, checkpoints de la cola, reanudación tras reinicio.
7. **Pruebas:** unitarias e integración con `node:test` sobre BD de pruebas separada (migraciones, guardia de rutas, backup/restauración, idempotencia de la cola).
8. **Docs:** README (cómo iniciar y por qué), `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/COST_CONTROL.md`.

**Dependencias que requieren tu autorización** (locales al proyecto, vía npm; sin scripts de instalación nativos):
| Paquete | Para qué | Licencia |
|---|---|---|
| `typescript`, `tsx` | Compilar y ejecutar TypeScript | Apache-2.0 / MIT |
| `fastify` | Servidor HTTP rápido y con validación | MIT |
| `zod` | Validar entradas y configuración | MIT |
| `vite`, `@vitejs/plugin-react`, `react`, `react-dom` | Interfaz (se instalan en Fase 1 para dejar la base lista; se usan en Fase 2) | MIT |
Estimación: ~120–180 MB en `node_modules`. Se revisará `npm audit` y el árbol de dependencias antes de dar por buena la instalación.

**Criterios de aceptación:** `npm test` pasa; el servidor arranca en <1 s en 127.0.0.1 y rechaza peticiones sin token; la BD se crea vacía con migraciones; backup → borrado → restauración recupera los datos; un acceso a ruta fuera de las autorizadas (incluido vía junction) es rechazado; Git ignora datos y secretos.

**Complejidad:** media-baja. **Riesgo:** bajo. **Coste:** 0.

## 11. Decisiones que necesito de ti
1. Aprobar la Fase 0 y empezar la Fase 1.
2. Autorizar `git init` local en `C:\SpookyWorkspace` (sin publicar).
3. Autorizar las dependencias npm listadas.
4. Confirmar `C:\SpookyProjects` como ubicación de proyectos (se creará en Fase 3).
5. Iniciar sesión en Antigravity CLI (ejecutar `%USERPROFILE%\.gemini\bin\agy.exe` y seguir el login) cuando te convenga; no es urgente hasta la Fase 4.

## Fuentes
- https://code.claude.com/docs/en/legal-and-compliance
- https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-plan
- https://developers.openai.com/codex/pricing
- https://help.openai.com/en/articles/11369540-codex
- https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
- https://antigravity.google/docs/cli/overview
- https://discuss.ai.google.dev/t/is-invoking-the-official-antigravity-cli-agy-print-from-a-third-party-developer-tool-an-acceptable-use/175462
