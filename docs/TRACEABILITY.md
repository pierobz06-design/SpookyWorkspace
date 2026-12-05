| 59 | Instalación y facilidad de uso | 2, 16 | Parcial | Acceso directo (Escritorio + menú Inicio) sin terminal ni VS Code; cierre desde la interfaz o por inactividad; README de uso diario | Lanzador ejecutado de verdad: arranque en frío 1,9 s, segunda apertura sin duplicar servidor | PWA y actualización asistida pendientes || 58 | Pruebas obligatorias | 1+ | Parcial | Unitarias, integración, E2E/UI con Edge real, contraste | 60 unitarias/integración + 12 E2E | Rendimiento, failover y VS Code en fases siguientes || 57 | BD y datos iniciales limpios | 1+ | Parcial | BD nace vacía; ajustes por defecto en código; BD de pruebas separada; producción verificada vacía tras primer arranque | database, api, e2e | Verificar en cada migración nueva || 56 | Documentación de desarrollo | 0+ | Parcial | AGENTS/CLAUDE/GEMINI, README, ARCHITECTURE, DESIGN_SYSTEM, SECURITY, COST_CONTROL, HANDOFF, PROGRESS, DECISIONS | — | || 55 | Conflictos agentes/usuario | 3, 5 | Parcial | Git local + remoto en GitHub; commits específicos con correo privado de GitHub | — | || 53 | Seguridad del sistema | 1+ | Parcial | Loopback, token, cookie, anti-rebinding, CSP sin inline, guardián de rutas, carpetas autorizadas, auditoría inmutable, parada de emergencia, estáticos confinados | pathGuard, server, api, e2e | Límites en docs/SECURITY.md (ACL de data/, TOCTOU, token en línea de comandos de Edge) || 30 | Pantalla de inicio | 2 | Hecho | Requiere tu atención / Trabajo en curso / Resultados recientes desde la cola real; acciones reales (revisar, detener, reanudar) | api, e2e | Se enriquecerá con reuniones, clientes y propuestas (F9–12) || 29 | Navegación principal | 2 | Hecho | 10 entradas, menú plegable recordado, búsqueda global (Ctrl+K), notificaciones reales; pendientes identificados con su fase | e2e | Ocultar pendientes en versión final (F16) || 28 | Fluidez y rendimiento | 2+ | Parcial | Carga bajo demanda, sondeo solo con ventana visible, navegación sin recarga, cierre por inactividad | e2e: interfaz < 2 s (medido ~0,6 s); servidor ~95 MB | Virtualización y streaming cuando haya listas/chat (F3–4) || 27 | Temas | 2 | Hecho | Claro, oscuro, mixto, sistema (por defecto, sigue a Windows en vivo); persistencia servidor + localStorage; tokens documentados | e2e (4 temas, recarga, cambio de SO), designTokens (contraste WCAG) | || 26 | Diseño visual | 2 | Hecho | Fiel a la referencia: menú compacto, barra superior, listas con separadores, puntos de estado; sin degradados ni botones falsos; ventana nativa (Edge --app) | e2e + capturas revisadas | |# Trazabilidad de requisitos (§63)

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
| 8 | Diagnóstico Claude/Codex/Gemini | 0 | Hecho | DIAGNOSTICO §5 | auth status de cada CLI | agy sin sesión; política Gemini sin confirmar |
| 9 | Arquitectura general | 0–1 | Parcial | Monolito modular: app/core + app/server (docs/ARCHITECTURE.md) | config, server | Workspace y Business en fases posteriores |
| 10 | Orquestador independiente | 5 | Pendiente | — | — | |
| 11 | Coordinación entre las 3 IA | 5 | Pendiente | — | — | |
| 12 | Reemplazo dinámico y continuidad | 5 | Parcial | HANDOFF.md manual | — | Automático en F5 |
| 13 | Adaptación a ChatGPT Free | 5 | Pendiente | — | — | Codex disponible en Free (doc. oficial) |
| 14 | Modelos gratuitos/locales | 5 | Pendiente | — | — | Modelos locales desaconsejados por RAM |
| 15 | Paridad con herramientas originales | 4, 8 | Pendiente | — | — | |
| 16 | Modalidades directo/colaborativo/económico | 4–5 | Pendiente | — | — | |
| 17 | Pruebas comparativas | 8 | Pendiente | — | — | |
| 18 | Optimización de tokens | 6 | Parcial | Docs compactas, HANDOFF como entrada única, lectura por secciones | — | |
| 19 | Inteligencia de repositorios | 6 | Pendiente | — | — | |
| 20 | Memoria compartida | 7 | Pendiente | — | — | |
| 21 | Autoaprendizaje | 7 | Pendiente | — | — | |
| 22 | Habilidades e instintos | 7 | Pendiente | — | — | |
| 23 | Autooptimización | 7, 14 | Pendiente | — | — | |
| 24 | Evaluación objetiva de agentes | 7–8 | Pendiente | — | — | |
| 25 | Persistencia y recuperación | 1, 5 | Parcial | Cola persistente: idempotencia, leases, checkpoints, recuperación, needs_review; instancia única; copias/restauración | taskQueue, backup, server | Integración con agentes en F4–5 |
| 26 | Diseño visual | 2 | Parcial | Referencia analizada (DIAGNOSTICO §2) | — | |
| 27 | Temas | 2 | Pendiente | — | — | |
| 28 | Fluidez y rendimiento | 2+ | Pendiente | — | — | |
| 29 | Navegación principal | 2 | Pendiente | — | — | |
| 30 | Pantalla de inicio | 2 | Pendiente | — | — | |
| 31 | Módulo de proyectos | 3 | Pendiente | — | — | |
| 32 | Carpetas reales | 3 | Pendiente | — | — | C:\SpookyProjects propuesta |
| 33 | Integración VS Code | 3 | Parcial | `code` 1.149 verificado | `code --version` | |
| 34 | Sincronización de cambios | 3, 6 | Pendiente | — | — | |
| 35 | Chat de proyectos | 3–4 | Pendiente | — | — | |
| 36 | Modalidades de supervisión | 3–5 | Pendiente | — | — | |
| 37 | Proyectos académicos | 3–8 | Pendiente | — | — | |
| 38 | Archivos, terminal y vista previa | 3 | Pendiente | — | — | |
| 39 | Investigación de negocios | 9–10 | Pendiente | — | — | |
| 40 | Múltiples negocios | 9 | Pendiente | — | — | |
| 41 | Agencia digital | 10 | Pendiente | — | — | |
| 42 | Prospección de empresas | 10 | Pendiente | — | — | |
| 43 | CRM propio | 9 | Pendiente | — | — | |
| 44 | Agente comercial | 11 | Pendiente | — | — | |
| 45 | Cumplimiento y privacidad | 11 | Pendiente | — | — | Verificar Ley 29733 y reglamento vigentes |
| 46 | Fábrica de proyectos | 10 | Pendiente | — | — | |
| 47 | Precios y rentabilidad | 10, 13 | Pendiente | — | — | |
| 48 | Reuniones y presentaciones | 12 | Pendiente | — | — | |
| 49 | Finanzas | 13 | Pendiente | — | — | |
| 50 | Autonomía nocturna | 14 | Pendiente | — | — | |
| 51 | PC apagada | 15 | Pendiente | — | — | Requiere infraestructura remota |
| 52 | Control de costos | 1, 5 | Parcial | Gasto 0; docs/COST_CONTROL.md | — | Presupuestos bloqueantes en F4–5 |
| 53 | Seguridad del sistema | 1+ | Parcial | Loopback, token, cookie, anti-rebinding, CSP, guardián de rutas, carpetas autorizadas, auditoría inmutable, parada de emergencia | pathGuard, server, database | Límites en docs/SECURITY.md (ACL de data/, TOCTOU) |
| 54 | Seguridad de dependencias | 1+ | Parcial | .npmrc sin scripts + versiones exactas; licencias revisadas; npm audit 0 | — | Revisión en cada nueva dependencia |
| 55 | Conflictos agentes/usuario | 3, 5 | Parcial | Repositorio Git local creado; .gitignore de datos y secretos | — | Commits en espera de user.email válido |
| 56 | Documentación de desarrollo | 0+ | Parcial | AGENTS/CLAUDE/GEMINI, README, ARCHITECTURE, SECURITY, COST_CONTROL, HANDOFF, PROGRESS, DECISIONS | — | DESIGN_SYSTEM en F2 |
| 57 | BD y datos iniciales limpios | 1+ | Parcial | BD nace vacía; ajustes por defecto en código; BD de pruebas separada | database ("completamente vacía") | Verificar en cada migración nueva |
| 58 | Pruebas obligatorias | 1+ | Parcial | node:test: unitarias + integración + arranque real | 48/48 OK | UI/E2E desde F2 |
| 59 | Instalación y facilidad de uso | 2, 16 | Pendiente | — | — | Edge modo app + acceso directo |
| 60 | Orden de desarrollo | Todas | En curso | PROGRESS.md | — | |
| 61 | Criterios finales | 16 | Pendiente | — | — | |
| 62 | Flujo esperado | 8 | Pendiente | — | — | No crear como ejemplo |
| 63 | Conservación de requisitos | 0+ | Hecho | Documento intacto + esta tabla | — | |
| 64 | Instrucción inicial | 0 | Hecho | Esta fase | — | |
