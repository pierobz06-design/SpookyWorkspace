# HANDOFF: estado actual

**Actualizado:** 2026-12-25

**Web demos con plantillas propias y primera demo real hecha (Perú Flowers).** Falta que el usuario la vea y diga qué cambiar. Decisiones nuevas: D-104 y D-105.

## Qué cambió
- Plantillas en `app/business/plantillas/` (vitrina, revista, carta, oficio). `webDesign.ts` define y valida la ficha que llena la IA; `webRender.ts` pinta la web con `docs/negocio/negocio.json`. En la demo ninguna IA escribe archivos.
- `replies.ts` pide a `webHooks` la petición corta de cada etapa, guarda la investigación en `docs/FUENTES.md` y arma la web. Sin sesiones ni historial en estas etapas.
- Panel: tokens por IA y total en la oportunidad y en el chat, y botón Ver web.
- Corregidos los tres fallos menores: errores 502 y 503 con su mensaje, contacto que cambia de empresa, seguimiento que se cierra al quitar la próxima acción y partidas de la propuesta que suman el total.

## Demo real
- Empresa y oportunidad «Perú Flowers» en la base de producción. Web en C:\SpookyProjects\Demo Perú Flowers - Página web nueva\sitio\index.html. No se publicó ni se contactó a nadie.
- Tokens (entrada y salida): Gemini 16 854 y 1 762; Codex 16 664 y 508; Claude 32 865 y 732. Total 69 385, sin correcciones.
- Al verla se encontraron dos fallos que la revisión no vio: el botón decía «Ver catálogo» y abría WhatsApp, y un paso hablaba de comprar en la web. El generador ya corrige el botón y las peticiones lo aclaran. El texto del paso se cambió a mano y la web se volvió a armar sin gastar IA.
- El horario sale «Por confirmar»: Gemini encontró uno (en FUENTES.md), pero no está en negocio.json.

## Pruebas
- Tipos y 245 pruebas correctas; 32 de interfaz con Edge. Demo real revisada en el navegador con sus cabeceras: sin fotos rotas ni errores de consola.
- Sin probar con servicios reales: una búsqueda con Gemini, una con Google Places y la descarga de Pexels.

## Por decidir con el usuario
- WebCatalog Extractor (C:\Users\PIERO\WebCatalogExtractor) ya tiene Git y su primer commit. Falta crear el repositorio privado y subirlo: hace falta que el usuario inicie sesión con gh auth login.
- Clave de Google Places: pide una cuenta de facturación y sus condiciones limitan los directorios.
- Ampliar la búsqueda web de Claude fuera de los proyectos de investigación (D-076) y activar la búsqueda en vivo de Codex.

## Siguiente paso exacto
- Recoger lo que el usuario diga de la demo de Perú Flowers y subir el extractor cuando haya sesión de GitHub.
- Siguen abiertos de la Fase 17: envío a Codex Cloud (bloqueado por su CLI), adaptación a Free y aprendizaje con uso real.
