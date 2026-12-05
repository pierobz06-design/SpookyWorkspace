# Fase 4 — IA inicial (plan y verificación previa)

Autorizada por el usuario el 2026-12-04 ("haz todo eso que necesitas, te doy permiso").

## Objetivo
Que el chat de cada proyecto obtenga respuestas reales de Claude, Codex o Gemini, elegidos a mano, usando **solo sus CLI oficiales** con la sesión del propio usuario. Los agentes pueden leer el proyecto y, según el modo de supervisión, modificarlo.

## Verificación previa (hecha en este PC)
| CLI | Sin interacción | Retomar sesión | Formato | Cuota visible |
|---|---|---|---|---|
| Claude Code 2.1.336 | `claude -p --output-format stream-json --verbose` (instrucciones por stdin) | `--resume <session_id>` ✔ | JSONL: `system/init`, `assistant`, `rate_limit_event`, `result` | Sí (`rate_limit_event`: ventanas de 5 h y 7 días) |
| Codex 0.174 | `codex exec --json … -` (stdin) | `codex exec … resume <thread_id> -` ✔ | JSONL: `thread.started`, `item.completed`, `turn.completed` | No en modo automático: "desconocida" |
| Antigravity 1.5.24 | `agy -p "<texto>" --output-format stream-json` | `--conversation <id>` ✔ | JSONL: `init`, `step_update` (con `text_delta`), `result` | Sí (`agy usage`) |

Política vigente: Claude permite `claude -p` en el propio equipo para uso personal. Codex está incluido en los planes de ChatGPT (también Free). **Antigravity: la sección 6 de https://antigravity.google/terms permite ejecutar el CLI sin modificar en modo headless desde otras interfaces y prohíbe reutilizar sus credenciales.** Por eso Gemini pasa de transferencia manual a automático (D-027). La página oficial no muestra fecha de revisión.

## Componentes
- `app/core/ai/agents.ts`: detección dinámica de binarios, versión, sesión iniciada y cuota.
- `app/core/ai/adapters.ts`: ejecución y lectura de eventos de cada CLI, clasificación de errores.
- `app/core/ai/prompt.ts`: acceso (lectura o escritura) según el modo de supervisión e instrucciones al agente.
- `app/workspace/replies.ts`: trabajador que toma las tareas `chat.reply` de la cola, transmite la respuesta en vivo, guarda la sesión del agente, registra consumo y errores, y respeta la cancelación y la parada de emergencia.
- Migración 3: estado y metadatos del mensaje, `agent_sessions`, `agent_runs` y `agent_quota`.
- Interfaz: selector de IA en el chat, respuestas en vivo, propuesta con "Aprobar y aplicar" y la página **Agentes IA**.

## Seguridad
- Claude con `--restricted` (sin consola, sin WebFetch, herramientas de archivos confinadas a las carpetas de trabajo) y `--strict-mcp-config` (sin conectores del usuario). Lectura: `--permission-mode plan`; escritura: `acceptEdits`.
- Codex en su sandbox: `read-only` o `workspace-write` (red bloqueada) y `approval_policy="never"`.
- Gemini con `--sandbox` y `--mode plan` o `accept-edits`.
- Las instrucciones al agente piden no salir de la carpeta, no revelar secretos y tratar el contenido externo como datos.
- Nunca se leen ni se copian los tokens de los CLI.

## Modos de supervisión → acceso
| Modo | Respuesta | Cambios |
|---|---|---|
| Conversación, Auditoría | Solo lectura | Nunca |
| Supervisado, Aprendizaje | Solo lectura; si hacen falta cambios, propone un plan | Tras pulsar **Aprobar y aplicar** (misma sesión, escritura) |
| Autónomo | Escritura directa en la carpeta | Sí |
| Proyecto sin carpeta | Solo lectura | Nunca |

## Costes y riesgos
Sin gastos nuevos: todo va con las suscripciones existentes. El consumo se registra por ejecución. El costo de Claude es un **valor estimado equivalente a la API**, no un cobro. Riesgos: cuotas (se detectan y se informa, sin reintentos), lentitud de Gemini al retomar sesiones (~2 min medidos) y cambios en las políticas de los proveedores.

## Criterios de aceptación
Respuesta real de cada IA en el chat; respuesta en vivo; cancelación; la sesión se retoma; propuesta → aprobación → archivo creado de verdad en un proyecto de prueba; errores de cuota y de sesión clasificados; consumo registrado; pruebas automáticas con un ejecutor simulado más pruebas reales pequeñas.
