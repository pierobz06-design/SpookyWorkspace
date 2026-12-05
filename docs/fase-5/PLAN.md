# Fase 5 — Orquestación (plan; implementación a partir de 2026-12-05 01:00)

Autorizada por el usuario ("continúa"). Se retoma cuando se renueve el límite de uso de Claude.

## Objetivo
Que SpookyWorkspace elija la IA adecuada, continúe con otra cuando una falle o agote su cuota, permita una revisión independiente de los cambios críticos y controle el gasto antes de que ocurra (§10–13, §16, §52).

## Subetapas (en orden; cada una con pruebas y commit propio)
1. **Selección automática** (`app/core/ai/router.ts`): opción "Automática" en el selector del chat. Reglas deterministas, sin llamar a ninguna IA para decidir (§10): descartar las IA no disponibles o desactivadas, o con cuota conocida por debajo del 10 %; preferencia por tipo de tarea (escritura de código → Codex o Claude; investigación y documentos → Gemini o Claude; preguntas cortas → la más rápida según `agent_runs`); desempate por menor uso reciente. La decisión y su motivo se guardan en `messages.meta.route`.
2. **Relevo automático (failover)**: en `ReplyWorker`, ante `quota`, `auth`, `not_installed` o `network` repetido, se reencola la misma tarea con otra IA (`payload.agent`, `payload.failoverFrom[]`, máximo 2 relevos). La nueva IA recibe el historial compacto, porque las sesiones son por IA. Mensaje visible: "Claude agotó su cuota; continúa Codex". Disyuntor por IA: tras 3 fallos de cuota o sesión en 10 min, la IA queda en pausa hasta su `resetsAt` o 30 min (estado en `agent_quota`). Nunca se repite una etapa de escritura ya aplicada (`resume_policy: verify`).
3. **Modo colaborativo (revisión independiente)**: ajuste por proyecto "Revisión independiente de cambios". Tras "Aprobar y aplicar", otra IA revisa en solo lectura el diff (`git diff` o la lista de archivos tocados) y publica su revisión en el chat. Una IA nunca aprueba sus propios cambios (§11).
4. **Modo económico**: ajuste por proyecto. Preguntas sin carpeta o cortas → modelo más ligero cuando el CLI lo permita (`--model` / `-m`); historial más corto; reutilizar siempre la sesión.
5. **Presupuestos bloqueantes** (§52): límites por día y por proyecto en número de ejecuciones y en tokens informados (configurables; 0 = sin límite). Antes de tomar una tarea, si se supera el límite, la tarea espera (no falla) y aparece en "Requiere tu atención" con botón para ampliar el límite hoy.
6. **Inicio y Agentes IA**: mostrar relevos, pausas del disyuntor y uso del día frente al presupuesto.

## Riesgos
- Dar a otra IA un contexto incompleto → historial compacto con instrucciones e indicación explícita del relevo.
- Bucles de relevo → máximo 2 por tarea y disyuntor por IA.
- Gasto de cuota en las pruebas → IA simulada en todas las pruebas automáticas; pruebas reales mínimas.

## Criterios de aceptación
Pruebas con IA simulada para: elección automática; relevo por cuota con mensaje visible y sin duplicar escrituras; disyuntor; revisión independiente hecha por una IA distinta; presupuesto que deja la tarea en espera y la libera al ampliarlo. Además, una prueba real pequeña de relevo (forzando el no disponible) y otra de revisión.
