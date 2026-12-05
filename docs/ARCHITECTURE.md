# Arquitectura

Monolito modular (§9): un solo proceso Node con módulos separados. Es simple de mantener y consume poca memoria (~90 MB medidos).

```
Navegador (Edge modo app, Fase 2)
        │  HTTP solo en 127.0.0.1 + cookie de sesión
        ▼
app/server  ── Fastify: autenticación local, cabeceras de seguridad, API
        │
        ▼
app/core    ── servicios comunes, sin dependencias de la interfaz
  ├─ config.ts            entornos (development / test / production) y rutas
  ├─ db/                  SQLite integrado, migraciones, copias, CLI
  ├─ security/            guardián de rutas, carpetas autorizadas, auditoría
  ├─ queue/               cola persistente de tareas
  ├─ settings.ts          ajustes con valores por defecto en código
  ├─ search.ts            búsqueda global (FTS5)
  └─ system.ts            parada de emergencia
```
Módulos futuros: `app/core/ai` (adaptadores y orquestador, Fases 4–5), `app/workspace` (proyectos, Fase 3), `app/business` (Fase 9+), `app/web` (interfaz React, Fase 2).

## Tecnología
| Pieza | Elección | Motivo |
|---|---|---|
| Lenguaje | TypeScript ejecutado de forma nativa por Node 24 | Sin paso de compilación ni `tsx`; `tsc --noEmit` solo comprueba tipos |
| Servidor | Fastify 5 | Rápido, validación y pruebas sin abrir puertos (`inject`) |
| Base de datos | `node:sqlite` (SQLite 3.53) | Incluido en Node: sin dependencias nativas. WAL, FTS5, JSON, tablas STRICT |
| Validación | Zod 4 | Entradas de la API y ajustes |
| Interfaz | React 19 + Vite 8 | Instalados; se usan en la Fase 2 |
| Pruebas | `node:test` | Incluido en Node |

Regla de TypeScript: solo sintaxis "borrable" (`erasableSyntaxOnly`): sin `enum`, `namespace` ni propiedades en parámetros de constructores. Las importaciones llevan la extensión `.ts`.

## Base de datos
- Archivo por entorno: `data/<entorno>/spooky.db`. Las pruebas usan bases temporales en `tmp/tests/`.
- **Migraciones** en `app/core/db/migrations.ts`. Nunca se edita una ya aplicada (un checksum lo detecta): se añade otra nueva. Cada migración se aplica en una transacción y, si la base ya tenía datos, se crea antes una copia automática.
- Se crea vacía (§57): solo estructura. Los ajustes tienen su valor por defecto en el código y la tabla solo guarda cambios del usuario.
- `audit_log` es de solo inserción, garantizado por triggers en la propia base.

## Cola de tareas (§25)
Estados: `pending → running → succeeded | failed | cancelled | needs_review`.
- Idempotencia por `idempotency_key` única.
- Arrendamiento con caducidad: si el proceso muere, la tarea se recupera al arrancar.
- `resume_policy = 'verify'` para tareas con efectos externos (mensajes, cotizaciones…): tras una interrupción no se repiten solas, pasan a `needs_review`.
- Reintentos con espera exponencial (5 s … 15 min), puntos de control y cancelación cooperativa.
- La parada de emergencia bloquea nuevas entregas.

## Arranque (`app/server/start.ts`)
Instancia única → base y migraciones → recuperación de tareas → servidor en 127.0.0.1 → archivo `data/<entorno>/server.json` (pid, puerto, token), que se borra al cerrar.
