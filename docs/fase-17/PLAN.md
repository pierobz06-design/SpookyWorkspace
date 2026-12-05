# Fase 17 — Expansión (empieza el 2026-12-05)

Solo lo que el usuario elige de la lista de huecos de la auditoría (docs/fase-16/AUDITORIA.md §9). Primera tanda, recomendada por su uso diario:

## 1. Leer PDF, Word y PowerPoint adjuntos (§35) — hecho
- `app/core/docs/extract.ts`, sin dependencias nuevas:
  - **Word (.docx)**: párrafos, tabulaciones, saltos y notas al pie. Lector ZIP por índice central (sirve también para archivos con descriptores de datos, como los de Google Docs).
  - **PowerPoint (.pptx)**: texto por diapositiva y notas del orador.
  - **PDF**: objetos (incluidos los flujos de objetos de PDF 1.5+), árbol de páginas, fuentes por página y tablas **ToUnicode**. Así se leen bien los PDF de Word, Chrome y Edge, con tildes y eñes.
  - Sin texto recuperable (escaneado, cifrado o fuentes sin tabla): se explica con un aviso, nunca se entrega texto basura. No hay OCR.
- Al responder, cada adjunto compatible deja su texto en `<adjunto>.txt` (una sola vez) y la IA recibe esa ruta («Texto extraído, léelo en lugar del original») o el aviso.
- Límites: 30 MB por archivo, 200 000 caracteres de texto; se pierden tablas complejas, imágenes y formato.

## 2. Descargar cualquier archivo desde Archivos (§38) — hecho
- Ruta `GET /api/projects/:id/download?path=`: guardián de rutas del proyecto, solo archivos, siempre como descarga (`attachment`) y con CSP `sandbox`.
- Botón **Descargar** en el visor de Archivos (también para archivos que no se pueden mostrar).

## Pruebas
- `tests/extract.test.ts` (4) con **archivos reales** en `tests/fixtures/docs/` (DOCX y PDF hechos con Microsoft Word; PDF hecho con Edge), PDF sin texto, archivo dañado, texto entregado a la IA y descarga (cabeceras, carpeta, fuera del proyecto, sin sesión).
- E2E: el botón «Descargar» entrega el archivo tal cual.
- **Prueba real con Codex**: leyó un PDF adjunto de Word y respondió «El cliente pagará S/ 3 200 en dos cuotas» (23 s).
- `npm run check`: 166/166. `npm run test:e2e`: 29/29.

## Siguientes candidatos (a elegir por el usuario)
Proyectos académicos (§37) · investigación de negocios (§39) · búsqueda asistida de empresas (§42) · recuperar versiones con Git (§31) · plantillas de soluciones (§46) · costo estimado frente a real (§47) · autooptimización (§23).
