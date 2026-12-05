# Fase 12 — Reuniones

**Objetivo (§48, §60):** archivos reales para cada reunión, explicación técnica, preguntas difíciles, estrategia privada y ensayo con la IA como cliente, sin inventar ventajas ni resultados.

## Decisión técnica: sin dependencias nuevas (§54)
- `app/core/docs/zip.ts`: escritor ZIP propio (`node:zlib`). Los DOCX y PPTX son ZIP con XML.
- `app/core/docs/docx.ts`: Word editable con estilos reales (Título, Encabezado 1/2), viñetas y tablas.
- `app/core/docs/pptx.ts`: PowerPoint 16:9 editable (cuadros de texto reales, capturas PNG), estilo sobrio.
- `app/core/docs/edge.ts`: PDF y capturas con el Microsoft Edge instalado (sin ventana, perfil temporal). Capturas solo de direcciones locales.
- **Validado con Office real** (automatización COM de PowerPoint y Word en el PC del usuario): los archivos abren sin errores; las diapositivas se exportaron a imagen y se revisaron.

## Qué se construyó
- Página **Reuniones**: crear (desde una oportunidad), fecha, objetivo, dirección de la demo en ejecución.
- **Preparar con IA** (opcional): diapositivas con lo que dice decir en cada una, preguntas (las difíciles marcadas), explicación técnica a nivel principiante, resumen del cliente, estrategia (concesiones, límites, tácticas) y riesgos. Lo que no figura en el README de la demo se marca **«PROPUESTA FUTURA — aún no construido»**.
- **Generar archivos** en `<demo>/reuniones/AAAA-MM-DD-empresa/`: `presentacion.pptx` (sin datos internos), `guion.docx` (por diapositiva + preguntas), `cotizacion-COT-….pdf`, `preparacion-PRIVADA.docx` (números internos y estrategia: no compartir), `captura-demo.png` si la demo está en ejecución.
- La diapositiva de inversión la arma el sistema con la cotización real; se filtran viñetas con datos internos (mínimo, margen, costos).
- **Ensayo**: la IA hace de cliente exigente (una pregunta u objeción por turno) y da un consejo breve sobre cada respuesta.
- Página **Mensajes**: bandeja con todas las conversaciones (espera respuesta, borradores, por revisar).

## Pruebas
- `tests/meetings.test.ts` (7): ZIP, partes OOXML, escape XML, URL locales, ciclo de reunión, formato de la IA, paquete completo con captura y PDF reales, ensayo y bandeja.
- E2E «mensajes y reuniones» (los archivos existen de verdad en la carpeta).
- **Real con Gemini** (base temporal): preparación en ~35 s; distinguió lo construido de lo futuro y anticipó preguntas difíciles de precio, plazo, mantenimiento y seguridad de datos. Paquete en ~1,1 s.

## Límites
- La IA no ve la demo funcionando: se basa en el README; mantenerlo al día mejora la honestidad del contenido.
- No hay notas del orador dentro del PPTX (el guion está en el DOCX).
