# Fase 16 — Auditoría final (2026-12-05)

Revisión de lo que pide §60 para esta fase: seguridad, dependencias, permisos, pruebas integrales, rendimiento, limpieza de pruebas, instalación, documentación, funcionalidades, VS Code y suscripciones. Todo lo indicado como «real» se ejecutó en el PC del usuario.

## 1. Seguridad (§53)
- **Revisión del código**: sin `eval` ni `new Function`; sin `innerHTML`/`dangerouslySetInnerHTML`; todos los procesos con `execFile`/`spawn` sin shell, salvo los comandos del proyecto (que escribe el usuario, documentado). El SQL dinámico usa solo nombres internos fijos y marcadores `?`: sin inyección.
- **Rutas del servidor**: la prueba transversal de la Fase 8 cubre automáticamente las rutas nuevas (`/api/cloud*`): todas exigen sesión.
- **Hueco encontrado y corregido (§55)**: dos IA podían escribir a la vez en el mismo proyecto y nadie avisaba si una IA tocaba un archivo que el usuario acababa de editar. Ahora hay **turno por proyecto** y **aviso en el chat y en el Historial** (`app/workspace/editGuard.ts`, 3 pruebas).
- **Permisos de `data\` restringidos** (autorizado por el usuario): antes, todos los usuarios del PC podían leer y «Authenticated Users» modificar; ahora solo tu usuario, SYSTEM y los administradores. Comprobado después: el servidor abierto responde y una copia de seguridad real se crea y verifica.
- Límites conocidos sin cambios: TOCTOU y token en la línea de comandos de Edge (docs/SECURITY.md).

## 2. Dependencias (§54)
| Medición | Resultado |
|---|---|
| Vulnerabilidades (`npm audit`) | **0** |
| Paquetes en total | 121 (52 en producción) |
| Licencias en producción | MIT, ISC, BSD-3-Clause (permisivas) |
| MPL-2.0 | Solo `lightningcss`, herramienta de compilación (no se distribuye) |
| Scripts de instalación | Desactivados (`.npmrc`); el único paquete que tendría uno (`fsevents`) es de macOS y no se instala |
| Desactualizadas | Solo `@types/node` 26: se mantiene la 24 a propósito (la app usa Node 24) |

Dependencias directas: fastify, react, react-dom, zod; en desarrollo: typescript, vite, @vitejs/plugin-react y tipos.

## 3. Permisos y datos (§57)
Base real (`data\production`, leída sin modificarla): **sin proyectos, clientes, negocios ni datos de ejemplo**. Una carpeta autorizada (`C:\SpookyProjects`, se recrea sola al crear un proyecto), auditoría (47 entradas, inmutable) y el registro de la llamada real a Gemini de la prueba de punta a punta. Esquema en la versión 13.

## 4. Pruebas (§58)
| Conjunto | Resultado |
|---|---|
| `npm run check` (tipos + unitarias + integración) | **161/161** |
| `npm run test:e2e` (interfaz real con Edge) | **28/28** |
| Nueva: accesibilidad en las 10 secciones (controles con nombre, un título, idioma) | Correcta |
| Nueva: conflictos con ediciones del usuario y turno por proyecto | Correcta |

Estabilidad: en 5 corridas seguidas, 2 tuvieron un fallo intermitente por esperas de 5 s agotadas con el PC ocupado (nunca el mismo paso). Se subió la espera máxima de las pruebas de interfaz a 10 s; desde entonces, sin fallos.

Solo simulados (no se pueden forzar sin riesgo): cambio real de plan Plus→Free y reinicio real de Windows (la recuperación tras corte sí se prueba matando el proceso).

## 5. Rendimiento (§28) — `node tools/bench.ts`
| Medición | Fase 8 | Fase 16 |
|---|---|---|
| Arranque del servidor | 894 ms | **371 ms** |
| Memoria en reposo | 95 MB | 95 MB |
| Indexación de 1500 archivos (segundo plano) | 7,9 s | 6,9 s |
| Bloqueo máximo durante la indexación | 340 ms | **181 ms** |
| API de Inicio (mediana) | 2,6 ms | 2,3 ms |
| Memoria tras la carga | 137 MB | 138 MB |

## 6. Limpieza de pruebas
Se borraron 104 MB de carpetas temporales de pruebas anteriores en `tmp\tests` (Windows las había dejado bloqueadas). Los datos de pruebas nunca están en `data\`.

## 7. Instalación y documentación (§56, §59)
- **Actualizador asistido** `npm run update` (`scripts/update.ps1`): se detiene si la app está abierta, si hay cambios sin confirmar o commits sin subir; muestra las novedades, pide confirmación, hace copia de la base, descarga solo con avance rápido, instala versiones exactas y compila. Probado en real: los dos casos de parada funcionan.
- **README reescrito** (estaba en «Fase 4»): secciones, IA y suscripciones, desactivar una IA, cambio de plan, instalación, uso diario, proyectos y VS Code, trabajo nocturno y en la nube, actualización, copias y recuperación, continuidad.
- **PWA**: evaluada y descartada (D-071). El acceso directo abre Edge en modo aplicación (ventana propia, sin barra de direcciones), que es lo que aportaría una PWA, sin añadir un service worker ni caché que complicaría las actualizaciones.

## 8. VS Code y suscripciones (comprobación sin gastar cuota)
| Herramienta | Versión | Sesión |
|---|---|---|
| Claude Code | 2.1.337 | Suscripción de Claude |
| Codex CLI | 0.174.0-alpha.17 | Cuenta de ChatGPT |
| Antigravity (Gemini) | 1.5.25 | Cuenta de Google (cuota semanal 99 %) |
| VS Code | 1.149.0 | — |

## 9. Funcionalidades frente a los criterios finales (§61)
**Cumplido:** inicio fácil, interfaz con cuatro temas, proyectos con chat, adjuntos, persistencia, importación, carpetas reales, VS Code, edición real por agentes con aprobación, detección de cambios, ejecución, errores, continuidad, relevo entre IA, memoria validada, CRM real, cotizaciones, propuestas, presentaciones, seguridad, presupuestos, recuperación, cero gastos no autorizados, cero datos de ejemplo.

**Pendiente o parcial** (ninguno bloquea el uso diario; candidatos a la Fase 17):
| § | Qué falta |
|---|---|
| 37 | Proyectos académicos (plantillas y flujo propio) |
| 39 | Investigación de negocios asistida |
| 42 | Búsqueda asistida de empresas (prospección) |
| 35 | Extraer texto de PDF/Word adjuntos para las IA que no los leen |
| 38 | Descargar cualquier archivo desde el árbol de Archivos |
| 31 | Recuperar versiones anteriores con Git desde la app |
| 46 | Plantillas de soluciones para la fábrica de proyectos |
| 47 | Comparar costo estimado frente a real por proyecto |
| 23 | Autooptimización (proponer mejoras a partir de las métricas) |
| 14 | Modelos locales: desaconsejados con 14 GB de RAM |
| 51 | Codex en la nube sin prueba real (falta crear un entorno) |
