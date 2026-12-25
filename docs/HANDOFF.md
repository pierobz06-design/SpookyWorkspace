# HANDOFF: estado actual

**Actualizado:** 2026-12-25

**Plantilla de tiendas rehecha, equipo de las web demos más barato y demo de Perú Flowers rehecha desde la propia app.** Falta que el usuario la vea. Decisiones nuevas: D-106 y D-107.

## Qué cambió
- Vitrina nueva: portada que cambia, ocasiones con foto, carruseles, condolencias aparte y pedido con distrito, día y dedicatoria. Letras propias en `app/business/plantillas/letras/`. Sin horario en los datos, la web no lo menciona.
- Claude y Codex trabajan sin herramientas al diseñar y revisar (`closed` en `adapters.ts`). Medido con una petición mínima: Claude parte de unos 1 600 tokens y Codex de unos 8 900.
- La revisión ve el detalle de los productos y entrega cambios exactos; la app los aplica (`extractEdits`, `applyEdits`).
- Botones nuevos en la oportunidad: Rehacer web demo y Elegir fotos.
- Inicio dice qué IA trabaja y en qué proyecto.
- Si la ficha nombra productos como servicios, la app los pinta con foto y precio.

## Demo real, hecha desde la app
- Tokens de entrada y salida: Gemini 17 723 y 1 994; Codex 14 427 y 807; Claude 5 691 y 1 135. Total 41 777, sin correcciones. La anterior gastó 69 385.
- Web en C:\SpookyProjects\Demo Perú Flowers - Página web nueva\sitio\index.html. La primera versión está en versiones\1. No se publicó ni se contactó a nadie.
- Las condolencias salieron como texto suelto; se corrigió en el generador y la app la volvió a pintar sin gastar IA.

## Corrida de prueba con las IA reales, fuera de la app
- Entrada y salida: Gemini 18 199 y 2 012; Codex 37 547 y 1 396 en dos vueltas; Claude 63 763 y 1 681 en dos vueltas. Total 124 598.
- La segunda vuelta la causó un aviso equivocado: Claude dijo que las dedicatorias no tenían respaldo porque no recibía el detalle de los productos. Ya lo recibe.

## Pruebas
- Tipos, 248 pruebas y 32 de interfaz con Edge correctas.

## Por decidir con el usuario
- Perú Flowers: fotos de portada de su web, horario y coronas donde se leen nombres.
- Clave de Google Places, búsqueda web de Claude fuera de investigación (D-076) y búsqueda en vivo de Codex.

## Siguiente paso exacto
- Recoger lo que el usuario diga de la demo nueva de Perú Flowers.
- Pasar las otras tres plantillas a este nivel solo si la demo convence al usuario.
- Siguen abiertos de la Fase 17: envío a Codex Cloud (bloqueado por su CLI), adaptación a Free y aprendizaje con uso real.
