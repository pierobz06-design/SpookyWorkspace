# Fase 15 — Funcionamiento con la PC apagada: evaluación (sin gastos ni cuentas nuevas)

**Estado:** solo evaluación y plan (§51). No se creó ninguna cuenta, no se activó facturación y no se desplegó nada. Cualquier paso siguiente requiere la autorización del usuario.

## Punto de partida (lo que ya funciona)
- **Local** (Fases 1–14): la app, la cola y el trabajo nocturno funcionan con la PC **encendida**. Con la PC apagada, nada corre. Esto se mantiene siempre como opción principal (§51: «conserva opción local»).
- Las IA se usan con los CLI oficiales y las suscripciones del usuario. Las suscripciones **no** permiten un servidor propio funcionando 24/7 con ellas: no se prometerá eso (§8, §51).

## Opciones evaluadas (información verificada el 2026-12-05)

| Opción | Qué permite con la PC apagada | Costo | Restricciones | Veredicto |
|---|---|---|---|---|
| **A. Agentes en la nube oficiales de cada proveedor**: sesiones en la nube de Claude Code (claude.ai/code) y tareas en la nube de Codex | La IA sigue trabajando en la infraestructura del proveedor después de apagar la PC; el resultado queda como rama o PR en GitHub | **S/ 0 extra**: cuenta en el límite de la suscripción actual | Necesita el código en GitHub (privado recomendado) y conectar GitHub a cada proveedor; comparte cuota con el uso local; algunas funciones en vista previa | **Recomendada como primer paso** |
| B. Firebase (plan Spark gratuito, sin tarjeta) | Sincronizar un resumen de solo lectura (Inicio, cobros, seguimientos) para verlo desde el celular | S/ 0 en Spark; Blaze es de pago por uso (con crédito inicial) | Cuotas por proyecto; las funciones del servidor podrían requerir Blaze (por confirmar); los datos de clientes saldrían de la PC (§45: minimizar) | Opcional, más adelante y con datos mínimos |
| C. Servidor propio (VPS) con la app completa | Todo el sistema 24/7 | Pago mensual (por cotizar) | Las IA por suscripción no deben ejecutarse en un servidor propio sin acuerdo del proveedor: haría falta API de pago por uso; mantenimiento y seguridad a cargo del usuario | **No recomendada ahora** |

## Plan de migración progresiva propuesto (cada paso con permiso)
1. **Paso 1 (sin costo):** repositorio privado en GitHub para cada proyecto de software que quieras avanzar de noche. En SpookyWorkspace, opción «Enviar a la nube» en un objetivo nocturno: lanza la sesión oficial en la nube del proveedor (p. ej. `claude --cloud` / tarea en la nube de Codex) antes de apagar la PC. Al volver, la app detecta la rama o PR y la muestra en el informe de Inicio para revisarla (decisión humana).
2. **Paso 2 (opcional, S/ 0):** resumen de solo lectura en el celular con Firebase Spark, sin datos personales de clientes (solo conteos y tus propias tareas).
3. **Paso 3 (solo si un día hace falta y lo apruebas):** comparar el costo de una VPS más la API de pago por uso frente al valor generado; presupuesto en soles con tope antes de activar nada.

## Riesgos
- **Privacidad:** el código sale de la PC hacia GitHub y el proveedor de IA. No se suben datos de clientes ni la base de datos.
- **Cuota:** el trabajo en la nube consume el mismo límite que el uso local; el presupuesto de la app debe contarlo.
- **Vista previa:** las funciones en la nube pueden cambiar. Hay que verificar sus términos antes de integrarlas.

## Fuentes
- Claude Code en la web (sesiones en la nube, planes, límites): https://code.claude.com/docs/en/claude-code-on-the-web
- Codex con el plan de ChatGPT (uso local y en la nube comparten el límite): https://help.openai.com/en/articles/11369540 · https://developers.openai.com/codex/pricing
- Firebase, planes Spark y Blaze: https://firebase.google.com/pricing
