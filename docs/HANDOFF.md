# HANDOFF: estado actual

**Actualizado:** 2026-12-24

**La IA local (Ollama) está retirada de la app y del equipo, y se hizo una revisión general de fallos.** La Fase 18 (trabajo en equipo) sigue a la espera de que el usuario la valide con uso real: `docs/fase-18/VALIDACION.md`. Decisiones nuevas: D-092 a D-094.

## Qué cambió
- Las preguntas sencillas las responde Gemini; si no está disponible, la más rápida de las otras (`app/core/ai/router.ts`).
- Migración 18 (quita ajustes y registros de la IA local; lo pendiente pasa a Gemini) y migración 19 (cada cobro queda unido a su cotización).
- Arranque: se recuperan las tareas y se cierran las respuestas que un corte dejó a medias; un pid reutilizado por otro programa ya no impide abrir (`app/server/start.ts`, `runtime.ts`, `app/workspace/replies.ts`).
- Corregidos fallos en cotizaciones, finanzas, exportación CSV, mensajes, reuniones, análisis web, entregas académicas, chat y formulario de empresa.

## Pruebas
- Tipos y 216 pruebas correctas; 30 de interfaz con Edge (IA simuladas). No se gastó cuota en IA reales.
- Sin prueba propia: el cierre anticipado de un CLI mientras recibe la petición (`adapters.ts`) y el cambio rápido de conversación en el chat.

## Fallos menores conocidos, sin tocar
- Al editar un contacto no se puede cambiar de empresa. Al quitar la próxima acción de una oportunidad, su seguimiento sigue pendiente.
- En la propuesta, la suma de las partidas puede diferir del total en céntimos por el redondeo.

## Por decidir con el usuario
- Plan del buscador de clientes y de las webs de demostración: no empezar sin su aprobación.
- Ampliar la búsqueda web de Claude fuera de los proyectos de investigación (D-076) y activar la búsqueda en vivo de Codex.

## Siguiente paso exacto
- Reiniciar SpookyWorkspace: al abrir hace una copia de la base y aplica las migraciones 17, 18 y 19. Después, usar Auto en un proyecto real.
- Siguen abiertos de la Fase 17: envío a Codex Cloud (bloqueado por su CLI), adaptación a Free y aprendizaje con uso real.
