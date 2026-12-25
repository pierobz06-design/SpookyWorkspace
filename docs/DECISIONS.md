# Decisiones

Formato: ID · fecha · decisión · motivo · estado (propuesta / aprobada / rechazada / sustituida).
Solo las **aprobadas** por el usuario son vinculantes.

| ID | Fecha | Decisión | Motivo | Estado |
|---|---|---|---|---|
| D-001 | 2026-12-04 | `AGENTS.md` es la instrucción canónica; `CLAUDE.md` y `GEMINI.md` solo remiten a él | Evitar duplicación y ahorrar tokens (§56, §63) | Aprobada (2026-12-04) |
| D-002 | 2026-12-04 | App web local en 127.0.0.1 abierta con Edge en modo app; sin Electron | RAM libre limitada, controles nativos de Windows (§26, §28, §59) | Aprobada (2026-12-04) |
| D-003 | 2026-12-04 | Node 24 + TypeScript, monolito modular, Fastify, React + Vite | §9; ecosistema ya instalado | Aprobada (2026-12-04) |
| D-004 | 2026-12-04 | SQLite integrado (`node:sqlite`) con WAL, FTS5 y migraciones propias | Cero dependencias nativas; verificado en este PC | Aprobada (2026-12-04) |
| D-005 | 2026-12-04 | IA mediante los CLI oficiales (`claude -p`, `codex exec`, `agy -p`) en el propio PC; nunca leer tokens | Cumplir políticas de los proveedores (§8) | Aprobada (2026-12-04) |
| D-006 | 2026-12-04 | Gemini: transferencia manual asistida hasta confirmar que la invocación automática está permitida | Sin política oficial encontrada | Sustituida por D-027 |
| D-007 | 2026-12-04 | Concurrencia por defecto: 1 agente simultáneo (configurable) | 1,4 GB de RAM libre medidos | Aprobada (2026-12-04) |
| D-008 | 2026-12-04 | Ubicación de proyectos por defecto: `C:\SpookyProjects` | §32 | Aprobada (2026-12-04) |
| D-009 | 2026-12-04 | No usar `tsx`: Node 24 ejecuta TypeScript de forma nativa; código solo con sintaxis borrable | Una dependencia menos (§5) | Aplicada dentro de lo autorizado; revisable |
| D-010 | 2026-12-04 | `.npmrc` con `ignore-scripts=true` y `save-exact=true` | Seguridad de dependencias (§54) | Aplicada dentro de lo autorizado; revisable |
| D-011 | 2026-12-04 | TypeScript 7 (compilador nativo) solo para comprobar tipos | Versión vigente y rápida | Aplicada dentro de lo autorizado; revisable |
| D-012 | 2026-12-04 | Tareas con efectos externos usan `resume_policy='verify'`: tras una interrupción requieren revisión humana | Evitar duplicar mensajes o cotizaciones (§25) | Aplicada dentro de lo autorizado; revisable |
| D-013 | 2026-12-04 | Commits firmados con el correo privado de GitHub (`…@users.noreply.github.com`) configurado solo en este repositorio; el `user.email` global sigue siendo un texto de relleno | Autoría correcta sin publicar el correo personal en un repositorio público | Aplicada al subir al repositorio indicado; revisable |
| D-014 | 2026-12-04 | Repositorio remoto: `github.com/pierobz06-design/SpookyWorkspace` (público), rama `main` | Indicado por el usuario | Aprobada |
| D-015 | 2026-12-04 | Pruebas de interfaz con el Edge instalado mediante CDP y el WebSocket de Node, sin `playwright-core` | Cero dependencias y descargas nuevas | Aplicada dentro de lo autorizado; revisable |
| D-016 | 2026-12-04 | `@types/react` y `@types/react-dom` como dependencias de desarrollo (solo tipos) | Necesarias para comprobar tipos de la interfaz React autorizada | Aplicada dentro de lo autorizado; revisable |
| D-017 | 2026-12-04 | Interfaz servida por el propio Fastify desde `dist/web` (un solo origen), sin servidor de Vite en uso diario | Misma seguridad (cookie, CSP) y menos procesos | Aplicada dentro de lo autorizado; revisable |
| D-018 | 2026-12-04 | Lanzador PowerShell + Edge `--app` con el perfil habitual de Edge; cierre por inactividad (30 min, nunca con tareas en curso) | RAM: no se mantiene un segundo navegador ni el servidor sin uso | Aplicada dentro de lo autorizado; revisable |
| D-019 | 2026-12-04 | Módulos futuros visibles en el menú con texto "En desarrollo · Fase N" y sin controles; se ocultarán en la versión final | §29 | Aplicada dentro de lo autorizado; revisable |
| D-020 | 2026-12-04 | Estética inspirada en macOS/iOS (grises del sistema, acento azul, grupos redondeados, barras translúcidas, títulos grandes, interruptores) dentro de las restricciones del §26 | Pedido del usuario tras revisar la Fase 2 | Aprobada (pedido del usuario) |
| D-021 | 2026-12-04 | Cada mensaje del chat encola una tarea `chat.reply`; sin agentes, espera en la cola (nunca respuestas simuladas) | §10 y §57 | Aplicada dentro de lo autorizado; revisable |
| D-022 | 2026-12-04 | Adjuntos enviados como JSON base64 (≤ 15 MB/archivo, 25 MB/mensaje), guardados en `data/<entorno>/attachments` con SHA-256 | Sin dependencias de multipart | Aplicada dentro de lo autorizado; revisable |
| D-023 | 2026-12-04 | Comandos del proyecto con `cmd /d /s /c`, sin ventana, máx. 4 simultáneos; la salida se decodifica en UTF-8 o, si no lo es, en OEM 850 | Funciona con npm, Vite, Git y los comandos internos de cmd | Aplicada dentro de lo autorizado; revisable |
| D-024 | 2026-12-04 | VS Code se invoca con `Code.exe` + el `cli.js` indicado por el `code.cmd` oficial | Las versiones nuevas guardan cli.js en una subcarpeta que cambia con cada actualización | Aplicada dentro de lo autorizado; revisable |
| D-025 | 2026-12-04 | El lanzador reutiliza la ventana abierta y cierra solo ventanas de Edge de una sesión caducada | Evitar ventanas duplicadas (pedido del usuario) | Aplicada |
| D-026 | 2026-12-04 | Quitar un proyecto nunca borra sus archivos; borrar archivos reales queda fuera de la aplicación | Acciones destructivas solo con autorización expresa (§4) | Aplicada dentro de lo autorizado; revisable |
| D-027 | 2026-12-04 | Gemini en modo automático con el CLI oficial `agy -p` | La sección 6 de https://antigravity.google/terms permite usar el CLI sin modificar en modo headless desde otras interfaces; prohíbe reutilizar sus credenciales (aquí nunca se leen). La página no muestra fecha de revisión | Aplicada con la autorización de la Fase 4; revisable |
| D-028 | 2026-12-04 | Gemini solo puede ejecutar comandos de lectura (lista blanca con la línea completa; tuberías solo hacia cmdlets de formato; sin `& ; > $ { }`). Nunca se usa `--dangerously-skip-permissions` | Mínimo privilegio; reglas por sesión con `--settings`, sin tocar la configuración global del usuario | Aplicada |
| D-029 | 2026-12-04 | Claude con `--restricted` y `--strict-mcp-config`; Codex con sandbox y `approval_policy="never"` | Los agentes no tienen consola libre, navegación web ni conectores del usuario | Aplicada |
| D-030 | 2026-12-04 | Supervisado y Aprendizaje: primero lectura y propuesta (marca `[[PROPUESTA]]`); los cambios se aplican solo tras "Aprobar y aplicar", en la misma sesión del agente | §36: aprobación por etapas | Aplicada |
| D-031 | 2026-12-04 | Una sesión por conversación y por IA (`agent_sessions`): se retoma sin reenviar el historial | Ahorro de tokens (§18) | Aplicada |
| D-032 | 2026-12-04 | Las pruebas automáticas nunca llaman a las IA reales (IA simulada); las pruebas reales se hacen a mano, pequeñas y sobre carpetas temporales | No gastar cuota (§17, §58) | Aplicada |
| D-033 | 2026-12-05 | Selección automática de IA con reglas deterministas (tipo de petición + disponibilidad + rapidez medida); nunca se consulta a una IA para decidir | §10 y §18 | Aplicada (Fase 5 autorizada) |
| D-034 | 2026-12-05 | Relevo automático ante cuota, sesión, instalación, conexión o tiempo agotado; máximo 2 relevos; disyuntor que pausa a la IA hasta que se renueve su cuota (o 30 min) | §12, sin bucles | Aplicada |
| D-035 | 2026-12-05 | Revisión independiente opcional por proyecto: una IA distinta revisa en solo lectura lo que otra aplicó | §11: sin autoaprobación | Aplicada |
| D-036 | 2026-12-05 | Presupuesto preventivo: 60 respuestas de IA al día por defecto (configurable, por proyecto opcional); al llegar al límite las tareas esperan en la cola, no fallan | §52 | Aplicada; revisable |
| D-037 | 2026-12-05 | Modo económico por proyecto: menos razonamiento (`--effort low`, `model_reasoning_effort=low`) e historial de 6 mensajes | §16 | Aplicada |
| D-038 | 2026-12-05 | Índice de repositorios propio (SQLite + FTS5) con extracción por expresiones regulares por lenguaje, incremental por tamaño, fecha y SHA-1; sin dependencias ni IA | §18–19; un AST completo para 20 lenguajes sería sobreingeniería ahora | Aplicada (continuación autorizada) |
| D-039 | 2026-12-05 | El mapa del proyecto (≤ 6000 caracteres; 3000 en modo económico) se entrega solo al empezar una sesión de IA; con la sesión retomada no se reenvía | Ahorro de tokens sin perder contexto | Aplicada |
| D-040 | 2026-12-05 | Nunca se indexan `.env`, claves ni certificados, ni se siguen enlaces o junctions; tampoco se recorren `node_modules` ni compilados | §53 | Aplicada |
| D-041 | 2026-12-05 | Memoria propia (SQLite + FTS5) con ámbito global o por proyecto; lo que escribe el usuario queda validado, lo que propone una IA queda como propuesta; solo lo validado y vigente se entrega a la IA | §20–21: no es reentrenar modelos; el usuario decide | Aplicada (continuación autorizada) |
| D-042 | 2026-12-05 | Los recuerdos de un proyecto nunca se entregan a otro; pasar uno a "general" es una acción explícita con aviso | Aislamiento de datos de clientes (§20) | Aplicada |
| D-043 | 2026-12-05 | Se rechazan recuerdos y habilidades que parezcan contener secretos (claves, tokens, contraseñas escritas) | §20, §53 | Aplicada |
| D-044 | 2026-12-05 | Habilidades: borrador → activa solo con evidencia; editar una habilidad la devuelve a borrador; se aplican por palabras de activación | §22 | Aplicada |
| D-045 | 2026-12-05 | Evaluación con recuentos y medianas reales y valoraciones del usuario ("Útil" / "No útil"), sin puntuaciones ni porcentajes inventados | §24 | Aplicada |
| D-046 | 2026-12-05 | Indexación inicial por tandas de 20 archivos cediendo el control (`indexProjectAsync`); la incremental sigue siendo inmediata | El banco mostró ~6 s de bloqueo en proyectos grandes (§28) | Aplicada (continuación autorizada) |
| D-047 | 2026-12-05 | Validación de seguridad automática sobre TODAS las rutas registradas en el servidor | Evitar que una ruta nueva quede sin protección | Aplicada |
| D-048 | 2026-12-05 | Business Engine en `app/business`; CRM propio en SQLite (empresas, contactos, oportunidades con los 12 estados de §43, actividades), sin CRM externo | §43, datos accesibles sin suscripciones | Aplicada (continuación autorizada) |
| D-049 | 2026-12-05 | Cumplimiento técnico: no se puede pasar a "contactado" o posterior, ni registrar llamadas, reuniones o correos, sin un contacto con consentimiento registrado (con su base) y sin baja; la baja retira el consentimiento y queda en el historial | §45 (preventivo, no solo aviso). No implica declarar cumplimiento legal | Aplicada |
| D-050 | 2026-12-05 | Importes en céntimos enteros y soles (PEN) por defecto; RUC validado (11 dígitos, prefijos 10/15/16/17/20) y único | §47–49, precisión | Aplicada |
| D-051 | 2026-12-05 | Exportación CSV con ";" y BOM (Excel en español) | §43 | Aplicada |
| D-052 | 2026-12-05 | Precios con motor determinista (costo + contingencia + margen); la IA nunca fija precios. Ofrecer bajo el mínimo exige aprobación expresa auditada antes de enviar | §47 | Aplicada |
| D-053 | 2026-12-05 | La propuesta es HTML autocontenido (imprimible a PDF) sin costos internos; no es comprobante de pago | §47, §49 | Aplicada |
| D-054 | 2026-12-05 | La demo privada es un proyecto con carpeta vinculado a la oportunidad, con instrucciones fijas de no publicar ni usar datos personales reales | §46 | Aplicada |
| D-055 | 2026-12-05 | La app no envía mensajes: el usuario envía por sus canales oficiales y registra el envío; integraciones con APIs oficiales solo con autorización futura | §44, §8 | Aplicada |
| D-056 | 2026-12-05 | Sin "primer contacto" en frío: solo se registra envío a contactos con consentimiento previo (prudencia ante la Ley 32323) | §45 | Aplicada |
| D-057 | 2026-12-05 | Política comercial obligatoria (firma, aviso de privacidad, frecuencia, horario, retención, aviso de IA) antes de comunicar o usar IA comercial | §45 | Aplicada |
| D-058 | 2026-12-05 | Borradores comerciales de IA con límites de la cotización y controles deterministas posteriores; escalan al usuario | §44, §47 | Aplicada |
| D-059 | 2026-12-05 | PPTX/DOCX con generador propio (ZIP + OOXML) y PDF/capturas con Edge instalado: sin dependencias nuevas | §48, §54 | Aplicada |
| D-060 | 2026-12-05 | El paquete de reunión se guarda en la carpeta de la demo; la preparación privada (mínimo, estrategia) va en un archivo aparte marcado «NO COMPARTIR» y nunca en la presentación | §47, §48 | Aplicada |
| D-061 | 2026-12-05 | Lo que no está en el README de la demo se presenta como «propuesta futura» | §48 (no inventar ventajas) | Aplicada |
| D-062 | 2026-12-05 | Cotización aceptada → cobro pendiente; solo es ingreso al marcarlo cobrado | §49 | Aplicada |
| D-063 | 2026-12-05 | Totales separados por moneda, sin conversión automática | §49 (no inventar datos) | Aplicada |
| D-064 | 2026-12-05 | Costo de IA: se muestra el uso y el equivalente de API como estimación; el gasto real son las suscripciones, registradas como recurrentes | §49, §52 | Aplicada |
| D-065 | 2026-12-05 | Autonomía nocturna desactivada por defecto; usa el chat del proyecto y su modo de supervisión (sin un canal paralelo con más permisos) | §50, §36 | Aplicada |
| D-066 | 2026-12-05 | Paradas automáticas: horario, emergencia, presupuesto, cuota, máximo por noche y dos errores seguidos (pausa con motivo) | §50, §52 | Aplicada |
| D-067 | 2026-12-05 | Aprobada por el usuario (Paso 1): trabajo con la PC apagada mediante los agentes en la nube oficiales de cada proveedor y GitHub privado; sin VPS ni APIs de pago por ahora | §51, §8 | Aplicada (Paso 1) |
| D-068 | 2026-12-05 | «Enviar a la nube» es una acción manual por objetivo (no programada): cada envío saca código al proveedor y consume cuota | §51, §52 | Aplicada |
| D-069 | 2026-12-05 | La app solo lee GitHub (`git ls-remote`) para detectar resultados; nunca hace push, merge ni aplica cambios en la carpeta local. El PR lo abre el usuario | Decisión humana, §38 | Aplicada |
| D-070 | 2026-12-05 | Turno por proyecto (una IA con escritura a la vez) y aviso si una IA modifica archivos editados por el usuario en las últimas 2 h; nunca se deshace nada automáticamente | §55 | Aplicada |
| D-071 | 2026-12-05 | Sin PWA: el acceso directo con Edge en modo aplicación ya da ventana propia; un service worker añadiría caché y complicaría las actualizaciones | §59, bajo consumo | Aplicada |
| D-072 | 2026-12-05 | Actualizador asistido solo con avance rápido de Git, copia previa de la base y parada ante cambios locales o app abierta | §59, §55 | Aplicada |
| D-073 | 2026-12-05 | Nunca pantalla vacía: el servidor revalida su caché de la interfaz por fecha y tamaño; si falta el archivo de una sección, la ventana se recarga una vez; cualquier fallo de una sección muestra un aviso con «Recargar». Causa real: la interfaz se recompiló con la app abierta y el servidor seguía entregando el index.html viejo | §28, §26 | Aplicada |
| D-074 | 2026-12-05 | Extracción de texto propia (DOCX, PPTX y PDF con ToUnicode), sin dependencias ni OCR; si no hay texto fiable se avisa en lugar de inventar | §35, §54 | Aplicada |
| D-075 | 2026-12-05 | Descarga de archivos del proyecto siempre como adjunto, en caja de arena y por el guardián de rutas | §38, §53 | Aplicada |
| D-076 | 2026-12-05 | Búsqueda web (WebSearch) para Claude SOLO en proyectos de investigación, autorizada por el usuario; WebFetch y consola siguen bloqueados | §39, §53 | Aplicada |
| D-077 | 2026-12-05 | Costo real = horas registradas × costo por hora de la cotización + gastos pagados; el beneficio real se calcula sin IGV | §47, §49 | Aplicada |
| D-078 | 2026-12-05 | Restaurar una versión escribe el archivo (Git solo en lectura) y guarda antes una copia de lo actual para deshacer | §31, §55 | Aplicada |
| D-079 | 2026-12-05 | Datos académicos en tablas propias (migración 15) y reglas fijas para la IA en proyectos académicos | §37 | Aplicada |
| D-080 | 2026-12-05 | Análisis web de una sola visita, solo a direcciones públicas (cada redirección revalidada), sin guardar datos de contacto | §42, §53 | Aplicada |
| D-081 | 2026-12-05 | Las plantillas de soluciones escriben documentos de trabajo, no código, y nunca sobrescriben | §46 | Aplicada |
| D-082 | 2026-12-05 | Autooptimización: solo el mantenimiento de la base es automático (semanal, con copia previa); todo lo demás es sugerencia con evidencia | §23 | Aplicada |
| D-083 | 2026-12-05 | IA local con Ollama y Llama 3.2 3B (licencia con uso comercial), autorizado por el usuario: solo responde, último recurso del modo Auto y fuera del trabajo nocturno | §14, §52 | Aplicada |
| D-084 | 2026-12-06 | Cierre de la Fase 17 aprobado por el usuario. Los límites de Codex Cloud, Free y aprendizaje quedan en la revisión de aceptación | §51, §60–61 | Aplicada |
| D-085 | 2026-12-24 | Fase 18: en modo Auto las IA trabajan en equipo. Claude planifica lo grande o delicado, Codex ejecuta, Gemini revisa (Claude revisa lo delicado); máximo 2 correcciones; una sola aprobación del usuario en Supervisado | §10, §11, §16 | Aprobada (2026-12-24) |
| D-086 | 2026-12-24 | Auto es la opción predeterminada del chat. La IA local queda fuera de código, planes y revisiones | §14, D-083 | Aprobada (2026-12-24) |
| D-087 | 2026-12-24 | No se cambia Ollama por DeepSeek: por Internet es un pago aparte y saca datos; en este equipo un modelo mayor no reemplaza a las IA de suscripción | §14, §52 | Aprobada (2026-12-24) |
| D-088 | 2026-12-24 | La app ejecuta las pruebas del proyecto sin IA: el comando guardado por el usuario o, solo en Supervisado y anunciado antes de aprobar, `npm test`. Si el script cambia durante el trabajo, no se ejecuta | §53, §58 | Aplicada; revisable |
| D-089 | 2026-12-24 | El trabajo nocturno sigue con una sola IA, para respetar horario y límite de ejecuciones | §50 | Aplicada; revisable |
| D-090 | 2026-12-24 | Lo mediano con pruebas nuevas y correctas no pasa por otra revisión: en la comparación real costaba más tiempo y tokens sin mejorar el resultado | §11, §18, D-085 | Aplicada (paso 5 aprobado: si no mejora, reducir) |
| D-091 | 2026-12-24 | La información reciente la busca Gemini. El límite de D-076 (Claude con búsqueda solo en investigación) se mantiene | §39, §53, D-076 | Aplicada |
| D-092 | 2026-12-24 | Se quita la IA local (Ollama) de la app y del equipo. Las preguntas sencillas las responde Gemini y, si no está disponible, la más rápida de las otras. Sustituye a D-083, D-087 y la parte de IA local de D-086 | §14 | Aplicada |
| D-093 | 2026-12-24 | Al abrir la app se recupera todo lo que un cierre dejó a medias: las tareas vuelven a la cola y las respuestas a medias se marcan como interrumpidas | §25, §55 | Aplicada |
| D-094 | 2026-12-24 | Los estados de una cotización siguen un orden fijo: borrador, aprobada, enviada y aceptada o rechazada. Una enviada o cerrada no vuelve atrás | §47 | Aplicada |
| D-095 | 2026-12-24 | Reparto: una sola IA por defecto. Plan aparte y revisión de otra solo en lo delicado (seguridad, pagos, datos), en las webs para clientes o si el usuario activa la revisión en el proyecto. Sustituye a D-090 y al reparto por tamaño de D-085 | §11, §16 | Aplicada (pedido del usuario) |
| D-096 | 2026-12-24 | Google Places solo con su API oficial y la clave del usuario. De Google se guarda únicamente el identificador del lugar, porque sus condiciones no permiten copiar nombres, direcciones ni reseñas. Tope de 300 consultas al mes en la app | §42, §52 | Aplicada |
| D-097 | 2026-12-24 | Las claves de servicios van en data/<entorno>/claves.json, fuera de la base y de Git. La interfaz solo sabe si están puestas | §53 | Aplicada |
| D-098 | 2026-12-24 | Fotos de las demos solo de Pexels. Unsplash queda fuera: su API obliga a enlazar las fotos desde sus servidores y no permite uso automatizado. Sin clave se usan ilustraciones SVG propias | §46 | Aplicada |
| D-099 | 2026-12-24 | Web demo: Gemini investiga, Codex construye, la app audita la seguridad sin IA y Claude revisa al final. Trabaja en modo Autónomo solo en la carpeta nueva de la demo y no publica nada | §46, §53 | Aplicada (pedido del usuario) |
| D-100 | 2026-12-24 | Lecciones en un archivo de texto de 15 líneas como máximo, sin nombres de clientes ni secretos, que se lee al empezar un proyecto de software | §18, §21 | Aplicada (pedido del usuario) |
| D-101 | 2026-12-24 | Para rehacer webs mal hechas, la app lee la web actual del negocio (textos, servicios, contacto, horarios, logo e imágenes) antes de la demo. Respeta robots.txt, hace una petición por segundo o más lento y lee 8 páginas y 10 imágenes como máximo. El material queda en docs/negocio de la demo privada | §42, §46 | Aplicada (pedido del usuario) |
| D-102 | 2026-12-24 | WebCatalog Extractor sigue como programa aparte: la app importa el JSON que exporta y nunca lo ejecuta, así que no se modifica | §53 | Aplicada |
| D-103 | 2026-12-24 | El material de cada negocio va en un formato fijo que leen bien las IA: negocio.json, textos.md, imagenes.json e imagenes/. Lo generan la app y WebCatalog Extractor (opción «Carpeta para IA»), y la app importa esa carpeta. PDF y Excel quedan para el cliente. Completa a D-102: el extractor sigue aparte y la app no lo ejecuta | §42, §46 | Aplicada (aprobada por el usuario) |
| D-104 | 2026-12-25 | Las web demos usan cuatro plantillas propias (vitrina, revista, carta y oficio). La IA solo elige una y escribe colores, textos y secciones en una ficha; la app pinta productos, precios, horarios y contacto desde negocio.json. Sustituye la parte de D-099 en que Codex construía la web y las ilustraciones de D-098 | §46, §52 | Aplicada (pedido del usuario) |
| D-105 | 2026-12-25 | En una web demo ninguna IA escribe archivos y cada una recibe solo lo que necesita, sin sesión ni historial. El panel muestra los tokens de cada IA y el total de la demo | §16, §52, §53 | Aplicada (pedido del usuario) |
