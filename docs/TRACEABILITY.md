# Trazabilidad de requisitos (§63)

Una fila por sección del documento maestro. Estados: Pendiente · En curso · Parcial · Hecho · Bloqueado.
"Hecho" exige prueba real (columna Pruebas). Actualizar solo la fila afectada.

| § | Requisito | Fase | Estado | Implementación | Pruebas | Limitaciones / notas |
|---|---|---|---|---|---|---|
| 1 | Rol y misión | Todas | En curso | — | — | |
| 2 | Entorno del usuario | 0 | Hecho | DIAGNOSTICO §3–4 | Comandos de diagnóstico | |
| 3 | Carpeta y protección de archivos | 0–1 | Hecho | Originales intactos; app/ data/ tests/ tmp/ backups/ docs/ separados | Pruebas en tmp/tests aisladas | |
| 4 | Forma de trabajo por fases | Todas | En curso | AGENTS.md | — | |
| 5 | Principios | Todas | En curso | — | — | |
| 6 | Referencias tecnológicas | 0 | Parcial | Solo conceptuales, nada instalado | — | Estudio detallado al implementar cada concepto |
| 7 | Conceptos a aprovechar | 5–7 | Pendiente | — | — | |
| 8 | Diagnóstico Claude/Codex/Gemini | 0, 4 | Hecho | Detección dinámica de binarios, versión, sesión y cuota sin consumir tokens; política de los tres proveedores revisada (D-027) | agents.test + pruebas reales | |
| 9 | Arquitectura general | 0–1 | Parcial | Monolito modular: app/core + app/server (docs/ARCHITECTURE.md) | config, server | Workspace y Business en fases posteriores |
| 10 | Orquestador independiente | 4–5 | Hecho | Adaptadores intercambiables, cola persistente con aplazamiento, prioridad por antigüedad, reintentos limitados, cancelación, disyuntor, presupuestos y elección determinista | agents.test (20 casos de orquestación) | Dependencias entre tareas: cuando haya flujos de varios pasos (F10, F14) |
| 11 | Coordinación entre las 3 IA | 5 | Hecho | Elección por tipo de tarea, relevo y revisión independiente por otra IA (verificado con Codex → Claude) | agents.test, e2e, prueba real | |
| 12 | Reemplazo dinámico y continuidad | 5 | Hecho | Clasificación de fallos, pausa hasta la renovación de cuota, relevo con aviso de continuidad, sesiones por IA, máximo 2 relevos | agents.test, e2e, prueba real | |
| 13 | Adaptación a ChatGPT Free | 5 | Parcial | Codex funciona con cualquier plan de ChatGPT; si falla por cuota o sesión, relevo automático; desactivar o reactivar desde Agentes IA | agents.test | Probar realmente con plan Free cuando cambie |
| 14 | Modelos gratuitos/locales | 5 | Pendiente | — | — | Modelos locales desaconsejados por RAM |
| 15 | Paridad funcional | 4, 8 | Parcial | Se usan los CLI oficiales con sus herramientas nativas (leer, editar, Codex con sandbox) | Pruebas reales | Comparación medida en F8 |
| 16 | Modalidades directo/colaborativo/económico | 4–5 | Hecho | Directo (manual o Auto), colaborativo (revisión independiente) y económico por proyecto | agents.test, e2e | |
| 17 | Pruebas comparativas | 8 | Parcial | Claude y Codex: directo frente a SpookyWorkspace en la misma tarea (menos tokens y tiempo con calidad equivalente) | docs/fase-8/VALIDACION.md | Una muestra por IA; Gemini pendiente; ampliar cuando haya más uso real |
| 18 | Optimización de tokens | 6 | Parcial | Sesiones retomadas sin reenviar historial; mapa compacto del proyecto solo al iniciar; historial recortado; búsqueda local sin IA; modo económico | agents.test, repoIndex.test | Resúmenes incrementales de conversaciones largas (F7) |
| 19 | Inteligencia de repositorios | 6 | Hecho | Árbol, lenguajes, símbolos (funciones, clases, tipos, rutas), importaciones y dependencias externas; índice incremental consultable sin IA; exclusiones de dependencias, compilados, binarios en la búsqueda, secretos y enlaces | repoIndex.test (6), e2e | Extracción por expresiones regulares, no AST |
| 20 | Memoria compartida | 7 | Hecho | Global y por proyecto; tipos preferencia, técnica, proyecto, negocio y habilidad; origen, fecha, confianza, evidencia, vigencia, versión y último uso; editar, exportar y eliminar; sin secretos; aislamiento por proyecto | memory.test (7), e2e | |
| 21 | Autoaprendizaje | 7 | Parcial | Las IA proponen recuerdos ([[RECUERDO]]); estados observación, hipótesis, propuesta, validado, obsoleto y rechazado; aviso de contradicciones al validar; valoraciones del usuario | memory.test | Aprender de resultados comerciales cuando existan (F9+) |
| 22 | Habilidades e instintos | 7 | Parcial | Habilidades con objetivo, activación, procedimiento, restricciones, evidencia y versión; solo se activan con evidencia; se aplican por palabras clave | memory.test | Propuesta automática de habilidades a partir de éxitos repetidos |
| 23 | Autooptimización | 7, 14 | Pendiente | — | — | |
| 24 | Evaluación objetiva de agentes | 7–8 | Parcial | Respuestas, correctas, con error, con cambios, mediana de duración y valoraciones útiles o no útiles por IA, con la muestra visible | memory.test | Comparación controlada en F8 |
| 25 | Persistencia y recuperación | 1, 5 | Parcial | Cola persistente: idempotencia, leases, checkpoints, recuperación, needs_review; instancia única; copias/restauración | taskQueue, backup, server | Integración con agentes en F4–5 |
| 26 | Diseño visual | 2–3 | Hecho | Estructura de la referencia con estética macOS (D-020); sin degradados, brillos ni botones falsos; ventana nativa | e2e + capturas revisadas | |
| 27 | Temas | 2 | Hecho | Claro, oscuro, mixto, sistema (por defecto, sigue a Windows en vivo); persistencia servidor + localStorage; tokens documentados | e2e (4 temas, recarga, cambio de SO), designTokens (contraste WCAG) | |
| 28 | Fluidez y rendimiento | 2+ | Hecho | Carga bajo demanda, sondeo solo con la ventana visible, indexación por tandas, cierre por inactividad; medido en el PC del usuario (API 2–7 ms, ~95 MB en reposo) | tools/bench.ts, repoIndex.test | Virtualización de listas si una conversación supera miles de mensajes |
| 29 | Navegación principal | 2 | Hecho | 10 entradas, menú plegable recordado, búsqueda global (Ctrl+K), notificaciones reales; pendientes identificados con su fase | e2e | Ocultar pendientes en versión final (F16) |
| 30 | Pantalla de inicio | 2 | Hecho | Requiere tu atención / Trabajo en curso / Resultados recientes desde la cola real; acciones reales (revisar, detener, reanudar) | api, e2e | Se enriquecerá con reuniones, clientes y propuestas (F9–12) |
| 31 | Módulo de proyectos | 3 | Parcial | Crear, importar, buscar, renombrar, archivar, abrir, exportar y quitar con confirmación; chat, archivos, instrucciones, historial, ajustes, supervisión, ejecución, ruta real | workspace, api, e2e | Recuperar versiones (Git) y memoria y tareas por proyecto en F6–7 |
| 32 | Carpetas reales | 3 | Hecho | C:SpookyProjects creada y autorizada solo al crear el primer proyecto; ubicación cambiable y validada; importación de carpetas; sin estructura ni framework previos | workspace, e2e | |
| 33 | Integración VS Code | 3 | Parcial | Abrir carpeta o archivo (Code.exe + cli.js del code.cmd oficial), apertura automática configurable, Explorador; reutiliza la ventana de VS Code | Detección e invocación verificadas (CLI --version) | Falta abrir una ventana real de VS Code desde la app en una sesión con el usuario |
| 34 | Sincronización de cambios | 3, 6 | Hecho | El vigilante registra los cambios guardados y actualiza el índice solo de esos archivos (invalidación de contexto) | workspace, repoIndex, e2e | Los cambios sin guardar en el editor no son detectables desde el disco |
| 35 | Chat de proyectos | 3–4 | Parcial | Conversaciones, prompts largos, adjuntos para las IA (Codex recibe imágenes), selección de IA, respuesta en vivo, detener, cancelar | workspace, agents, e2e, pruebas reales | Selección automática en F5; extracción de texto de PDF/Word según cada IA |
| 36 | Modalidades de supervisión | 3–5 | Hecho | Conversación/Auditoría: lectura; Supervisado/Aprendizaje: propuesta + aprobación; Autónomo: escritura en la carpeta; sin carpeta: lectura | agents.test, e2e, prueba real con Claude | Presupuesto por objetivo en el modo autónomo (F5/F14) |
| 37 | Proyectos académicos | 3–8 | Pendiente | — | — | |
| 38 | Archivos, terminal y vista previa | 3 | Parcial | Árbol, visor de texto e imágenes, diferencias de Git, ejecución no bloqueante con salida, errores, detención y vista previa localhost | workspace, e2e | Descarga y exportación de documentos en F12 |
| 39 | Investigación de negocios | 9–10 | Pendiente | — | — | |
| 40 | Gestión de múltiples negocios | 9 | Parcial | Negocios con nombre, descripción, objetivos, estrategia, presupuesto y estado; empresas, oportunidades y proyectos asociados; sin negocios de ejemplo | crm.test, e2e | Finanzas y permisos por negocio en F13 |
| 41 | Agencia digital | 10 | Parcial | Flujo empresa → oportunidad → demo privada → cotización → propuesta descargable | quotes.test (6), e2e | Envío al cliente por canales del usuario (F11) |
| 42 | Prospección de empresas | 9–10 | Parcial | Registro de empresas con fuente; investigación con IA en proyectos de investigación; sin raspado ni bases compradas | crm.test | Búsqueda asistida de empresas pendiente |
| 43 | CRM propio | 9 | Hecho | Empresas, contactos, consentimientos y bajas, oportunidades con 12 estados, actividades, seguimientos, historial, búsqueda, filtros y CSV; listas compactas sin embudos; base vacía | crm.test (7), e2e | Contratos y conversaciones en F11–13 |
| 44 | Agente comercial conversacional | 11 | Parcial | Conversación por oportunidad; borradores de IA con límites de la cotización, extracción de necesidades, objeciones, acuerdos y siguiente paso; controles deterministas y escalado | comms.test (8), e2e, prueba real con Gemini | Sin envío automático: APIs oficiales solo con autorización |
| 45 | Cumplimiento comercial y privacidad | 9–11 | Parcial | Verificación con fuentes oficiales (Ley 29733, D. S. 016-2024-JUS, Ley 29571 art. 58 modificada por la Ley 32323); política comercial obligatoria; bloqueo sin consentimiento, con baja, tras rechazo, por frecuencia y horario; detección de bajas; retención y borrado | crm.test, comms.test, e2e | No se declara cumplimiento legal; revisión con abogado recomendada (docs/fase-11/PLAN.md) |
| 46 | Fábrica de proyectos | 10 | Parcial | Demo privada como proyecto con carpeta vinculado a la oportunidad y al negocio, con instrucciones de no publicar | quotes.test, e2e | Plantillas de soluciones pendientes |
| 47 | Precios y rentabilidad | 10, 13 | Parcial | Motor determinista en céntimos (costo, contingencia, margen, mínimo, IGV); aprobación bajo el mínimo; rentabilidad real por proyecto en Finanzas | quotes.test, finances.test, e2e | Comparar costo estimado frente a real por proyecto: pendiente |
| 48 | Reuniones y presentaciones | 12 | Parcial | PPTX editable, guion DOCX por diapositiva, cotización PDF, preguntas y respuestas, explicación técnica, resumen del cliente, estrategia privada, capturas reales de la demo, propuestas futuras marcadas, ensayo con IA como cliente | meetings.test (7), e2e, Office real, prueba real con Gemini | Sin notas del orador dentro del PPTX; la IA se basa en el README de la demo |
| 49 | Finanzas empresariales | 13 | Parcial | Ingresos y gastos reales, por cobrar/pagar, recurrentes, rentabilidad por proyecto, presupuesto por negocio, cotizaciones aceptadas como cobro pendiente, uso de IA, obligaciones próximas y vencidas, CSV; PEN por defecto y otras monedas separadas | finances.test (6), e2e | Sin comprobantes SUNAT ni impuestos; sin conexión bancaria (por diseño) |
| 50 | Funcionamiento autónomo nocturno | 14 | Parcial | Objetivos por proyecto con horario, prioridad y máximo por noche; paradas por presupuesto, cuota, horario, emergencia y errores repetidos; decisiones humanas vía modo Supervisado; informe en Inicio | autonomy.test (4), e2e | Requiere la PC encendida; consolidación de memoria y evaluación nocturnas aún no automatizadas |
| 51 | PC apagada | 15 | Pendiente | — | — | Requiere infraestructura remota |
| 52 | Control de costos | 1, 5 | Parcial | Gasto 0; presupuesto preventivo diario (total y por proyecto) que retiene tareas; ampliación explícita del usuario; consumo registrado | agents.test, e2e | Presupuestos en dinero si algún día se activan APIs de pago |
| 53 | Seguridad del sistema | 1+ | Parcial | Loopback, token, cookie, anti-rebinding, CSP sin inline, guardián de rutas, carpetas autorizadas, auditoría inmutable, parada de emergencia, estáticos confinados | pathGuard, server, api, e2e | Límites en docs/SECURITY.md (ACL de data/, TOCTOU, token en línea de comandos de Edge) |
| 54 | Seguridad de dependencias | 1+ | Parcial | .npmrc sin scripts + versiones exactas; licencias revisadas; npm audit 0 | — | Revisión en cada nueva dependencia |
| 55 | Conflictos agentes/usuario | 3, 5 | Parcial | Git local + remoto en GitHub; commits específicos con correo privado de GitHub | — | |
| 56 | Documentación de desarrollo | 0+ | Parcial | AGENTS/CLAUDE/GEMINI, README, ARCHITECTURE, DESIGN_SYSTEM, SECURITY, COST_CONTROL, HANDOFF, PROGRESS, DECISIONS | — | |
| 57 | BD y datos iniciales limpios | 1+ | Parcial | BD nace vacía; ajustes por defecto en código; BD de pruebas separada; producción verificada vacía tras primer arranque | database, api, e2e | Verificar en cada migración nueva |
| 58 | Pruebas obligatorias | 1+ | Parcial | Unitarias, integración, E2E con Edge real, seguridad transversal de rutas, inyección, recuperación tras corte, rendimiento, contraste | 113 + 21 E2E + banco | Pruebas de negocios y comunicación en F9+ |
| 59 | Instalación y facilidad de uso | 2, 16 | Parcial | Acceso directo sin terminal; reutiliza la ventana abierta; cierre desde la interfaz o por inactividad | Lanzador probado en real (cierra ventanas caducadas y enfoca la existente) | PWA y actualización asistida pendientes |
| 60 | Orden de desarrollo | Todas | En curso | PROGRESS.md | — | |
| 61 | Criterios finales | 16 | Pendiente | — | — | |
| 62 | Flujo esperado | 8 | Pendiente | — | — | No crear como ejemplo |
| 63 | Conservación de requisitos | 0+ | Hecho | Documento intacto + esta tabla | — | |
| 64 | Instrucción inicial | 0 | Hecho | Esta fase | — | |
