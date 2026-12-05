# Fase 14 — Autonomía nocturna

**Objetivo (§50, §52, §60):** tareas prolongadas autorizadas mientras el usuario no está, con horarios, prioridades y presupuestos, que se detienen solas y dejan un informe en Inicio.

## Diseño
- **Desactivada por defecto** (`autonomy.enabled = false`); horario configurable (por defecto 23:00–06:00).
- **Objetivos nocturnos** por proyecto (Agentes IA → Trabajo nocturno): título, objetivo, IA (o automática), máximo de ejecuciones por noche, prioridad, pausa.
- El programador (`app/workspace/autonomy.ts`, un ciclo por minuto en el servidor) envía el objetivo al chat del proyecto, en la conversación «Nocturno: …», con reglas fijas: avanzar solo en lo pedido; detenerse y dejar la decisión pendiente ante riesgo o ante publicar, enviar, pagar, borrar o salir de la carpeta; terminar con un resumen.
- La IA trabaja con el **modo de supervisión del proyecto**: en «Supervisado» solo propone y la aplicación espera la aprobación del usuario (decisión humana).
- **Se detiene por**: autonomía desactivada; fuera de horario (cancela lo que quedó en cola); parada de emergencia; presupuesto diario agotado; ninguna IA disponible (cuota o sesión); máximo por noche; **dos errores seguidos** (el objetivo queda en pausa con el motivo). No lanza una ejecución si la anterior sigue en curso: no desperdicia cuota.
- **Informe operativo** en Inicio («Requiere tu atención»): terminadas, a la espera de decisión, con error, en curso, canceladas y objetivos en pausa; detalle en Agentes IA.

## Requisitos para que funcione
- La PC encendida y SpookyWorkspace abierto o en segundo plano. Mientras el trabajo nocturno está activado, el cierre por inactividad se suspende para que el servidor siga vivo hasta la hora programada. Funcionamiento con la PC apagada → Fase 15.

## Pruebas
- `tests/autonomy.test.ts` (4): horario, desactivado por defecto, máximo por noche, sin duplicar, parada de emergencia, presupuesto, cancelación al amanecer, pausa por errores repetidos, informe en Inicio. E2E «trabajo nocturno».
