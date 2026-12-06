# HANDOFF — estado actual (se reemplaza en cada sesión, no se acumula)

**Actualizado:** 2026-12-06 · **Agente:** Claude Code (Opus 5.5)
**Fase actual:** 17 — Expansión · **Estado:** tandas 1, 2 y 3 hechas (2026-12-05); revisión de §61 hecha (2026-12-06), **cierre de la Fase 17 pendiente de aprobación del usuario**. Fases 5–16 aprobadas. **No activar facturación ni crear cuentas sin permiso**.
**Continúa:** Codex (pedido por el usuario el 2026-12-06). Ver «Siguiente paso exacto».
**Medidor de límite:** `node tools/claude-usage.ts` (consulta mínima con haiku). Pausar cerca del 98 % de la ventana de 5 h y dejar este archivo al día.
**Repositorio:** https://github.com/pierobz06-design/SpookyWorkspace (público, `main`). Identidad de commits solo de este repositorio: `pierobz06-design <249880928+pierobz06-design@users.noreply.github.com>`.

## Fase 17 (detalle completo en `docs/fase-17/PLAN.md`)
- **Tanda 1**: leer PDF/Word/PowerPoint adjuntos (`app/core/docs/extract.ts`, sin dependencias) y descargar archivos (`GET /api/projects/:id/download`). Real: Codex leyó un PDF.
- **Tanda 2**: versiones con Git (`app/workspace/versions.ts`, `VersionsSheet.tsx`); estimado frente a real con horas (`app/business/estimates.ts`, migración 14, `EstimatesSection.tsx`); investigación de negocios (`app/business/research.ts`, `ResearchSheet.tsx`; Claude con WebSearch solo en investigación, D-076); proyectos académicos (`app/workspace/academic.ts`, migración 15, `AcademicSection.tsx`, atajos del chat, aviso de entregas en Inicio). Decisiones D-076 a D-079.
- **Tanda 3**: prospección (`app/business/prospect.ts`: análisis de una visita con protección de red; «Buscar empresas» como tipo de investigación), plantillas de soluciones (`app/business/templates.ts`) y autooptimización (`app/core/optimize.ts`, Configuración → Mejoras sugeridas, mantenimiento semanal en `start.ts`). Decisiones D-080 a D-082.
- **IA local** (pedida por el usuario): Ollama + Llama 3.2 3B instalados; cuarta IA (migración 16, `runOllama` en `adapters.ts`), solo responde, último recurso de Auto, sin trabajo nocturno. D-083.
- Pruebas: 191/191 y 30/30 E2E. Reales: investigación con 25 fuentes (`tmp/real-research/informe-copia.md`), prospección con 10 empresas y 0 datos personales (`tmp/real-prospects/prospectos-copia.md`), análisis de gob.pe.
- Las migraciones 14 y 15 se aplican solas al abrir la app (con copia previa automática).

## Corrección: pantalla negra en Memoria, Agentes IA, Proyectos y Clientes (2026-12-05, reportado por el usuario)
- Causa: `npm run test:e2e` recompila `dist/web`, que es la interfaz que sirve la app real. El servidor abierto guardaba en memoria el `index.html` viejo, que pedía archivos de secciones ya borrados → la sección fallaba y, sin captura de errores, quedaba en negro.
- Arreglo (D-073): `server/static.ts` revalida la caché por fecha y tamaño; `web/src/lib/lazyPage.tsx` recarga una vez si falta una sección y `PageErrorBoundary` muestra un aviso con «Recargar». También se corrigió una carrera real: contraer el menú justo al abrir podía deshacerse al llegar los ajustes guardados (`App.tsx`, `earlyPatch`).
- Pruebas: `tests/static.test.ts` y E2E «nunca pantalla vacía» (oculta el archivo de Memoria con la caché del navegador desactivada). E2E más robustas: `clickUntil` para filas que se redibujan. 162/162 y 29/29 E2E en 3 corridas seguidas.
- **El usuario debe cerrar la app (Configuración → Acerca de → Cerrar) y abrirla de nuevo una vez** para que el servidor use el código corregido.

## Fase 16 — Auditoría final (2026-12-05)
- Informe: `docs/fase-16/AUDITORIA.md`. 0 vulnerabilidades; licencias de producción permisivas; base real limpia; rendimiento igual o mejor que en F8; 104 MB de temporales de pruebas borrados.
- Hueco corregido (§55): `app/workspace/editGuard.ts` + `replies.ts`: turno por proyecto (una IA con escritura a la vez; las demás esperan 30 s) y aviso en el chat y el Historial si una IA modifica archivos que el usuario editó en las últimas 2 h. Pruebas: `tests/editGuard.test.ts`.
- Accesibilidad: prueba E2E por las 10 secciones (controles con nombre, un h1, idioma). Espera por defecto de las E2E: 10 s (había fallos intermitentes a los 5 s con el PC ocupado).
- Instalación: `scripts/update.ps1` (`npm run update`, probado en sus dos paradas) y README reescrito para §59. PWA descartada (D-071). Decisiones D-070 a D-072.
- Permisos de `data\` restringidos a usuario, SYSTEM y administradores (autorizado; copia previa en `backups\data-acl-antes.txt`; revertir con `icacls C:\SpookyWorkspace\data /reset /t`). App comprobada después.
- Pruebas: 161/161 y 28/28 E2E.

## Fase 15, Paso 1 — «Enviar a la nube» (2026-12-05)
- `app/workspace/cloud.ts`, migración 13 (`cloud_runs`), rutas `/api/cloud*` en `routes/agents.ts`, revisión cada 15 min en `start.ts`, aviso `cloud_result` en Inicio, `pages/agents/CloudWork.tsx` (botón «Enviar a la nube» en cada objetivo nocturno). Plan y verificación de proveedores: `docs/fase-15/PLAN.md`. Decisiones D-067 a D-069.
- Claude: `claude --cloud` exige una terminal interactiva → la app abre una ventana de consola visible. Codex: `codex cloud exec --env` sin ventana, estado con `codex cloud list --json`.
- La app solo lee GitHub (`git ls-remote`) para encontrar ramas nuevas; nunca hace push, merge ni aplica cambios.
- Pruebas: 158/158 y 27/27 E2E. **Real con Claude: sesión creada en claude.ai/code** (primera vez: colores, avisos y confiar en la carpeta). Codex sin prueba real (falta un entorno del usuario).

## Prueba real de punta a punta (2026-12-05, autorizada por el usuario)
- En producción: negocio → empresa → bloqueo sin consentimiento → contacto → demo → cotización → propuesta → política → mensaje recibido → borrador real de Gemini (18 s, escalado) → envío → paquete de reunión (PPTX, DOCX, PDF) → aceptada → por cobrar → cobrado → Mensajes → objetivo nocturno → búsqueda. 16/16 correctas en 20 s. Después se borró todo (verificado en la base); quedan solo la auditoría (inmutable) y el registro de esa llamada a Gemini.
- Nuevo: eliminar negocios vacíos y desactivar la política comercial (rutas, interfaz y pruebas).

## Fase 14 (2026-12-05)
- `app/workspace/autonomy.ts` (programador, informe), migración 12 (`night_jobs`, `night_runs`), ajustes `autonomy.enabled` / `autonomy.window`, ciclo por minuto en `start.ts` (suspende el cierre por inactividad si está activa), rutas `/api/autonomy*`, sección **Trabajo nocturno** en Agentes IA, informe en Inicio. Plan: `docs/fase-14/PLAN.md`. Pruebas: 151/151 y 27/27 E2E.

## Fase 13 (2026-12-05)
- `app/business/finances.ts`, migración 11 (`fin_entries`, `fin_recurring`), rutas `/api/finances*` y `/api/quotes/:id/receivable`, página **Finanzas**, vencidos en Inicio, botón «Registrar cobro pendiente» en cotizaciones aceptadas. Plan: `docs/fase-13/PLAN.md`. Pruebas: 147/147 y 26/26 E2E. Ya no queda ningún módulo «pendiente» en el menú.

## Fase 12 (2026-12-05)
- `app/core/docs/{zip,docx,pptx,edge}.ts` (sin dependencias), `app/business/meetings.ts`, migración 10 (`meetings`), bandeja `inbox()` en `comms.ts`, rutas `/api/meetings*` y `/api/inbox`, páginas **Reuniones** y **Mensajes** (ya no pendientes). Plan: `docs/fase-12/PLAN.md`. Pruebas: 141/141, 25/25 E2E, Office real y Gemini real.
- Se corrigió un fallo de la hoja «Nueva oportunidad»: si las empresas cargaban tarde, se borraba lo escrito.

## Fase 11 (2026-12-05)
- `app/business/comms.ts`, migración 9 (`crm_messages`), ajuste `commercial.policy`, rutas en `routes/business.ts` (el ejecutor de IA llega por `AppDeps.agentRunner`; en pruebas solo simulado), `pages/clients/{Conversation,PolicySheet}.tsx`. Verificación legal y diseño: `docs/fase-11/PLAN.md`. Pruebas: 134/134, 24/24 E2E y una prueba real con Gemini.

## Fase 10 (2026-12-05)
- `app/business/quotes.ts` (motor de precios), `app/business/flow.ts` (demo privada y propuesta), migración 8 (`quotes`), rutas en `routes/business.ts`, `pages/clients/CommercialFlow.tsx` dentro de la oportunidad. Plan: `docs/fase-10/PLAN.md`. Pruebas: 126/126 y 23/23 E2E.

## Fase 9 (2026-12-05)
- `app/business/crm.ts`, `app/server/routes/business.ts`, migración 7, páginas **Negocios** y **Clientes**, seguimientos en Inicio. Pruebas: 120/120 y 22/22 E2E.
- Antes de la Fase 11 (comunicación con clientes) hay que verificar la Ley 29733 y su reglamento vigentes (§45) y no declarar cumplimiento sin evidencia.

## Fase 8 (2026-12-05)
- `tests/validation.test.ts` (rutas sin sesión, inyección, recuperación tras corte), `tools/bench.ts` (rendimiento real), comparación directo frente a SpookyWorkspace, indexación por tandas. Informe: `docs/fase-8/VALIDACION.md`. Pruebas: 113/113 y 21/21 E2E.

## Fase 7 (2026-12-05)
- `app/workspace/memory.ts`, `app/server/routes/memory.ts`, migración 6 (`memories`, `memory_fts`, `skills`, `message_feedback`), recuerdos y habilidades en las instrucciones, propuestas `[[RECUERDO]]`, página **Memoria**, valoraciones en el chat y Evaluación en Agentes IA. Pruebas: 109/109 y 21/21 E2E.

## Fase 6 (2026-12-05)
- `app/workspace/repoIndex.ts`, migración 5 (`repo_files`, `repo_fts`), runtime con indexación en segundo plano e incremental por vigilante, mapa en las instrucciones al iniciar sesión, búsqueda en el código en Archivos. Pruebas: 102/102 y 20/20 E2E.

## Fase 5 (2026-12-05)
- `app/core/ai/router.ts` (Auto, disponibilidad, disyuntor y presupuesto), `ReplyWorker` reescrito (relevo, revisión, económico, aplazar), migración 4 (`projects.options`, `agent_health`), `TaskQueue.defer`, interfaz (Auto en el chat, motivo visible, Agentes IA con pausas, relevo y presupuesto, ajustes de orquestación por proyecto).
- Pruebas: 96/96 y 20/20 E2E. Reales: relevo Claude (en pausa) → Gemini 12,5 s; Codex creó `suma.js` y Claude hizo la revisión independiente.

## Hecho en la sesión anterior (Fase 4)
- Fase 3 verificada: VS Code se abrió de verdad desde la app (carpeta + archivo) y reutilizó la ventana al repetir (§33). El usuario inició sesión en Antigravity CLI; su cuota está visible.
- Política: los términos oficiales de Antigravity (sección 6) permiten el CLI sin modificar en modo headless → Gemini pasa a automático (D-027). Detalle y verificación en `docs/fase-4/PLAN.md`.
- Fase 4: migración 3 (`messages.status/meta`, `agent_sessions`, `agent_runs`, `agent_quota`), `app/core/ai/*`, `app/workspace/replies.ts`, `app/server/routes/agents.ts`, chat con selector de IA, respuesta en vivo, propuesta → "Aprobar y aplicar", página **Agentes IA**.

## Pruebas
- `npm run check`: tipos OK + **89/89** (lectura de eventos reales de los 3 CLI, argumentos y seguridad, regla de comandos de Gemini, trabajador con IA simulada: sesiones, supervisión, cuota, cancelación, parada, concurrencia).
- `npm run test:e2e`: **19/19** con IA simulada (respuesta en vivo, propuesta, aprobación, archivo creado, página Agentes IA).
- **Reales** (proyecto temporal, borrado después): Claude propuso → se aprobó → creó `hola.txt` (18,6 s + 11,5 s). Codex leyó ese archivo (38,7 s). Gemini listó y leyó (≈ 20–37 s) y retomó su sesión. Problemas reales encontrados y corregidos: las instrucciones impedían inspeccionar (Codex y Gemini se negaban); Antigravity bloquea comandos en modo automático → reglas de solo lectura por sesión; una tubería inofensiva hacia `Select-Object` estaba bloqueada.
- Las pruebas automáticas **nunca** llaman a las IA reales (D-032).

## Notas para quien continúe
- Editar con Node o con las herramientas del editor, nunca con `Set-Content` de PowerShell 5. Para scripts con rutas de Windows, usar archivos `.ts` (no `node -e` con escapes).
- En los scripts de prueba, `worker.tick()` toma la tarea **más antigua** de la cola, no necesariamente la recién creada.
- Gemini tarda más (20–120 s al retomar sesiones). Codex no informa la cuota en modo automático ("desconocida").
- El costo que informa Claude es un equivalente estimado en API (≈ US$ 0,25 por respuesta medido): no es un cobro con suscripción.

## Sesión 2026-12-06 (Claude Code)
- Revisión de §61: `docs/fase-17/CRITERIOS-61.md` → 24 de 27 cumplen (5 con límites), 3 parciales por falta de prueba real (Free, comparación con Gemini, aprendizaje con uso real). Ningún módulo del menú queda «en desarrollo».
- TRACEABILITY: filas §61 (Pendiente → Parcial) y §7 (estaba desactualizada) corregidas.
- Pruebas: `npm run check` 191/191. Sin cambios de código.
- **Sin commit**: el commit/push de `docs/fase-17/CRITERIOS-61.md`, `docs/TRACEABILITY.md` y este archivo fue bloqueado por el clasificador de permisos de Claude Code. Quedan sin confirmar en el árbol de trabajo.
- **Entorno de Codex en la nube: creado y publicado por el usuario** desde la app de escritorio de Codex (Configuración → Codex Cloud → Entornos → «SpookyWorkspace», repositorio pierobz06-design/SpookyWorkspace, uso «Privado»). Al crearlo, Codex validó en Linux: `npm ci`, compilación, tipos y `npm run dev` correctos; 180/191 pruebas (10 fallos + 1 omitida por ser propias de Windows: rutas de Windows, `cmd`, OEM 850) y E2E omitidas (sin Edge). Es esperable: la app es para Windows.
- **Problema abierto:** el CLI de la extensión de VS Code (`openai.chatgpt-26.1201.41126`, `codex-cli 0.174.0-alpha.17`, sesión «Logged in using ChatGPT») sigue respondiendo `no cloud environments are available for this workspace` a `codex cloud exec --env …`, y `codex cloud list --json` da `{"tasks":[]}`. El usuario confirma que la cuenta y el espacio de trabajo de la extensión y de la app de escritorio coinciden. Hipótesis: este CLI alpha no ve los entornos nuevos (con borrador/publicación). La app de escritorio (`OpenAI.Codex 26.1201.5006.0`, en WindowsApps) trae su propio `codex.exe`, pero no se pudo ejecutar desde fuera del paquete.

## Pendientes del usuario
1. **Ollama**: en la ventana de bienvenida pulsar «No thanks, I'll use Ollama locally» (no hace falta cuenta; la cuenta es solo para modelos en la nube de Ollama, que no se usan). La pantalla «Run Ollama» se puede cerrar.
2. **Reiniciar SpookyWorkspace** una vez (si la ventana no responde, el servidor ya se cerró por inactividad: basta con abrir el acceso directo). Al abrir se aplican solas las migraciones 14–16 con copia previa. Luego probar las tandas 1 a 3 de la Fase 17 y la IA «Local» en el chat.
3. ~~Entorno de Codex en la nube~~: **hecho** el 2026-12-06 (creado y publicado).
4. Recomendado: revisión legal de la política comercial antes de comunicar a escala (docs/fase-11/PLAN.md).

## Siguiente paso exacto (para Codex)
1. **Guardar lo de hoy en Git** (el usuario tiene autorizados los commits y el push en este repositorio): `git add docs/fase-17/CRITERIOS-61.md docs/TRACEABILITY.md docs/HANDOFF.md` y un commit en español, p. ej. «Fase 17: revisión de los criterios finales de aceptación (§61)», con la identidad local del repositorio; luego `git push`.
2. **Hacer que `codex cloud exec` vea el entorno publicado.** Probar, en este orden y sin instalar nada sin permiso del usuario:
   - Repetir `codex cloud exec --env <id> "…"` con el binario de la extensión (ruta en «Rutas útiles»). Obtener el identificador real del entorno (interfaz `codex cloud`, o pedírselo al usuario: Configuración → Codex Cloud → Entornos → SpookyWorkspace).
   - Si sigue sin verlo: comprobar si hay una versión más nueva de la extensión o del CLI que reconozca estos entornos. **Actualizar requiere permiso del usuario.**
   - Si ningún CLI lo ve: documentarlo como limitación en `docs/fase-15/PLAN.md` y en TRACEABILITY §51 («Codex en la nube solo desde su app/web hasta que el CLI lo soporte») y que `app/workspace/cloud.ts` muestre ese aviso en vez de un error genérico (ya traduce los errores de «environment» en la línea ~330; añadir el caso «no cloud environments are available»).
3. **Prueba real de «Enviar a la nube» con Codex** de punta a punta (objetivo de solo lectura, p. ej. «resume la estructura del repositorio sin cambiar archivos»), comprobar el estado con `codex cloud list --json`, y documentar en `docs/fase-15/PLAN.md`, TRACEABILITY §51 y `docs/fase-17/CRITERIOS-61.md` (fila «Integraciones comprobadas»). Anotar que las pruebas propias de Windows fallan en la nube de Codex (Linux) y es esperable.
4. Después: pedir al usuario la aprobación para **cerrar la Fase 17** (§61 ya revisado). Opcional, con su permiso para gastar cuota: la comparación directa con Gemini (§17).
5. Al terminar: `npm run check` (y `npm run test:e2e` si cambió la interfaz), y reemplazar este HANDOFF.

## Rutas útiles (se detectan solas: `app/core/ai/agents.ts`)
- Claude: `%USERPROFILE%\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude.exe`
- Codex: `%USERPROFILE%\.vscode\extensions\openai.chatgpt-*\bin\windows-x86_64\codex.exe`
- Antigravity: `%USERPROFILE%\.gemini\bin\agy.exe` (configuración: `~/.gemini/antigravity-cli/settings.json`; no se modifica)
- VS Code CLI: ruta de `cli.js` dentro de `…\Microsoft VS Code\bin\code.cmd`
