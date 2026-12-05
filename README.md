# SpookyWorkspace

Aplicación local para gestionar proyectos académicos, personales y profesionales, investigación y negocios con ayuda de Claude, Codex y Gemini. Funciona en tu PC: los datos son tuyos y no dependen de ninguna suscripción.

> **Estado:** Fase 1 (fundamentos). Ya funcionan el servidor seguro, la base de datos, las copias y la cola de tareas. La interfaz gráfica llega en la Fase 2. Avance detallado: [docs/PROGRESS.md](docs/PROGRESS.md).

## Requisitos
- Windows 10/11
- [Node.js](https://nodejs.org) 24 o superior (`node -v` para comprobarlo)

## Primera instalación
```powershell
cd C:\SpookyWorkspace
npm ci
```
`npm ci` instala exactamente las versiones registradas en `package-lock.json`. El archivo `.npmrc` impide que los paquetes ejecuten scripts durante la instalación, por seguridad.

## Uso diario
| Acción | Comando | Para qué sirve |
|---|---|---|
| Iniciar | `npm start` | Arranca la aplicación con tus datos reales. Muestra un enlace "Abrir sesión". |
| Cerrar | `Ctrl + C` en la terminal | Cierra ordenadamente y guarda el registro. |
| Modo desarrollo | `npm run dev` | Usa otra base de datos (`data/development`) y se reinicia al editar código. |
| Comprobar todo | `npm run check` | Revisa los tipos de TypeScript y ejecuta todas las pruebas. |

En la Fase 2 se añadirá un acceso directo para abrirla sin terminal.

## Copias de seguridad
| Acción | Comando |
|---|---|
| Crear copia | `npm run db:backup` |
| Ver copias | `npm run db:list-backups` |
| Restaurar | `npm run db:restore -- NOMBRE.db` (con la aplicación cerrada) |

Las copias están en `backups\production`. Antes de restaurar se guarda automáticamente el estado actual, así que restaurar nunca te hace perder datos. También se crea una copia automática antes de actualizar la estructura de la base de datos. Se conservan las últimas 10 (ajustable).

## Carpetas
| Carpeta | Contenido | ¿Va a Git? |
|---|---|---|
| `app/` | Código de la aplicación | Sí |
| `tests/` | Pruebas automáticas | Sí |
| `docs/` | Documentación y continuidad entre IA | Sí |
| `data/` | Tu base de datos real, separada por entorno | No |
| `backups/` | Copias de seguridad | No |
| `tmp/` | Temporales (se pueden borrar) | No |

## Seguridad en pocas palabras
La aplicación solo es accesible desde tu PC (`127.0.0.1`). Cada arranque genera una clave de sesión nueva. Los agentes solo podrán tocar carpetas que tú autorices. Hay una parada de emergencia. Detalle: [docs/SECURITY.md](docs/SECURITY.md).

## Documentación
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): cómo está construida.
- [docs/SECURITY.md](docs/SECURITY.md): medidas y límites de seguridad.
- [docs/COST_CONTROL.md](docs/COST_CONTROL.md): costes y presupuestos.
- [AGENTS.md](AGENTS.md): reglas para Claude, Codex y Gemini.
- [REQUISITOS_MAESTROS.md](REQUISITOS_MAESTROS.md): requisitos originales (no se modifica).
