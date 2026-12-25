# Arquitectura

Monolito modular (§9): un solo proceso Node con módulos separados. Es simple de mantener y consume poca memoria (~90 MB medidos).

```
Acceso directo → scripts/launch.ps1 → (inicia el servidor oculto si hace falta)
        │
Edge en modo app ── app/web: React (compilado en dist/web)
        │  HTTP solo en 127.0.0.1 + cookie de sesión
        ▼
app/server  ── Fastify: autenticación local, cabeceras de seguridad, API, archivos de la interfaz
        │
        ▼
app/core    ── servicios comunes, sin dependencias de la interfaz
  ├─ config.ts            entornos (development / test / production) y rutas
  ├─ db/                  SQLite integrado, migraciones, copias, CLI
  ├─ security/            guardián de rutas, carpetas autorizadas, auditoría
  ├─ queue/               cola persistente de tareas
  ├─ settings.ts          ajustes con valores por defecto en código
  ├─ search.ts            búsqueda global (FTS5)
  ├─ home.ts              resumen de Inicio a partir de datos reales
  └─ system.ts            parada de emergencia

app/workspace ── módulo Workspace (Fase 3)
  ├─ projects.ts          crear, importar, editar, archivar, exportar y quitar (sin borrar archivos)
  ├─ conversations.ts     chat: conversaciones, mensajes, adjuntos y respuesta en cola
  ├─ files.ts             lectura de archivos confinada a la carpeta del proyecto
  ├─ git.ts               estado y diferencias (solo lectura)
  ├─ watcher.ts           detección de cambios guardados fuera de la app (fs.watch recursivo)
  ├─ runner.ts, decode.ts ejecución no bloqueante de comandos; salida UTF-8/OEM 850
  ├─ desktop.ts           VS Code, Explorador y selector de carpetas de Windows
  ├─ events.ts            historial por proyecto
  └─ runtime.ts           vigilantes y procesos vivos (se liberan al cerrar)

app/server/routes/workspace.ts ── API de proyectos

app/web/src ── interfaz
  ├─ App.tsx              estructura, rutas, sondeo de Inicio, tema, estado de conexión
  ├─ nav.ts               módulos del menú y la fase en que llega cada uno
  ├─ lib/                 cliente de API, enrutador mínimo, tema, etiquetas, formatos, sondeo
  ├─ components/          barra superior, menú, búsqueda, iconos y piezas comunes (ui.tsx)
  ├─ pages/               Inicio, Proyectos, Configuración, módulo pendiente
  ├─ pages/project/       espacio de proyecto: Chat, Archivos, Ejecución, Historial, Ajustes
  └─ styles/              tokens.css (temas) y app.css (componentes)
```
```
app/core/ai ── núcleo de IA (Fase 4)
  ├─ agents.ts            detección de binarios, versión, sesión y cuota (sin gastar tokens; caché de 10 min)
  ├─ adapters.ts          argumentos y lectura de eventos de claude / codex / agy; errores clasificados
  └─ prompt.ts            acceso según el modo de supervisión e instrucciones al agente
app/workspace/replies.ts  trabajador que procesa las tareas chat.reply de la cola
app/server/routes/agents.ts  API de agentes y aprobación de propuestas
```
Módulo futuro: `app/business` (Fase 9+).

## Negocios y CRM (Fase 9, `app/business/crm.ts`)
- Tablas `businesses`, `companies` (RUC opcional y único), `contacts` (consentimiento, base, fecha, baja), `opportunities` (12 estados, importe en céntimos, próxima acción) y `crm_activities` (notas, seguimientos, cambios de estado, consentimientos). `projects.business_id` vincula proyectos y negocios.
- Reglas: estados de "contactado" en adelante y actividades de llamada, reunión o correo exigen un contacto autorizado; un rechazo exige motivo; la próxima acción con fecha genera un seguimiento que aparece en Inicio cuando vence.
- API: `/api/businesses*`, `/api/companies*`, `/api/contacts*`, `/api/opportunities*`, `/api/activities*`, `/api/crm-export/:kind`. Interfaz: **Negocios** y **Clientes**.

## Flujo comercial (Fase 10, `app/business/quotes.ts` y `flow.ts`)
- Tabla `quotes` (migración 8): entrada completa en JSON + importes clave en columnas; estados borrador → aprobada → enviada → aceptada/rechazada. Los totales se recalculan siempre en el servidor (`computeQuote`).
- `createDemoProject` crea un proyecto con carpeta y lo vincula (`opportunities.project_id`, `projects.business_id`). `proposalHtml` genera la propuesta escapada y sin costos internos; `saveProposalToProject` la guarda en `propuestas/` con `PathGuard`.
- API: `/api/opportunities/:id/demo`, `/api/opportunities/:id/quotes`, `/api/quotes/:id` (PATCH, DELETE), `/api/quotes/:id/status`, `/api/quotes/:id/proposal` (GET descarga, POST guarda en el proyecto).

## Memoria y aprendizaje (Fase 7, `app/workspace/memory.ts`)
- `memories` + `memory_fts`: global o por proyecto; solo `validated` y vigente llega a las instrucciones (≤ 2000 caracteres, por relevancia con el mensaje y preferencias), y solo al iniciar sesión.
- Las IA proponen con `[[RECUERDO: …]]` → recuerdo `proposal` (confianza baja) que el usuario valida o rechaza en **Memoria**; al validar se avisa de posibles duplicados o contradicciones.
- `skills`: procedimientos activables por palabras clave, solo con evidencia. `message_feedback`: "Útil" / "No útil" en cada respuesta; `agentStats()` en Agentes IA.
- API: `/api/memories*`, `/api/memories-export`, `/api/messages/:id/remember`, `/api/messages/:id/feedback`, `/api/skills*`.

## Repositorios y contexto (Fase 6, `app/workspace/repoIndex.ts`)
- `repo_files` (ruta, tamaño, fecha, SHA-1, lenguaje, líneas, símbolos, importaciones) + `repo_fts` (búsqueda de texto completo del código).
- Indexación completa en segundo plano al crear o importar y al arrancar si falta; luego incremental: el vigilante reindexa solo los archivos cambiados.
- `repoMap()`: resumen del proyecto (lenguajes, dependencias externas, archivos con sus símbolos) dentro de un presupuesto de caracteres, entregado a la IA al iniciar sesión.
- API: `GET/POST /api/projects/:id/index`, `GET /api/projects/:id/code-search?q=`. Interfaz: búsqueda en el código y estado del índice en Archivos.

## Orquestación (Fase 5, `app/core/ai/router.ts`)
- **Auto**: tipo de petición (`triage.ts`: desarrollo, investigación o pregunta) → orden de preferencia → se descartan las IA no disponibles (desactivadas, sin sesión, en pausa o sin cuota) → en preguntas, la más rápida según la mediana medida. El motivo se guarda en el mensaje y se ve en el chat.
- **Relevo**: ante `quota`, `auth`, `not_installed`, `network` o `timeout`, la tarea se cierra y se reencola con otra IA (`failoverFrom`), como máximo 2 veces. La nueva IA recibe el historial e instrucciones de revisar el estado real.
- **Disyuntor** (`agent_health`): cuota → pausa hasta la renovación conocida (o 30 min); sesión o instalación → 30 min; 3 fallos de red en 10 min → 10 min. Se puede quitar desde Agentes IA.
- **Presupuesto**: `budget.dailyRuns` (60) y `budget.projectDailyRuns`; al superarlo no se toman tareas (o se aplazan hasta medianoche) y aparece un aviso en Inicio con "Ampliar hoy".
- **Revisión independiente** (`projects.options.collabReview`): tras escribir cambios se encola una tarea `review` para otra IA, en solo lectura.
- **Económico** (`projects.options.economy`): menos razonamiento y 6 mensajes de historial.

## Buscador de clientes y web demo (`app/business/`)
- `finder.ts` busca en segundo plano, una búsqueda a la vez. Une Google Places (`places.ts`, si hay clave) con la investigación de Gemini, visita cada web con `prospect.ts` y aplica reglas fijas. Tablas `prospect_searches` y `prospects` (migración 20). Lo de Google vive en memoria: al reiniciar hay que volver a buscar.
- `webDemo.ts` crea el proyecto y un equipo con `profile` web. En sus etapas las IA solo leen y no usan sesiones, historial ni mapa del proyecto: `ReplyWorker` toma de `webHooks` la petición corta de cada una (`prompt`), guarda la investigación (`research`) y arma la web (`build`).
- `webDesign.ts` define la ficha de diseño, lo único que escribe Codex: plantilla, tres colores, textos y números de producto. La valida, ajusta los colores para que se lean y prepara las peticiones.
- `webRender.ts` pinta `sitio/` con la ficha, `negocio.json` y los archivos de `app/business/plantillas/` (vitrina, revista, carta y oficio). La vitrina suma `tienda.js` (portada, carruseles, aparición al bajar y filtro por precio) y sus letras; `pedido.js` pide distrito, día y dedicatoria antes de abrir WhatsApp. Todo dato del negocio se escapa. Cabeceras, formulario y función del servidor son fijos. Después audita `webAudit.ts`; si la ficha o la auditoría fallan, Codex corrige hasta 2 veces. Los cambios de texto que pide Claude los aplica la app con `applyEdits`. Las fotos ocultas se anotan en `fotos-ocultas.json` junto al material.
- `GET /api/opportunities/:id/web-demo` da las etapas y el consumo por IA de la demo; `POST .../web-demo/open` la abre en el navegador.
- `siteInfo.ts` lee la web actual del negocio antes de que investigue Gemini y deja `docs/negocio` con `negocio.json`, `textos.md`, `imagenes.json` e `imagenes/`. `businessFolder.ts` define y valida ese formato (`negocio/1`), el mismo de la «Carpeta para IA» de WebCatalog Extractor (`exporters/ai_package.py` en ese programa). Lo importado se guarda en `data/<entorno>/catalogos/<oportunidad>`; si es una carpeta completa, no se visita la web.
- `app/workspace/lessons.ts` guarda `data/<entorno>/lecciones.md`. Quien corrige termina con una línea [[LECCION: ...]].

## Trabajo en equipo (Fase 18, `app/core/ai/triage.ts` y `app/workspace/team.ts`)
- `assessWork` decide con reglas fijas, sin gastar IA, el tipo (código, investigación o pregunta), el tamaño y si la petición es delicada (acceso, pagos, base de datos, seguridad).
- Por defecto trabaja una sola IA, sea cual sea el tamaño. Información reciente (`needsWeb`): Gemini, y si falta, Codex. Código delicado: planifica Claude, Codex aplica hasta 3 pasos y revisa Claude. Web para un cliente: investiga Gemini, Codex llena la ficha de diseño, la app arma la web y revisa Claude. Con la revisión independiente activada en el proyecto, otra IA revisa siempre. Si falta una IA, otra ocupa su puesto; quien escribió no revisa.
- Cada etapa es una tarea `chat.reply` con `teamId`. El estado está en `team_runs` (migración 17) y el consumo por papel en `agent_runs`.
- Antes del primer cambio se copia el proyecto en `data/<entorno>/equipo/<id>` (sin secretos ni dependencias, 30 MB como máximo). Quien revisa recibe solo la petición, el plan, las diferencias y el resultado de las pruebas. La copia se borra al terminar.
- Las pruebas las ejecuta la app. Si fallan, se corrige sin gastar una revisión. Tras 2 correcciones sin éxito, se detiene y avisa.
- Una IA que retoma su sesión recibe las novedades que escribieron las otras.
- Sin equipo: IA elegida a mano, opción apagada en Ajustes del proyecto y trabajo nocturno.
- Comparación con IA reales: `node tools/compare-team.ts CARPETA_VACIA team|claude|codex|gemini [carrito|acceso]` (gasta cuota).

## IA (Fase 4)
Flujo: el usuario envía un mensaje eligiendo la IA → se guarda y se encola `chat.reply { agent, phase }` → `ReplyWorker` (1 a la vez por defecto) la toma → arma las instrucciones según el modo de supervisión → ejecuta el CLI oficial en la carpeta del proyecto → va guardando el texto en el mensaje del asistente (la interfaz lo consulta cada 1,2 s mientras responde) → guarda la sesión del agente para la próxima vez → registra el consumo en `agent_runs`.

| Agente | Comando | Lectura | Escritura | Retomar |
|---|---|---|---|---|
| Claude | `claude -p --output-format stream-json --verbose --restricted --strict-mcp-config` (stdin) | `--permission-mode plan` | `acceptEdits` | `--resume` |
| Codex | `codex exec --json --skip-git-repo-check -C <dir> -c approval_policy="never" -` (stdin) | `-s read-only` | `-s workspace-write` | `exec … resume <id> -` |
| Gemini | `agy -p "<texto>" --output-format stream-json --sandbox --settings <reglas>` | `--mode plan` | `--mode accept-edits` | `--conversation` |

- Supervisado y Aprendizaje: la primera etapa es de lectura. Si el agente termina con `[[PROPUESTA]]`, el mensaje queda como propuesta; **Aprobar y aplicar** encola la etapa de escritura (`resume_policy: verify`) en la misma sesión.
- Errores: `quota`, `auth`, `not_installed` y `timeout` no se reintentan; `network` y `other`, hasta 3 intentos. La cancelación mata el árbol de procesos.
- En el entorno de pruebas el trabajador solo existe con una IA simulada: las pruebas nunca gastan cuota real.

## Proyectos (§31–38)
- **Crear**: se crea una carpeta vacía con el nombre del proyecto en la ubicación configurada (por defecto `C:\SpookyProjects`, que se crea y autoriza solo al hacer el primer proyecto). No se elige framework ni se instala nada.
- **Importar**: vincula una carpeta existente. Esa carpeta, y solo esa, queda autorizada. Se rechazan discos completos, carpetas del sistema, AppData, la carpeta de usuario entera y cualquier carpeta que contenga los datos de SpookyWorkspace.
- **Sin carpeta**: proyectos de conversación o investigación.
- **Quitar**: exige escribir el nombre. Borra conversaciones, adjuntos e historial, cancela tareas pendientes y retira el permiso. **Nunca borra los archivos del proyecto.**
- **Chat**: cada mensaje del usuario se guarda y encola una tarea `chat.reply` (cola persistente). Sin agentes conectados, la tarea espera (§10); los agentes la procesarán desde la Fase 4. Los adjuntos (≤ 15 MB cada uno, ≤ 25 MB por mensaje) se guardan en `data/<entorno>/attachments/<proyecto>/` con su SHA-256.
- **Cambios externos**: un vigilante por proyecto activo (máximo 30) agrupa ráfagas de cambios cada 1,5 s y las registra en el historial. Ignora `node_modules`, `.git`, `dist` y similares. Solo ve cambios guardados en disco.
- **Ejecución**: `cmd /d /s /c "<comando>"` en la carpeta del proyecto, sin ventana. Como máximo 4 a la vez; salida guardada (últimos 256 KB); se detiene el árbol de procesos con `taskkill /T`; las direcciones `localhost` de la salida se ofrecen como vista previa. Las ejecuciones que un cierre brusco deja a medias se marcan como interrumpidas.
- **VS Code**: se localiza a partir del `code.cmd` oficial del PATH y se llama a `Code.exe` con su `cli.js` (sin pasar por cmd.exe). VS Code reutiliza la ventana si la carpeta ya está abierta.

## API (todas exigen sesión salvo las marcadas)
| Ruta | Uso |
|---|---|
| `GET /api/health` (pública) | Comprobación de vida |
| `GET /auth/session?t=` (pública) | Canjea el token del lanzador por la cookie de sesión |
| `GET /api/home` | Resumen de Inicio |
| `GET/PATCH /api/settings` | Ajustes editables: tema, menú contraído, cierre por inactividad, retención de copias |
| `GET /api/search?q=` | Búsqueda global |
| `POST /api/tasks/:id/review` · `/cancel` | Decidir sobre tareas interrumpidas o detenerlas |
| `GET /api/system/status` | Versión, entorno, esquema, cola |
| `POST /api/system/emergency-stop` · `/resume` | Parada de emergencia |
| `GET/POST /api/system/backups` | Listar y crear copias |
| `POST /api/system/shutdown` | Cerrar el servidor desde la interfaz |
| `GET /api/system/integrations` · `POST /api/system/pick-folder` | VS Code y Git detectados · selector de carpetas de Windows |
| `GET/POST /api/projects` · `POST /api/projects/import` | Listar, crear, importar |
| `GET/PATCH/DELETE /api/projects/:id` · `GET …/export` | Ver, editar o archivar, quitar, exportar |
| `POST /api/projects/:id/open` | Abrir en VS Code o en el Explorador (carpeta o archivo) |
| `GET /api/projects/:id/files` · `/file` · `/image` · `/git` · `/git/diff` · `/events` | Archivos, imágenes, Git e historial |
| `GET/POST /api/projects/:id/conversations` · `PATCH /api/conversations/:id` | Conversaciones |
| `GET/POST /api/conversations/:id/messages` · `GET /api/attachments/:id` | Mensajes y adjuntos |
| `GET/POST /api/projects/:id/commands` · `DELETE /api/commands/:id` | Comandos guardados |
| `POST /api/projects/:id/runs` · `GET /api/runs/:id` · `POST …/stop` | Ejecutar, seguir y detener |
| Resto de rutas `GET` | Archivos de `dist/web` (`/assets/*` públicos) o `index.html` para las rutas de la aplicación |

## Interfaz
React 19 sin librerías de interfaz, enrutador ni gestor de estado: un enrutador de ~30 líneas sobre `history`, `fetch` con cookie, y CSS propio con tokens. Inicio se refresca cada 15 s solo con la ventana visible; con la ventana minimizada se envía un latido cada 5 min para que el cierre por inactividad no apague el servidor. Proyectos, Configuración y cada pestaña del proyecto se cargan bajo demanda. Tamaño compilado: ~250 KB de JS inicial (≈ 79 KB comprimido), entre 2 y 10 KB por módulo bajo demanda, y 22 KB de CSS.

## Ciclo de vida del proceso
El lanzador inicia `node app/server/main.ts --env=production` oculto, con la salida en `data/production/logs/server.log` (rota a partir de 5 MB). Si ya hay una ventana abierta, el lanzador la trae al frente en lugar de abrir otra; si el servidor tuvo que arrancar de cero, cierra antes las ventanas antiguas de Edge con sesión caducada. El servidor se cierra por: botón Cerrar, señal del sistema o inactividad (30 min por defecto, nunca con tareas o comandos en curso). Medido en este PC: ~95 MB de RAM, arranque del servidor < 0,5 s, interfaz lista < 0,7 s.

## Tecnología
| Pieza | Elección | Motivo |
|---|---|---|
| Lenguaje | TypeScript ejecutado de forma nativa por Node 24 | Sin paso de compilación ni `tsx`; `tsc --noEmit` solo comprueba tipos |
| Servidor | Fastify 5 | Rápido, validación y pruebas sin abrir puertos (`inject`) |
| Base de datos | `node:sqlite` (SQLite 3.53) | Incluido en Node: sin dependencias nativas. WAL, FTS5, JSON, tablas STRICT |
| Validación | Zod 4 | Entradas de la API y ajustes |
| Interfaz | React 19 + Vite 8 | Compilada a `dist/web`; servida por el mismo servidor (un solo origen) |
| Pruebas | `node:test` | Incluido en Node |
| Pruebas de interfaz | Edge instalado + protocolo CDP (`tests/e2e/cdp.ts`) | Sin Playwright ni descarga de navegadores |

Regla de TypeScript: solo sintaxis "borrable" (`erasableSyntaxOnly`): sin `enum`, `namespace` ni propiedades en parámetros de constructores. Las importaciones llevan la extensión `.ts`.

## Base de datos
- Archivo por entorno: `data/<entorno>/spooky.db`. Las pruebas usan bases temporales en `tmp/tests/`.
- **Migraciones** en `app/core/db/migrations.ts`. Nunca se edita una ya aplicada (un checksum lo detecta): se añade otra nueva. Cada migración se aplica en una transacción y, si la base ya tenía datos, se crea antes una copia automática.
- Se crea vacía (§57): solo estructura. Los ajustes tienen su valor por defecto en el código y la tabla solo guarda cambios del usuario.
- `audit_log` es de solo inserción, garantizado por triggers en la propia base.

## Cola de tareas (§25)
Estados: `pending → running → succeeded | failed | cancelled | needs_review`.
- Idempotencia por `idempotency_key` única.
- Arrendamiento con caducidad: si el proceso muere, la tarea se recupera al arrancar.
- `resume_policy = 'verify'` para tareas con efectos externos (mensajes, cotizaciones…): tras una interrupción no se repiten solas, pasan a `needs_review`.
- Reintentos con espera exponencial (5 s … 15 min), puntos de control y cancelación cooperativa.
- La parada de emergencia bloquea nuevas entregas.

## Arranque (`app/server/start.ts`)
Instancia única → base y migraciones → recuperación de tareas → servidor en 127.0.0.1 → archivo `data/<entorno>/server.json` (pid, puerto, token), que se borra al cerrar.

## Comunicación comercial (Fase 11, `app/business/comms.ts`)
- Tabla `crm_messages` (migración 9): recibidos, borradores, enviados y descartados por oportunidad, con canal, autor (cliente, usuario, IA), notas extraídas y escalado. Ajuste `commercial.policy` (null = sin configurar).
- `canContact` concentra los bloqueos (política, consentimiento, baja, rechazo, límite semanal, horario). `draftWithAi` usa el `AgentRunner` recibido por `AppDeps.agentRunner` (en pruebas, solo simulado), registra la ejecución en `agent_runs` y respeta presupuesto y parada de emergencia.
- API: `/api/commercial/policy` (GET, PUT), `/api/commercial/purge`, `/api/opportunities/:id/messages`, `…/messages/inbound`, `…/messages/draft`, `…/messages/ai-draft`, `…/can-contact`, `/api/messages/:id` (PATCH, DELETE), `/api/messages/:id/sent`.

## Reuniones y documentos (Fase 12)
- `app/core/docs`: `zip.ts` (ZIP propio), `docx.ts`, `pptx.ts` (OOXML mínimo y editable), `edge.ts` (PDF con `--print-to-pdf` y capturas con `--screenshot`, solo URL locales).
- `app/business/meetings.ts`: tabla `meetings` (migración 10) con preparación JSON de la IA (`prepareWithAi`), paquete de archivos (`buildPackage`) en `<demo>/reuniones/…` y ensayo (`rehearse`). API: `/api/meetings*`, `/api/inbox`.

## Finanzas (Fase 13, `app/business/finances.ts`)
- Tablas `fin_entries` (ingreso/gasto, pendiente/pagado con fecha obligatoria si está pagado, vínculos a negocio, proyecto y oportunidad) y `fin_recurring` (mensual/anual con día original). `financeSummary` materializa recurrentes vencidos y agrega por moneda.
- API: `/api/finances/summary|entries|recurring|export`, `/api/quotes/:id/receivable`. Inicio muestra vencidos (`finance_overdue`).

## Autonomía nocturna (Fase 14, `app/workspace/autonomy.ts`)
- Tablas `night_jobs` y `night_runs` (migración 12). `autonomyTick` (cada minuto en `start.ts`, solo con trabajador de IA) publica el objetivo en el chat del proyecto mediante `postUserMessage`; el `ReplyWorker` hace el resto con la supervisión del proyecto. `nightReport` alimenta Inicio (`night_report`) y Agentes IA. API: `/api/autonomy*`.
