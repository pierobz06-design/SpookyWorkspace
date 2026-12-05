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

## Tanda 2 (elegida por el usuario el 2026-12-05) — hecha

### 3. Versiones con Git (§31)
- `app/workspace/versions.ts`: historial del archivo (sigue renombres), vista de una versión y restaurar. Git solo en lectura (`log`, `show`); restaurar escribe el archivo y guarda antes una copia en `data\…\versiones` para **Deshacer**. No se permite mientras una IA escribe en el proyecto.
- Interfaz: botón **Versiones** en el visor de Archivos (`VersionsSheet.tsx`). Pruebas: `tests/versions.test.ts` con un repositorio Git real.

### 4. Costo estimado frente a real (§47)
- Migración 14 (`work_logs`) y `app/business/estimates.ts`. Estimado: cotización **aceptada** de la oportunidad vinculada al proyecto. Real: horas registradas × costo por hora de esa cotización + gastos pagados; cobrado y por cobrar. El beneficio real se calcula **sin IGV**. Sin cotización aceptada no se muestra nada (no se inventa).
- Interfaz: Finanzas → **Estimado frente a real**, con **Registrar horas**. Pruebas: `tests/estimates.test.ts`.

### 5. Investigación de negocios (§39)
- `app/business/research.ts`: Negocios → **Investigar una idea** crea un proyecto de investigación (modo autónomo solo en su carpeta) y encarga `informe.md`: criterios de §39, cada hallazgo como HECHO (fuente), ESTIMACIÓN (método) o HIPÓTESIS, riesgos y legalidad, validación barata y fuentes con fecha. Prohibido invertir, registrarse o contactar.
- Búsqueda web: Claude con `--allowedTools WebSearch` **solo en proyectos de investigación** (autorizado por el usuario, D-076). Sin WebFetch ni consola.
- Pruebas reales con Claude: sin el permiso, no buscó y lo declaró (todo como hipótesis, sin inventar). Con el permiso: informe de 16 000 caracteres con 25 fuentes con URL y fecha, 10 hechos, 6 estimaciones y 9 hipótesis (119 s).

### 6. Proyectos académicos (§37)
- Migración 15 (`academic_profiles`, `academic_deliveries`) y `app/workspace/academic.ts`: curso, requisitos del profesor, rúbrica y entregas. La IA recibe reglas fijas (respetar requisitos y versiones, no inventar bibliografía ni resultados, explicar a nivel principiante, evaluar contra la rúbrica). Entregas vencidas o en 3 días → aviso en Inicio.
- Interfaz: Ajustes del proyecto → **Datos académicos**; atajos en el chat: revisar con la rúbrica, explicar para defenderlo, preguntas de práctica y guion de exposición. Pruebas: `tests/academic.test.ts`.

### Resultado
- `npm run check`: 177/177. `npm run test:e2e`: 30/30.

## Tanda 3 (2026-12-05) — hecha

### 7. Prospección de empresas (§42)
- **Buscar empresas** (Negocios → Investigar una idea → «Buscar empresas»): Claude con búsqueda web deja `prospectos.md` con hasta 15 empresas reales (rubro, ciudad, web, fuente, señal observada). Prohibido inventar o anotar datos de personas; el usuario decide a quién registrar. Prueba real: 10 empresas de Miraflores con 23 enlaces de fuente, 0 correos y 0 teléfonos personales; excluyó consultorios con nombre de persona.
- **Analizar web** (Clientes → empresa con web): `app/business/prospect.ts` hace una sola visita a la página pública y anota lo observado (HTTPS, móvil, descripción, reservas, WhatsApp, formularios, tienda, redes, año visible, imágenes sin texto alternativo) y oportunidades por reglas fijas, como nota con fuente y fecha. No guarda correos ni teléfonos. Protección de red: solo direcciones públicas (bloquea 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, IPv6 locales), cada redirección revalidada, 15 s y 2 MB máximo. Prueba real con gob.pe: encontró un fallo de lectura (atributos de `<meta>` en otro orden) que habría dado una oportunidad falsa; corregido y cubierto por prueba.

### 8. Plantillas de soluciones (§46)
- `app/business/templates.ts`: al crear la demo privada se elige web informativa, web con reservas, tienda, sistema interno o automatización. Escribe README (con aviso DEMO PRIVADA), `docs/REQUISITOS.md` (imprescindible, fuera de alcance, arquitectura, pruebas mínimas), `docs/CHECKLIST-ENTREGA.md` (de demo a entrega) y `datos-demo/LEEME.md`. Nunca sobrescribe archivos; no genera código ni instala nada.

### 9. Autooptimización (§23)
- `app/core/optimize.ts`: sugerencias con evidencia real (fallos por IA con su causa y consejo, lentitud, valoraciones «No útil», presupuesto ampliado a menudo, recuerdos propuestos o repetidos, tareas fallidas, espacio libre de la base). Sin muestra suficiente (menos de 5) no concluye nada. Solo el mantenimiento de la base es automático (semanal, sin IA trabajando, con copia previa y auditado); lo demás enlaza a donde lo decide el usuario. Configuración → **Mejoras sugeridas**.

### Resultado
- `npm run check`: 187/187. `npm run test:e2e`: 30/30.

## IA local con Ollama (§14), pedida por el usuario el 2026-12-05 — hecha
- Instalado Ollama 0.40.21 (winget, oficial, MIT; escucha solo en 127.0.0.1) y el modelo **Llama 3.2 3B** (2,0 GB; licencia comunitaria de Meta, permite uso comercial). Sin cuenta: la ventana de bienvenida ofrece una cuenta para modelos en la nube de Ollama, que no se usan.
- Medido en este PC (Ryzen 5 4600G, 14 GB, sin GPU dedicada): 2,6 GB de RAM mientras está cargado (se descarga solo tras 5 min), ~12 tokens/s, 9–14 s por respuesta corta. Con poca RAM libre el PC se vuelve lento (una corrida E2E falló por tiempo mientras el modelo estaba cargado; repetida, 30/30).
- Integración: cuarta IA «IA local» (`AGENT_IDS`), migración 16 (reconstruye `agent_sessions`, `agent_runs`, `agent_quota`, `agent_health` conservando los datos), ejecutor por la API de Ollama con respuesta en vivo, detección de Ollama abierto y del modelo (`agents.localModel`).
- Reglas: solo responde (sin carpeta ni escritura aunque el proyecto sea autónomo); último recurso del modo Auto (nunca adelanta por velocidad); nunca hace trabajo nocturno; el texto de adjuntos se incluye en el mensaje solo desde las carpetas permitidas.
- Prueba real: primero se negó a leer un contrato (el texto no le llegaba por un filtro demasiado estricto y las instrucciones largas lo confundían). Corregido: se incluye el texto y se añade una instrucción de sistema. Ahora responde «S/ 3 200 en dos cuotas de S/ 1 600» con y sin carpeta.
- Calidad: bastante menor que Claude o Codex (español simple, algún error). Sirve como respaldo gratis y sin Internet.
- Pruebas: `tests/localai.test.ts` (4). `npm run check`: 191/191. `npm run test:e2e`: 30/30.
