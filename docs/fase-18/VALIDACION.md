# Fase 18: trabajo en equipo

Fecha: 2026-12-24. Pruebas con las suscripciones del usuario, en carpetas aisladas.

## Qué se aprendió de otros
- Cognition (Devin) desaconseja que varias IA escriban a la vez, porque toman decisiones que chocan. En 2026 matiza que sí funciona cuando escribe una sola y otra revisa con contexto limpio. Aquí escribe una sola y quien revisa empieza de cero. https://cognition.com/blog/dont-build-multi-agents y https://cognition.ai/blog/multi-agents-working
- Aider separa quien razona de quien edita. Obtuvo buenos resultados, aunque algunas parejas no superaron a una sola IA. Por eso el plan aparte queda para lo grande y lo delicado. https://aider.chat/2024/09/26/architect.html y https://aider.chat/2025/01/24/r1-sonnet.html
- El estudio MAST señala la verificación ausente o incorrecta como una de tres causas de fallo, y que la mejora frente a una sola IA suele ser mínima. Por eso la app ejecuta las pruebas y el equipo completo no se usa siempre. https://arxiv.org/abs/2503.13657

Se leyeron los resúmenes del buscador, no los textos completos.

## Comparación real
La comprobación propia es un conjunto de casos que ninguna IA ve.

| Tarea | Quién | Tokens (entrada y salida) | Tiempo | Comprobación |
|---|---|---|---|---|
| Carrito | Codex solo | 122 727 | 45 s | 9/9 |
| Carrito | Codex y revisión de Gemini | 125 069 | 85 s | 9/9 |
| Carrito | Equipo final (sin revisión, con pruebas) | 124 134 | 51 s | 9/9 |
| Acceso con claves | Codex solo | 126 973 | 66 s | 11/11 |
| Acceso con claves | Codex y revisión de Gemini | 152 372 | 137 s | 11/11 |
| Acceso con claves | Equipo final (Claude, Codex en 2 pasos, Claude) | 392 424 | 130 s | 11/11 |

- En estas dos tareas el equipo no mejoró el resultado de Codex solo. Es una muestra de una ejecución por caso y las tareas eran acotadas.
- Se quitó la revisión de lo mediano cuando hay pruebas nuevas y correctas.
- En lo delicado se conserva la revisión por prudencia, aunque triplicó los tokens. Después de esta medición se pidió al planificador un solo paso como norma; ese ahorro no se ha medido.
- Se retiraron de la comprobación dos casos ambiguos del encargo (redondeo de medio céntimo y cupón inválido con lista vacía).
- La entrada incluye lo que cada CLI lee de su caché.

## Información reciente
Pregunta: última versión publicada de Node.js, contrastada con nodejs.org.

| IA | Tiempo | Resultado |
|---|---|---|
| Gemini | 99 s | Correcto, con la fecha exacta |
| Claude (con búsqueda) | 16 s | Una versión alfa atrasada; lo avisó |
| Codex (copia guardada) | 18 s | No dio la versión |

Una sola pregunta por IA.

## Alcance
- La corrección tras un veredicto negativo está probada con IA simuladas; en las pruebas reales no hizo falta.
- El trabajo nocturno sigue con una sola IA.
