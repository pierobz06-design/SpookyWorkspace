# HANDOFF — estado actual

**Actualizado:** 2026-12-24

**Fase 18 (trabajo en equipo) terminada, a la espera de que el usuario la valide con uso real.** Resumen y mediciones: `docs/fase-18/VALIDACION.md`. Diseño: `docs/ARCHITECTURE.md`, «Trabajo en equipo». Decisiones: D-085 a D-091.

## Archivos principales
- `app/core/ai/triage.ts` (tipo, tamaño, riesgo, información reciente), `app/core/ai/router.ts` (papeles), `app/workspace/team.ts` (estado, cambios, pruebas), `app/workspace/replies.ts` (etapas), migración 17.
- Interfaz: `TeamPanel.tsx`, `ChatTab.tsx`, `Agents.tsx`, `ProjectSettingsTab.tsx`. También se arregló el texto invisible de los mensajes del usuario en el chat (los estilos de Mensajes los pisaban desde la Fase 11).
- Comparación con IA reales: `tools/compare-team.ts` (gasta cuota).

## Pruebas
- Tipos y 211 pruebas correctas; 30 de interfaz con Edge. Con IA reales: ver la validación.

## Por decidir con el usuario
- Ampliar la búsqueda web de Claude fuera de los proyectos de investigación (hoy limitada por D-076) y activar la búsqueda en vivo de Codex.

## Siguiente paso exacto
- Reiniciar SpookyWorkspace para cargar la Fase 18 (aplica la migración 17 al abrir) y usar Auto en un proyecto real. Con varios trabajos hechos, mirar Agentes IA, «Trabajo en equipo», y ajustar el reparto si lo grande o delicado no compensa.
- Siguen abiertos de la Fase 17: envío a Codex Cloud (bloqueado por su CLI), adaptación a Free y aprendizaje con uso real.
