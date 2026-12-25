# HANDOFF: estado actual

**Actualizado:** 2026-12-24

**Pasos 2 a 4 del plan hechos: buscador de clientes, web demo por negocio aprobado y archivo de lecciones. También cambió el reparto: una sola IA por defecto.** Falta que el usuario los valide con uso real. Decisiones nuevas: D-095 a D-103.

## Qué cambió
- Buscador (`app/business/finder.ts`, `places.ts`, rutas en `app/server/routes/finder.ts`, vista `clients/Finder.tsx`). Google Places queda listo para la clave del usuario; sin ella busca solo Gemini.
- Web demo (`webDemo.ts`, `photos.ts`, `webAudit.ts`): Gemini investiga, Codex construye, la app audita y Claude revisa. Botones Hacer web demo y Auditar web en la oportunidad.
- Material del negocio (`siteInfo.ts`): antes de la demo se lee su web actual, o se importa la carpeta para IA de WebCatalog Extractor (formato en `businessFolder.ts`). El extractor está en C:\Users\PIERO\WebCatalogExtractor, sin Git. D-101 a D-103.
- Lecciones (`app/workspace/lessons.ts`, pestaña en Memoria) y claves de servicios (`app/core/keys.ts`, sección en Configuración).
- Reparto (`team.ts`, `replies.ts`): plan y revisión de otra IA solo en lo delicado, en las webs para clientes o con la revisión activada en el proyecto.
- Migración 20. `prospect.ts` distingue un certificado no válido de una web que no abre.

## Pruebas
- Tipos y 237 pruebas correctas; 32 de interfaz con Edge. IA, Google y Pexels simulados: no se gastó cuota.
- La auditoría de dependencias se probó con npm real. La lectura de webs, con dos negocios reales, y la importación, con una carpeta real de 37 productos.
- Sin probar con servicios reales: una búsqueda con Gemini, una con Google Places, la descarga de Pexels y una web demo completa.

## Fallos menores conocidos, sin tocar
- Los avisos de error 502 y 503 de la app salen como «Error interno», por ejemplo cuando no se puede abrir la web de una empresa (`app/server/app.ts`, manejador de errores).
- Al editar un contacto no se puede cambiar de empresa. Al quitar la próxima acción de una oportunidad, su seguimiento sigue pendiente.
- En la propuesta, la suma de las partidas puede diferir del total en céntimos por el redondeo.

## Por decidir con el usuario
- Clave de Google Places: pide una cuenta de facturación. Las condiciones de Google también limitan usar sus datos en servicios de listados o directorios; conviene que las lea antes de activarla.
- Ampliar la búsqueda web de Claude fuera de los proyectos de investigación (D-076) y activar la búsqueda en vivo de Codex.

## Siguiente paso exacto
- Reiniciar SpookyWorkspace: al abrir hace una copia de la base y aplica las migraciones que falten. Después, una búsqueda real en Clientes y una web demo de un negocio aprobado.
- Siguen abiertos de la Fase 17: envío a Codex Cloud (bloqueado por su CLI), adaptación a Free y aprendizaje con uso real.
