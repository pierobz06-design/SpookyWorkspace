# HANDOFF — estado actual

**Actualizado:** 2026-12-06 · **Agente:** Codex

**Fase actual:** 17 — Expansión. Tandas 1–3 revisadas. Cierre pendiente de aprobación explícita del usuario. Fases 5–16 aprobadas.

## Trabajo de esta sesión

- La revisión de §61 se guardó en el commit `9a91f2e`, subido a `origin/main`. Resultado de la revisión: 24 de 27 criterios cumplen, 5 con límites. Los 3 parciales son la adaptación a Free, la comparación con Gemini y el aprendizaje con uso real. El relevo anterior completo se conserva en ese commit.
- El entorno privado `SpookyWorkspace` está publicado. Probé el CLI oficial de la extensión de VS Code (`0.174.0-alpha.17`) con `cloud list --env SpookyWorkspace` y con un objetivo de solo lectura en `cloud exec --env SpookyWorkspace --branch main`. Ambos devolvieron `no cloud environments are available for this workspace`. La lista de tareas sin filtro quedó vacía. El CLI compara el nombre o identificador después de cargar el catálogo, por lo que cambiar el identificador no resuelve este error. No se creó una tarea.
- La versión estable publicada era `0.174.0`. Sus notas anuncian `codex --cloud` interactivo y no documentan una corrección para el flujo de `codex cloud exec`. No se instaló una versión adicional. El diagnóstico y la alternativa manual están en `docs/fase-15/PLAN.md`.
- `app/workspace/cloud.ts` muestra un aviso específico con la alternativa de iniciar la tarea desde la app o la web de Codex. `tests/cloud.test.ts` cubre la respuesta de catálogo vacío. `docs/TRACEABILITY.md` (§51) y `docs/fase-17/CRITERIOS-61.md` reflejan el límite. La prueba real de punta a punta desde SpookyWorkspace sigue pendiente.

## Pruebas

- `npm run check`: tipos correctos y 191/191 fuera del sandbox. En el sandbox fallaron las pruebas que necesitan Edge para generar archivos y la ejecución de comandos en proyectos.
- `npm run test:e2e`: 30/30 con Edge fuera del sandbox. Detuve el primer intento tras el bloqueo con permisos restringidos.

## Siguiente paso exacto

1. Si el usuario aprueba el cierre de la Fase 17 con el límite de Codex Cloud documentado, registrar el cierre en `docs/PROGRESS.md`, `docs/TRACEABILITY.md` y este relevo.
2. Cuando haya una versión que anuncie que `codex cloud exec` reconoce los entornos publicados, pedir permiso antes de instalar o actualizar. Verificar primero el catálogo con el CLI oficial. Si aparece `SpookyWorkspace`, ejecutar «Enviar a la nube» con un objetivo de solo lectura, comprobar su estado con `codex cloud list --json` y actualizar el plan de la Fase 15, §51 y «Integraciones comprobadas» en §61. El entorno usa Linux, donde las pruebas específicas de Windows requieren Edge o el sistema correspondiente.

## Pendientes de uso

- Ollama: seleccionar «No thanks, I'll use Ollama locally» si sigue abierta la bienvenida. Reiniciar SpookyWorkspace una vez para cargar el código actualizado y aplicar las migraciones 14–16 si aún están pendientes. La app hace una copia previa. Después, probar las tandas 1–3 y la IA «Local» en el chat.
- Comparación directa con Gemini (§17): requiere permiso para consumir cuota.
- Política comercial: revisión legal pendiente antes de comunicar a escala (`docs/fase-11/PLAN.md`).
