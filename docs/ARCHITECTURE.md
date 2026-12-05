# Arquitectura

Monolito modular (§9): un solo proceso Node con módulos separados. Es simple de mantener y consume poca memoria (~90 MB medidos).

```
Acceso directo → scripts/launch.ps1 → (inicia el servidor oculto si hace falta)
        │
Edge en modo app ── app/web: React (compilado en dist/web)
        │  HTTP solo en 127.0.0.1 + cookie de sesión
        ▼
app/server  ── Fastify: autenticación local, cabeceras de seguridad, API, archivos de la interfaz
        │
        ▼
app/core    ── servicios comunes, sin dependencias de la interfaz
  ├─ config.ts            entornos (development / test / production) y rutas
  ├─ db/                  SQLite integrado, migraciones, copias, CLI
  ├─ security/            guardián de rutas, carpetas autorizadas, auditoría
  ├─ queue/               cola persistente de tareas
  ├─ settings.ts          ajustes con valores por defecto en código
  ├─ search.ts            búsqueda global (FTS5)
  ├─ home.ts              resumen de Inicio a partir de datos reales
  └─ system.ts            parada de emergencia

app/web/src ── interfaz
  ├─ App.tsx              estructura, sondeo de Inicio, tema, estado de conexión
  ├─ nav.ts               módulos del menú y la fase en que llega cada uno
  ├─ lib/                 cliente de API, enrutador mínimo, tema, formatos, sondeo
  ├─ components/          barra superior, menú, búsqueda, iconos
  ├─ pages/               Inicio, Configuración (bajo demanda), módulo pendiente
  └─ styles/              tokens.css (temas) y app.css (componentes)
```
Módulos futuros: `app/core/ai` (adaptadores y orquestador, Fases 4–5), `app/workspace` (proyectos, Fase 3), `app/business` (Fase 9+).

## API (todas exigen sesión salvo las marcadas)
| Ruta | Uso |
|---|---|
| `GET /api/health` (pública) | Comprobación de vida |
| `GET /auth/session?t=` (pública) | Canjea el token del lanzador por la cookie de sesión |
| `GET /api/home` | Resumen de Inicio |
| `GET/PATCH /api/settings` | Ajustes editables: tema, menú contraído, cierre por inactividad, retención de copias |
| `GET /api/search?q=` | Búsqueda global |
| `POST /api/tasks/:id/review` · `/cancel` | Decidir sobre tareas interrumpidas o detenerlas |
| `GET /api/system/status` | Versión, entorno, esquema, cola |
| `POST /api/system/emergency-stop` · `/resume` | Parada de emergencia |
| `GET/POST /api/system/backups` | Listar y crear copias |
| `POST /api/system/shutdown` | Cerrar el servidor desde la interfaz |
| Resto de rutas `GET` | Archivos de `dist/web` (`/assets/*` públicos) o `index.html` para las rutas de la aplicación |

## Interfaz
React 19 sin librerías de interfaz, enrutador ni gestor de estado: un enrutador de ~30 líneas sobre `history`, `fetch` con cookie, y CSS propio con tokens. Inicio se refresca cada 15 s solo con la ventana visible; con la ventana minimizada se envía un latido cada 5 min para que el cierre por inactividad no apague el servidor. Configuración se carga bajo demanda. Tamaño compilado: ~242 KB de JS (≈ 77 KB comprimido) y 11 KB de CSS.

## Ciclo de vida del proceso
El lanzador inicia `node app/server/main.ts --env=production` oculto, con la salida en `data/production/logs/server.log` (rota a partir de 5 MB). El servidor se cierra por: botón Cerrar, señal del sistema o inactividad (30 min por defecto, nunca con tareas en curso). Medido en este PC: ~95 MB de RAM, arranque del servidor < 0,5 s, interfaz lista < 0,7 s.

## Tecnología
| Pieza | Elección | Motivo |
|---|---|---|
| Lenguaje | TypeScript ejecutado de forma nativa por Node 24 | Sin paso de compilación ni `tsx`; `tsc --noEmit` solo comprueba tipos |
| Servidor | Fastify 5 | Rápido, validación y pruebas sin abrir puertos (`inject`) |
| Base de datos | `node:sqlite` (SQLite 3.53) | Incluido en Node: sin dependencias nativas. WAL, FTS5, JSON, tablas STRICT |
| Validación | Zod 4 | Entradas de la API y ajustes |
| Interfaz | React 19 + Vite 8 | Compilada a `dist/web`; servida por el mismo servidor (un solo origen) |
| Pruebas | `node:test` | Incluido en Node |
| Pruebas de interfaz | Edge instalado + protocolo CDP (`tests/e2e/cdp.ts`) | Sin Playwright ni descarga de navegadores |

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
