# HANDOFF — estado actual

**Actualizado:** 2026-12-06 · **Agente:** Codex

**Fase 17 cerrada con aprobación explícita del usuario.** §61: 25 de 27 criterios cumplen, 6 con límites. Los dos parciales son la adaptación a Free y el aprendizaje con uso real. El alcance de cada criterio está en `docs/fase-17/CRITERIOS-61.md`.

## Trabajo de esta sesión

- Codex Cloud: confirmación visual en la web de que el entorno privado `SpookyWorkspace` está publicado para el repositorio correcto. El panel no mostró un identificador utilizable por el CLI. La versión instalada `0.174.0-alpha.17` devuelve un catálogo vacío. Probé `0.176.0-alpha.21` en una carpeta temporal: retiró `codex cloud` y con `codex exec --cloud --env SpookyWorkspace --json` falló el inicio del hilo con gRPC 3. La instalación del usuario conservó su versión.
- `app/workspace/cloud.ts` explica también la retirada del comando antiguo y ofrece la alternativa manual. `tests/cloud.test.ts` cubre ambos fallos. La prueba por «Enviar a la nube» sigue bloqueada. Detalles en `docs/fase-15/PLAN.md` y §51.
- Gemini: comparación real de lectura con dos archivos en una base aislada. Ambos caminos encontraron la resta errónea. Directo 44,7 s, 16 857 tokens de entrada y 1 823 de salida. SpookyWorkspace 28,5 s, 17 431 de entrada y 1 904 de salida. La primera consulta directa terminó sin respuesta visible con los permisos predeterminados. Se repitió con la regla de lectura de la app. Resultados en `docs/fase-8/VALIDACION.md`.
- Ollama: el modelo local respondió por el trabajador real de SpookyWorkspace con una base aislada. Acertó la ciudad explícita en el texto y falló la suma de 14 + 23. Ambas respuestas llegaron y se guardaron.
- Actualicé `docs/PROGRESS.md`, `docs/DECISIONS.md` (D-084), `docs/TRACEABILITY.md` y `docs/fase-17/CRITERIOS-61.md`. Se retiraron los ocho artefactos temporales creados para las comprobaciones.

## Pruebas

- `npm run check`: tipos y 191/191 fuera del sandbox.
- `npm run test:e2e`: 30/30 con Edge fuera del sandbox.

## Siguiente paso exacto

- Cuando un CLI oficial pueda iniciar un hilo no interactivo con un entorno publicado, validarlo primero en una carpeta aislada. Solo si el comando funciona con `SpookyWorkspace`, integrar el mecanismo y comprobar el ciclo completo de «Enviar a la nube» con un objetivo de solo lectura. Registrar el estado remoto en `docs/fase-15/PLAN.md`, §51 y «Integraciones comprobadas» de §61.
- Adaptación a Free y aprendizaje: actualizar §61 con evidencia cuando el plan cambie o haya suficiente uso real, respectivamente. La comparación de §17 sigue parcial por los modos colaborativo y económico.
- Si SpookyWorkspace sigue abierto desde antes del cambio, reiniciarlo una vez para cargar el aviso actualizado. El flujo académico de §62 queda pendiente de un trabajo real del usuario.
