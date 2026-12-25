# SpookyWorkspace

Aplicación local para gestionar proyectos académicos, personales y profesionales, investigación y negocios con ayuda de Claude, Codex y Gemini. Funciona en tu PC: los datos son tuyos y no dependen de ninguna suscripción.

> **Estado:** Fases 1 a 17 cerradas; las fases 18 y 19 están por validar con uso real. Avance detallado: [docs/PROGRESS.md](docs/PROGRESS.md) · requisito por requisito: [docs/TRACEABILITY.md](docs/TRACEABILITY.md).

## Qué hace cada sección
| Sección | Para qué sirve |
|---|---|
| **Inicio** | Lo que requiere tu atención: tareas por revisar, seguimientos, cobros vencidos, informe nocturno y resultados de la nube |
| **Negocios** y **Clientes** | CRM propio: negocios, empresas, contactos (con consentimiento), oportunidades, cotizaciones, propuestas y conversaciones. **Investigar una idea**: la IA escribe un informe con fuentes |
| **Proyectos** | Carpetas reales con chat de IA, archivos, cambios hechos en VS Code, ejecución con vista previa e historial |
| **Mensajes** y **Reuniones** | Bandeja de conversaciones y paquetes de reunión (PPTX, DOCX y PDF) |
| **Agentes IA** | Estado, cuota y actividad de cada IA, presupuesto, relevo automático, trabajo nocturno y envío a la nube |
| **Finanzas** | Cobros y pagos reales, pendientes, recurrentes, rentabilidad por proyecto, presupuestos y **estimado frente a real** (con tus horas) |
| **Memoria** | Recuerdos y habilidades validados que la IA usa en sus respuestas |
| **Configuración** | Tema, carpetas, copias de seguridad, seguridad y cierre |

## Requisitos
- Windows 10/11 con Microsoft Edge (viene con Windows).
- [Node.js](https://nodejs.org) 24 o superior (`node -v` para comprobarlo) y [Git](https://git-scm.com).
- Opcional: Visual Studio Code y las IA que quieras usar (siguiente apartado).

## Las IA y tus suscripciones
Cada IA se usa **solo con su herramienta oficial y tu propia sesión**. SpookyWorkspace nunca ve ni guarda tus credenciales.

| IA | Cómo iniciar sesión (una vez) | Suscripción |
|---|---|---|
| Claude | Extensión **Claude Code** de VS Code | Tu plan de Claude (Pro, Max…) |
| Codex | Extensión **ChatGPT/Codex** de VS Code | Tu plan de ChatGPT |
| Gemini | Agentes IA → **Iniciar sesión** (abre Antigravity CLI) | Tu cuenta de Google |

- **Desactivar una IA:** Agentes IA → interruptor de esa IA. El modo **Auto** del chat (el predeterminado) reparte el trabajo entre las activas y salta a otra si una se queda sin cuota (relevo).
- **Si cambias de plan** (por ejemplo, de Plus a Free): no hay que configurar nada. Cuando una IA agota su cuota, se pausa sola, Agentes IA muestra el motivo y el relevo usa otra. **Quitar pausa** la reactiva (por ejemplo, tras renovar el plan).
- **Presupuesto diario** de ejecuciones: Agentes IA → Presupuesto. Al agotarse, se detiene y te avisa en Inicio. Costos y límites: [docs/COST_CONTROL.md](docs/COST_CONTROL.md).

## Primera instalación (una sola vez)
```powershell
cd C:\SpookyWorkspace
npm ci             # instala las versiones exactas de package-lock.json
npm run build      # compila la interfaz en dist\web
npm run shortcut   # crea el acceso directo en el Escritorio y en el menú Inicio
```
El archivo `.npmrc` impide que los paquetes ejecuten scripts durante la instalación, por seguridad.

## Uso diario
**Abre SpookyWorkspace con su acceso directo.** Si el servidor no está activo, se inicia en segundo plano (sin ventana de consola) y se abre una ventana propia. No hace falta abrir VS Code ni escribir comandos.

| Acción | Cómo |
|---|---|
| Abrir | Acceso directo «SpookyWorkspace» (Escritorio o menú Inicio). Si ya está abierta, enfoca la ventana existente. |
| Cerrar del todo | Configuración → Acerca de → **Cerrar**. Si solo cierras la ventana, el servidor se apaga solo tras 30 minutos sin uso (ajustable), nunca con tareas en curso ni con el trabajo nocturno activado. |
| Cambiar tema | Configuración → Apariencia (Claro, Oscuro, Mixto o Sistema) |
| Buscar | Lupa de la barra superior o `Ctrl + K` |
| Parar todo | Configuración → Seguridad → **Parada de emergencia** (detiene IA, cola y trabajo nocturno hasta que pulses Reanudar) |
| Quitar los accesos directos | `npm run shortcut -- -Remove` |

Registro del servidor: `data\production\logs\server.log`.

## Proyectos y VS Code
| Quiero… | Cómo |
|---|---|
| Empezar un proyecto nuevo | Proyectos → **Nuevo proyecto**. Se crea una carpeta en `C:\SpookyProjects\<nombre>` (ubicación cambiable en Configuración). Para investigación o conversación, desactiva «Crear carpeta». |
| Usar una carpeta que ya tengo | Proyectos → **Importar carpeta** → Examinar… Esa carpeta queda autorizada; tus archivos no se mueven ni se copian. |
| Trabajar en VS Code | Botón **Abrir en VS Code** del proyecto o de cada archivo (reutiliza la ventana si ya está abierta). Lo que guardes allí se ve en Archivos y queda en el Historial. |
| Ejecutar o previsualizar | Pestaña **Ejecución**: escribe `npm run dev` (o elige una sugerencia). Si inicia un servidor local, aparece **Vista previa**. |
| Pedir algo a las IA | Pestaña **Chat**: escribe lo que necesitas y deja **Auto**. Trabaja una sola IA. Solo lo delicado (seguridad, pagos o datos) lo planifica Claude, lo hace Codex y lo revisa otra, con hasta dos correcciones. Para que otra IA revise siempre, activa **Revisión independiente** en Ajustes del proyecto. Lo que depende de información reciente lo busca Gemini. El panel **Equipo** muestra quién hizo qué y cuántos tokens usó. También puedes elegir una sola IA. La respuesta aparece en vivo; puedes **Detener**. Adjuntos de hasta 15 MB. |
| Que el equipo pase pruebas | Guarda un comando llamado «Pruebas» en **Ejecución**. Sin él, en modo Supervisado se usa `npm test` si el proyecto lo tiene, y se te avisa antes de aprobar. |
| Aprobar cambios | En modo **Supervisado** (por defecto), la IA propone y nada cambia hasta que pulsas **Aprobar y aplicar**. Se cambia en Ajustes del proyecto → Modo de supervisión. |
| Adjuntar PDF, Word o PowerPoint | Arrástralos al chat: la app extrae su texto para que cualquier IA lo lea (un PDF escaneado no tiene texto: se avisa). |
| Descargar o recuperar un archivo | En Archivos: **Descargar**, y **Versiones** para ver y restaurar una versión anterior (con Git; se puede deshacer). |
| Trabajos de la universidad | Crea el proyecto como **Académico** y completa Ajustes → Datos académicos (curso, requisitos, rúbrica y entregas). |
| Dejar de usar un proyecto | Ajustes → Archivar (reversible) o **Quitar** (borra el historial en la app, **nunca tus archivos**). |

## Buscar clientes y preparar su web demo
1. Clientes, **Buscar clientes**: escribe un rubro y una zona, por ejemplo restaurantes y Ate. Gemini busca negocios en Internet y la app revisa sus webs. Verás lo que se les ve pendiente y una sugerencia, que no es un diagnóstico.
2. **Aprueba** o **descarta** cada negocio. Al aprobar se registran la empresa y la oportunidad.
3. En la oportunidad, **Hacer web demo**: Gemini investiga, Codex elige una de las cuatro plantillas propias y escribe los textos, la app arma la web con los productos, precios y horarios del negocio y audita la seguridad, y Claude revisa al final. Se guarda en una carpeta nueva y no se publica nada. **Ver web** la abre en tu navegador, y debajo aparece cuántos tokens gastó cada IA. Si el negocio ya tiene web, la app lee antes sus textos, contacto, horarios, logo e imágenes para que la demo parta de su información real. **Auditar web** repite la comprobación cuando quieras. **Rehacer web demo** la vuelve a generar y guarda la anterior en la carpeta versiones. Con **Elegir fotos** quitas las que no deben salir, por ejemplo si se leen nombres, sin gastar IA.
4. Si tiene tienda online, extráela con WebCatalog Extractor, exporta la **Carpeta para IA** y, antes de hacer la demo, usa **Importar carpeta** en la oportunidad y elige la carpeta para_ia que se creó. También puedes importar solo el catálogo JSON.

El material del negocio es solo para mostrarle la demo. Para publicarlo necesitas su permiso.

Claves opcionales, en Configuración, **Claves de servicios**:
- **Google Places**, para ver también negocios y calificaciones de Google Maps. En Google Cloud, activa Places API (New), crea una clave limitada a esa API y ponle un tope de consultas. Google pide una cuenta de facturación. La app hace como máximo 300 consultas al mes.
- **Pexels**, para usar fotos con licencia libre. Es gratis y solo se usa si el negocio tiene menos de 3 fotos propias. Sin ella, la web se arma sin fotos de relleno.

Lo que falla en un proyecto se anota en pocas líneas en Memoria, **Lecciones**, y las IA lo leen al empezar el siguiente. Puedes editarlo.

## Trabajo mientras no estás
- **Con la PC encendida:** Agentes IA → **Trabajo nocturno**. Añade objetivos por proyecto y activa el horario (desactivado por defecto). Se detiene por horario, presupuesto, cuota, parada de emergencia o errores repetidos, y deja un informe en Inicio.
- **Con la PC apagada:** abre un objetivo → **Enviar a la nube**. El agente oficial de Claude o Codex trabaja en sus servidores sobre tu repositorio de GitHub y deja el resultado en una rama nueva; al volver, Inicio te avisa y tú decides si lo integras. Requisitos y detalles: [docs/fase-15/PLAN.md](docs/fase-15/PLAN.md).

## Actualizar
```powershell
npm run update
```
Cierra antes la aplicación. El actualizador comprueba que no tengas cambios sin confirmar en el código, muestra las novedades y, si aceptas, hace una copia de la base, descarga la versión nueva (sin mezclar nada), instala las dependencias exactas y compila. Si la base necesita cambios, se aplican solos al abrir, con copia previa automática.

## Copias de seguridad y recuperación
| Acción | Cómo |
|---|---|
| Crear copia | Configuración → Copias de seguridad, o `npm run db:backup` |
| Ver copias | Configuración, o `npm run db:list-backups` |
| Restaurar | Cierra la aplicación y ejecuta `npm run db:restore -- NOMBRE.db` |

- Las copias están en `backups\production` y se verifican al crearse. Antes de restaurar se guarda el estado actual, así que restaurar nunca te hace perder datos. Se conservan las últimas 10 (ajustable).
- **Tras un corte de luz o un reinicio de Windows:** abre la aplicación como siempre. Las tareas seguras que quedaron a medias se reanudan solas; las que podrían haber cambiado algo pasan a «por revisar» en Inicio (Reintentar o Marcar como hecha). Nada que modifique archivos se repite a ciegas.
- **Si algo va mal:** Parada de emergencia, revisa `data\production\logs\server.log` y, si hace falta, restaura la última copia.

## Continuidad entre herramientas
Si trabajas el código de SpookyWorkspace con Claude, Codex o Gemini desde VS Code, todos siguen [AGENTS.md](AGENTS.md) y retoman el trabajo desde [docs/HANDOFF.md](docs/HANDOFF.md).

## Para desarrollo
| Comando | Para qué sirve |
|---|---|
| `npm run dev` | Servidor de desarrollo (base `data\development`), se reinicia al cambiar el código |
| `npm run dev:web` | Recompila la interfaz al guardar |
| `npm start` | Servidor de producción en la terminal (muestra el enlace de sesión) |
| `npm run check` | Tipos de TypeScript + pruebas unitarias e integración |
| `npm run test:e2e` | Compila y prueba la interfaz real con Edge sin ventana; capturas en `tmp\screenshots` |
| `node tools/bench.ts` | Mide el rendimiento real en este PC |

## Carpetas
| Carpeta | Contenido | ¿Va a Git? |
|---|---|---|
| `app/` | Código: `core` (servicios), `server` (API), `web` (interfaz), `workspace` (proyectos e IA), `business` (negocios) | Sí |
| `scripts/` | Lanzador, acceso directo, actualizador e icono | Sí |
| `tests/` | Pruebas automáticas (`e2e/` con navegador) | Sí |
| `docs/` | Documentación y continuidad entre IA | Sí |
| `dist/` | Interfaz compilada (`npm run build`) | No |
| `data/` | Tu base de datos real y registros, separados por entorno | No |
| `backups/` | Copias de seguridad | No |
| `tmp/` | Temporales y capturas de pruebas (se pueden borrar) | No |

## Seguridad en pocas palabras
La aplicación solo es accesible desde tu PC (`127.0.0.1`). Cada arranque genera una clave de sesión nueva que no se escribe en los registros. Los agentes solo tocan las carpetas que tú autorizas y, en modo Supervisado, solo tras tu aprobación. Hay una parada de emergencia. Detalle: [docs/SECURITY.md](docs/SECURITY.md).

## Documentación
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): cómo está construida.
- [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md): diseño, temas y componentes.
- [docs/SECURITY.md](docs/SECURITY.md): medidas y límites de seguridad.
- [docs/COST_CONTROL.md](docs/COST_CONTROL.md): costos y presupuestos.
- [AGENTS.md](AGENTS.md): reglas para Claude, Codex y Gemini.
- [REQUISITOS_MAESTROS.md](REQUISITOS_MAESTROS.md): requisitos originales (no se modifica).
