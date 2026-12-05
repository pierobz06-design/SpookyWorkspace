# Fase 15 — Paso 1: «Enviar a la nube» (aprobado por el usuario el 2026-12-05)

**Objetivo (§51):** que un objetivo nocturno avance con la PC apagada usando los agentes oficiales en la nube de cada proveedor, sin servidor propio, sin API de pago y sin cuentas nuevas.

## Verificación de los proveedores (2026-12-05)
- **Claude Code** 2.1.337 instalado: `claude --cloud "<descripción>"` crea una sesión en la nube (`--remote` ya no se usa). Documentación oficial: disponible en los planes Pro, Max, Ultra y Team; «cuenta para los límites de uso del plan y no hay cargo aparte por la máquina en la nube». La nube clona **el remoto de GitHub del directorio actual en la rama actual**, no la copia local (hay que subir los commits). Repositorios privados: con la app de GitHub de Claude o `/web-setup`. La documentación no dice qué imprime el comando al crear la sesión ni ofrece consultar su estado desde el CLI.
- **Codex CLI** 0.174 instalado: `codex cloud exec --env <ID> --branch <rama> "<objetivo>"` (experimental) y `codex cloud list --json` (id, url, status…). Documentación oficial: las tareas en la nube comparten el límite del plan de ChatGPT y pueden gastar más que el uso local. Necesita conectar GitHub y crear un **entorno** en Codex. El PR lo abre el usuario.
- Ninguno de los dos prohíbe lanzar las sesiones desde su CLI oficial. Gemini (Antigravity) no tiene agente en la nube: no se ofrece.

## Diseño
- `app/workspace/cloud.ts` + migración 13 (`cloud_runs`). Rutas: `GET /api/cloud`, `POST /api/cloud/readiness`, `POST /api/cloud/runs`, `POST /api/cloud/runs/:id/check`, `POST /api/cloud/runs/:id/reviewed`.
- **Acción del usuario**: en Agentes IA → Trabajo nocturno → un objetivo → «Enviar a la nube». No se lanza sola de forma programada: cada envío saca código hacia el proveedor y gasta cuota.
- **Comprobación previa (solo lectura)**: CLI instalado, carpeta con Git, remoto `origin` en GitHub, rama actual subida, sin parada de emergencia. Avisos: commits sin subir o cambios sin confirmar (no llegan a la nube).
- **Reglas fijas** antes del objetivo: rama nueva, nunca merge ni cambios en la rama principal, sin PR salvo que se pida, no publicar ni desplegar ni pagar ni enviar, sin secretos, detenerse ante decisiones y terminar con un resumen.
- **Resultados**: el servidor compara las ramas de GitHub (`git ls-remote`) con las que había al enviar, cada 15 minutos y con «Comprobar ahora». En Codex, además, se lee el estado de su tarea. Se muestran el enlace a la sesión y «Ver cambios» (comparación en GitHub, desde donde el usuario puede abrir un PR). Aviso en Inicio hasta «Marcar revisado».
- **La app nunca** hace push, commit, merge, checkout ni aplica cambios en la carpeta local. Git no pide credenciales en pantalla (`GIT_TERMINAL_PROMPT=0`).
- Las pruebas automáticas usan un ejecutor simulado: nunca llaman a GitHub ni a la nube (D-032).

## Pruebas
- `tests/cloud.test.ts` (4): lectura de remotos y salidas, comprobación previa, envío a Claude y detección de la rama, Codex con entorno y estado, fallo sin sesión. E2E: la hoja «Enviar a la nube» explica lo que falta y no deja enviar.
- `npm run check`: 158/158. `npm run test:e2e`: 27/27.
- **Prueba real con Claude (2026-12-05, autorizada por el usuario)** sobre una copia del repositorio público SpookyWorkspace, con un objetivo de solo lectura:
  1. Lanzado en segundo plano, `claude --cloud` responde «--cloud requires an interactive terminal» y no crea nada. Por eso la app lo abre en una **ventana de consola visible** (`Start-Process`; los datos pasan por variables de entorno, sin inyección posible).
  2. En la ventana, la primera vez en una carpeta: elegir colores, avisos de seguridad y «¿Confías en esta carpeta?». Tras aceptar, la ventana se cierra sola y **la sesión apareció en claude.ai/code** (confirmado por el usuario).
  3. El CLI interactivo no devuelve a la app el enlace de la sesión: se enlaza a claude.ai/code y el resultado se detecta por las ramas nuevas en GitHub.
- Codex en la nube: sin prueba real (necesita que el usuario cree un entorno en chatgpt.com/codex).

## Requisitos para usarlo (los hace el usuario)
1. Cada proyecto en un repositorio **privado** de GitHub, con la rama subida.
2. Claude: conectar GitHub en claude.ai/code (app de GitHub de Claude) para repositorios privados.
3. Codex: conectar GitHub y crear un entorno en chatgpt.com/codex; copiar su identificador en la hoja «Enviar a la nube».
