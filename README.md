# SpookyWorkspace

Aplicación local para gestionar proyectos académicos, personales y profesionales, investigación y negocios con ayuda de Claude, Codex y Gemini. Funciona en tu PC: los datos son tuyos y no dependen de ninguna suscripción.

> **Estado:** Fase 3 (Proyectos y VS Code). Ya funcionan: la interfaz con cuatro temas y estilo inspirado en macOS, Inicio con datos reales, **Proyectos** (crear, importar, chat con adjuntos, archivos, cambios hechos desde VS Code, ejecución de comandos con vista previa, historial y supervisión), Configuración, búsqueda, copias, parada de emergencia y acceso directo. Las respuestas de la IA llegan en la Fase 4: hasta entonces tus mensajes se guardan y quedan en cola. Avance: [docs/PROGRESS.md](docs/PROGRESS.md).

## Requisitos
- Windows 10/11 con Microsoft Edge (viene con Windows)
- [Node.js](https://nodejs.org) 24 o superior (`node -v` para comprobarlo)

## Primera instalación (una sola vez)
```powershell
cd C:\SpookyWorkspace
npm ci             # instala las versiones exactas de package-lock.json
npm run build      # compila la interfaz en dist\web
npm run shortcut   # crea el acceso directo en el Escritorio y en el menú Inicio
```
El archivo `.npmrc` impide que los paquetes ejecuten scripts durante la instalación, por seguridad.

## Uso diario
**Abre SpookyWorkspace con su acceso directo.** Si el servidor no está activo, se inicia en segundo plano (sin ventana de consola) y se abre una ventana propia de Windows. No hace falta abrir VS Code ni escribir comandos.

| Acción | Cómo |
|---|---|
| Abrir | Acceso directo "SpookyWorkspace" (Escritorio o menú Inicio) |
| Cerrar del todo | Configuración → Acerca de → **Cerrar**. Si solo cierras la ventana, el servidor se apaga solo tras 30 minutos sin uso (ajustable) y nunca con tareas en curso. |
| Cambiar tema | Configuración → Apariencia (Claro, Oscuro, Mixto o Sistema) |
| Buscar | Lupa de la barra superior o `Ctrl + K` |
| Parar todo | Configuración → Seguridad → Parada de emergencia |
| Quitar los accesos directos | `npm run shortcut -- -Remove` |

Registro del servidor: `data\production\logs\server.log`.

## Proyectos
| Quiero… | Cómo |
|---|---|
| Empezar un proyecto nuevo | Proyectos → **Nuevo proyecto**. Se crea una carpeta vacía en `C:\SpookyProjects\<nombre>` (ubicación cambiable en Configuración). Para investigación o conversación, desactiva "Crear carpeta". |
| Usar una carpeta que ya tengo | Proyectos → **Importar carpeta** → Examinar… Esa carpeta queda autorizada; tus archivos no se mueven ni se copian. |
| Trabajar en VS Code | Botón **Abrir en VS Code** del proyecto o de cada archivo. Lo que guardes allí se ve en Archivos y queda en el Historial. |
| Ejecutar o previsualizar | Pestaña **Ejecución**: escribe `npm run dev` (o elige una sugerencia de `package.json`). Si inicia un servidor local, aparece **Vista previa**. |
| Conversar y adjuntar | Pestaña **Chat**: Intro envía, Mayús + Intro hace un salto de línea. Adjuntos de hasta 15 MB. |
| Controlar a los agentes | Ajustes del proyecto → **Modo de supervisión** (Supervisado por defecto). |
| Dejar de usar un proyecto | Ajustes → Archivar (reversible) o **Quitar** (borra el historial en la app, **nunca tus archivos**). |

## Actualizar tras cambios en el código
```powershell
npm ci; npm run build
```
Después cierra SpookyWorkspace desde Configuración y vuelve a abrirlo.

## Para desarrollo
| Comando | Para qué sirve |
|---|---|
| `npm run dev` | Servidor de desarrollo (base `data\development`), se reinicia al cambiar el código |
| `npm run dev:web` | Recompila la interfaz al guardar |
| `npm start` | Servidor de producción en la terminal (muestra el enlace de sesión) |
| `npm run check` | Tipos de TypeScript + pruebas unitarias e integración |
| `npm run test:e2e` | Compila y prueba la interfaz real con Edge sin ventana; capturas en `tmp\screenshots` |

## Copias de seguridad
| Acción | Cómo |
|---|---|
| Crear copia | Configuración → Copias de seguridad, o `npm run db:backup` |
| Ver copias | Configuración, o `npm run db:list-backups` |
| Restaurar | Cierra la aplicación y ejecuta `npm run db:restore -- NOMBRE.db` |

Las copias están en `backups\production` y se verifican al crearse. Antes de restaurar se guarda el estado actual, así que restaurar nunca te hace perder datos. También se copia todo automáticamente antes de actualizar la estructura de la base. Se conservan las últimas 10 (ajustable).

## Carpetas
| Carpeta | Contenido | ¿Va a Git? |
|---|---|---|
| `app/` | Código: `core` (servicios), `server` (API), `web` (interfaz) | Sí |
| `scripts/` | Lanzador, acceso directo e icono | Sí |
| `tests/` | Pruebas automáticas (`e2e/` con navegador) | Sí |
| `docs/` | Documentación y continuidad entre IA | Sí |
| `dist/` | Interfaz compilada (`npm run build`) | No |
| `data/` | Tu base de datos real y registros, separados por entorno | No |
| `backups/` | Copias de seguridad | No |
| `tmp/` | Temporales y capturas de pruebas (se pueden borrar) | No |

## Seguridad en pocas palabras
La aplicación solo es accesible desde tu PC (`127.0.0.1`). Cada arranque genera una clave de sesión nueva que no se escribe en los registros. Los agentes solo podrán tocar carpetas que tú autorices. Hay una parada de emergencia. Detalle: [docs/SECURITY.md](docs/SECURITY.md).

## Documentación
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): cómo está construida.
- [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md): diseño, temas y componentes.
- [docs/SECURITY.md](docs/SECURITY.md): medidas y límites de seguridad.
- [docs/COST_CONTROL.md](docs/COST_CONTROL.md): costes y presupuestos.
- [AGENTS.md](AGENTS.md): reglas para Claude, Codex y Gemini.
- [REQUISITOS_MAESTROS.md](REQUISITOS_MAESTROS.md): requisitos originales (no se modifica).
