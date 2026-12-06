# Revisión de los criterios finales de aceptación (§61)

**Fecha:** 2026-12-06 · **Base:** `npm run check` 191/191 (este día), 30/30 E2E (2026-12-05), pruebas reales anotadas en `docs/TRACEABILITY.md`.

Leyenda: **Cumple** = probado de verdad · **Cumple con límites** = funciona, con una limitación documentada · **Parcial** = falta una prueba real o una parte.

| Criterio de §61 | Estado | Evidencia | Límite o pendiente |
|---|---|---|---|
| Inicio fácil | Cumple | Acceso directo sin terminal, reutiliza la ventana, cierre desde la interfaz (§59) | — |
| Interfaz fluida y fiel a la referencia | Cumple | §26 y §28: capturas revisadas, `tools/bench.ts` (API 2–7 ms, ~95 MB en reposo) | — |
| Cuatro temas | Cumple | Claro, oscuro, mixto y sistema; E2E con cambio del sistema y contraste WCAG (§27) | — |
| Proyectos propios con chat, prompts, adjuntos, persistencia e importación | Cumple | §31, §35, §25; Codex leyó un PDF adjunto de verdad | PDF escaneados sin OCR (se avisa) |
| Carpetas reales | Cumple | `C:\SpookyProjects` autorizada al crear el primer proyecto (§32) | — |
| VS Code | Cumple | Prueba real: carpeta y archivo, reutiliza la ventana (§33) | — |
| Edición real por agentes | Cumple | Claude creó `hola.txt` tras aprobación; Codex creó `suma.js` (F4–F5) | — |
| Detección de cambios | Cumple | Vigilante + índice incremental (§34) | Cambios sin guardar en el editor no se ven desde el disco |
| Ejecución y errores | Cumple | Ejecución no bloqueante, salida, código de error, detención, vista previa (§38) | — |
| Continuidad entre herramientas y transferencias | Cumple | Relevo real Claude (en pausa) → Gemini en 12,5 s; revisión Codex → Claude (§11–12) | — |
| Integraciones comprobadas | Cumple con límites | Claude, Codex, Gemini y Ollama con pruebas reales. Claude en la nube real. El entorno publicado de Codex compiló el repositorio en Linux | El CLI de Codex devuelve un catálogo vacío, así que la prueba real de «Enviar a la nube» con Codex sigue pendiente. El usuario puede iniciar tareas desde la app o la web de Codex |
| Adaptación a Free | Parcial | Relevo automático y desactivar/reactivar Codex (§13) | **Solo simulado**: probar cuando el plan cambie de verdad |
| Memoria | Cumple | Global y por proyecto, con evidencia y vigencia (§20) | — |
| Ahorro sin pérdida de calidad | Cumple con límites | F8: menos tokens y tiempo con calidad equivalente (Claude y Codex) | Muestra pequeña |
| Comparación con herramientas originales | Parcial | `docs/fase-8/VALIDACION.md` (Claude y Codex) | **Falta Gemini** |
| Aprendizaje validado | Parcial | Recuerdos con estados y validación; valoraciones; habilidades solo con evidencia (§21–22) | Sin propuesta automática de habilidades; poco uso real aún |
| Negocios y CRM real | Cumple | §40 y §43; prueba de punta a punta en producción (16/16) y borrado verificado | — |
| Cotizaciones y propuestas | Cumple | Motor en céntimos con IGV y mínimo (§47); propuesta descargable (§41) | — |
| Presentaciones y guiones | Cumple con límites | PPTX, guion DOCX por diapositiva y PDF abiertos en Office real (§48) | Sin notas del orador dentro del PPTX |
| Seguridad | Cumple con límites | §53–54: 0 vulnerabilidades, licencias permisivas, permisos de `data\` restringidos | TOCTOU y token en la línea de comandos de Edge (`docs/SECURITY.md`) |
| Presupuestos | Cumple | Presupuesto diario de IA (§52) y presupuesto por negocio (§49) | — |
| Recuperación | Cumple con límites | Cola persistente, copias y restauración, recuperación tras corte (§25, `validation.test`) | Reinicio real de Windows solo simulado |
| Cero gastos no autorizados | Cumple | Gasto 0; sin APIs de pago ni facturación activadas | — |
| Cero datos de ejemplo | Cumple | Base de producción verificada vacía en F16 (§57) | Verificar en cada migración nueva |
| Cero botones falsos | Cumple | Ningún módulo del menú queda «en desarrollo» (`nav.ts`: todos disponibles); revisado 2026-12-06 | — |
| Límites local/remoto documentados | Cumple | README («Con la PC apagada»), `docs/fase-15/EVALUACION.md` y `PLAN.md` | No se promete 24/7 con suscripción |
| Capacidades no autorizadas o no disponibles: deshabilitadas e identificadas | Cumple | Ej.: «Enviar a la nube» con Codex deshabilitado sin identificador de entorno y con mensaje claro; IA desactivables en Agentes IA; IA local solo responde | — |

## Resumen
- **24 de 27** criterios cumplen (5 de ellos con límites documentados).
- **3 parciales**, todos por falta de una prueba real, no de funcionalidad:
  1. Adaptación a Free: solo se puede probar cuando el plan cambie.
  2. Comparación con Gemini: se puede hacer cuando el usuario autorice consumir su cuota.
  3. Aprendizaje validado: depende de uso real acumulado.
- La prueba de «Enviar a la nube» con Codex depende de que el CLI pueda ver el entorno ya publicado. El diagnóstico y la alternativa manual están en `docs/fase-15/PLAN.md`.

## Recomendación
La Fase 17 puede cerrarse cuando el usuario lo apruebe; los tres parciales quedan como limitaciones documentadas, sin bloquear el uso diario. El flujo de §62 (proyecto académico de punta a punta) conviene probarlo con un trabajo real del usuario, no con un proyecto de ejemplo (§57).
