# HANDOFF: estado actual

**Actualizado:** 2026-12-25

**Plantilla de tiendas rehecha y equipo de las web demos más barato.** Falta rehacer la demo de Perú Flowers desde la propia app, como pidió el usuario. Decisiones nuevas: D-106 y D-107.

## Qué cambió
- Vitrina nueva: portada que cambia, ocasiones con foto, carruseles, condolencias aparte y pedido con distrito, día y dedicatoria. Letras propias en `app/business/plantillas/letras/`. Sin horario en los datos, la web no lo menciona.
- Claude y Codex trabajan sin herramientas al diseñar y revisar (`closed` en `adapters.ts`). Medido con una petición mínima: Claude parte de unos 1 600 tokens y Codex de unos 8 900.
- La revisión ve el detalle de los productos y entrega cambios exactos; la app los aplica (`extractEdits`, `applyEdits`).
- Botones nuevos en la oportunidad: Rehacer web demo y Elegir fotos.

## Corrida de prueba con las IA reales, fuera de la app
- Entrada y salida: Gemini 18 199 y 2 012; Codex 37 547 y 1 396 en dos vueltas; Claude 63 763 y 1 681 en dos vueltas. Total 124 598.
- La segunda vuelta la causó un aviso equivocado: Claude dijo que las dedicatorias no tenían respaldo porque no recibía el detalle de los productos. Ya lo recibe.

## Pruebas
- Tipos, 248 pruebas y 32 de interfaz con Edge correctas. Falta medir el equipo nuevo con una demo completa.

## Por decidir con el usuario
- Perú Flowers: fotos de portada de su web, horario y coronas donde se leen nombres.
- Clave de Google Places, búsqueda web de Claude fuera de investigación (D-076) y búsqueda en vivo de Codex.

## Siguiente paso exacto
- Cerrar y abrir la app para que cargue el código nuevo. En Clientes, oportunidad Página web de Perú Flowers: Elegir fotos (quitar productos 12, 15, 17, 18, 19 y 20), Guardar fotos y Rehacer web demo. No publicar.
- Pasar las otras tres plantillas a este nivel solo si la demo convence al usuario.
- Siguen abiertos de la Fase 17: envío a Codex Cloud (bloqueado por su CLI), adaptación a Free y aprendizaje con uso real.
