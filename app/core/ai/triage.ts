/**
 * Clasificación de peticiones con reglas fijas (sin gastar IA): qué tipo de trabajo es,
 * qué tamaño tiene y si toca algo delicado. De aquí sale cuántas IA participan.
 */

export type RequestKind = 'code' | 'research' | 'question';
export type WorkSize = 'small' | 'medium' | 'large';

export interface Work {
  kind: RequestKind;
  size: WorkSize;
  /** Acceso, pagos, datos o seguridad: siempre con plan y revisión. */
  sensitive: boolean;
}

const ACTION =
  /\b(agreg|anad|crea(?!tiv)|cree\b|implement|programa|corrig|correg|arregl|refactoriz|depur|modific|cambi|actualiz|mejora|quit[ae]|elimin|borra|reemplaz|renombr|mueve|mover|pon(?:er|me|le|lo|la|ga)?\b|haz\b|hazme|hacer\b|haga|construy|desarroll|disen|integra|conecta|configur|instala|compila|optimiz|migra|termina(?:r|me)?\b|convierte|convertir|anima(?:r|cion)\b|escrib|necesito|quiero)\w*/g;
const PROBLEM = /\b(no (?:me )?(?:funciona|carga|abre|aparece|guarda|responde)|fall[ao]n?|error(?:es)?|bugs?|se (?:rompe|cae|cuelga))\b/;
const CODE_NOUN =
  /\b(codigo|funcion(?:es)?|componentes?|endpoints?|api|html|css|javascript|typescript|python|java|react|bugs?|error(?:es)?|tests?|pruebas?|scripts?|base de datos|sql|archivos?|botones|boton|paginas?|menu|formularios?|carrito|login|pantallas?|catalogo|estilos?|web|app|aplicacion|modulos?|servidor)\b/;
const DOCUMENT = /\b(informe|ensayo|documento|bibliografia|presentacion|resumen|monografia|tesis)\b/;
const RESEARCH =
  /\b(investiga|compara|analiza|resume|resumen|informe|documento|ensayo|bibliografia|fuentes|mercado|competencia|explica|rubrica|presentacion|propuesta|estrategia|monografia|tesis)\b/;
const ASKS = /^(?:hola\W*)?(?:¿|(?:que|como|cual(?:es)?|por que|para que|cuando|donde|quien(?:es)?|cuant\w+|explica\w*|dime|describe)\b)/;
const POLITE = /^(?:hola\W*)?\W*(?:me )?(?:puedes|podrias|puede|ayudas|ayudame)\b/;

const SENSITIVE =
  /\b(login|inicio de sesion|iniciar sesion|sesion(?:es)?|contrasen\w*|password|autentic\w*|autoriz\w*|permisos?|pagos?|tarjetas?|checkout|pasarela|base de datos|migraci\w*|sql|seguridad|(?<!palabras? )claves?|cuentas? de usuario|bloqueo de cuentas?|cifr\w*|encript\w*|scrypt|bcrypt|tokens?|datos personales|facturaci\w*)\b/g;
const VISUAL = /\b(boton|color(?:es)?|texto|titulo|icono|fuente|margen|tamano|estilos?|logo|imagen)\b/;
const LARGE =
  /\b(desde cero|(?<!\b(?:para|de|del|en|al|a)(?: (?:una?|la|el|mi|tu))? )(?:sistema|plataforma|tienda)|aplicacion completa|app completa|(?:pagina|sitio|proyecto) (?:web )?complet[ao]|arquitectura|dashboard|panel de administracion|refactoriza todo|todo el proyecto)\b/;
const MEDIUM = /\b(modulos?|componentes?|formularios?|endpoints?|api|funcion(?:es)?|paginas?|pantallas?|integra\w*|refactoriz\w*|carrito|catalogo|buscador|filtros?|valida\w*)\b/;
const IMPORTANT = /\b(importante|tesis|monografia|entrega final|informe final|trabajo final|sustent\w+|exponer|exposicion)\b/;

const RECENT =
  /\b((?:ultim[ao]s?|nuev[ao]s?|mas recientes?) (?:versi|noticia|novedad|modelo|precio|dato|estadistica|tendencia|estudio|lanzamiento|ley(?:es)?\b)\w*|(?:version|datos?|informacion|noticias?|precios?|estudios?|modelos?) (?:estable )?(?:mas )?(?:recientes?|actual(?:es|izad[ao]s?)?|vigentes?)|noticias|tipo de cambio|a dia de hoy|actualmente|(?:en|por) (?:internet|la web|google)|este (?:ano|mes)|esta semana|hoy en dia|vigente)\b/;

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function actions(text: string): Set<string> {
  return new Set([...text.matchAll(ACTION)].map((m) => m[1]!.slice(0, 5)));
}

/** La respuesta depende de datos recientes o pide buscar en Internet. */
export function needsWeb(content: string): boolean {
  return RECENT.test(normalize(content));
}

export function classifyRequest(content: string, projectKind: string, hasFolder: boolean): RequestKind {
  const t = normalize(content);
  const software = projectKind === 'software';
  const question = t.lastIndexOf('?');
  const rest = question >= 0 ? t.slice(question + 1) : '';
  // «¿Qué hace esto? Luego agrega…» y «¿Puedes agregar…?» son encargos, no preguntas.
  const asks = ASKS.test(t) && !POLITE.test(t) && actions(rest).size === 0;
  if (hasFolder && !asks) {
    const work = actions(t).size > 0 || PROBLEM.test(t);
    if (work && (CODE_NOUN.test(t) || (software && !DOCUMENT.test(t)))) return 'code';
    if (software && t.length > 280 && !RESEARCH.test(t)) return 'code';
  }
  if (projectKind === 'research' || projectKind === 'document' || projectKind === 'academic') return 'research';
  if (RESEARCH.test(t) && !(asks && software && hasFolder)) return 'research';
  return 'question';
}

export function assessWork(content: string, projectKind: string, hasFolder: boolean): Work {
  const kind = classifyRequest(content, projectKind, hasFolder);
  const t = normalize(content);
  if (kind === 'question') return { kind, size: 'small', sensitive: false };
  if (kind === 'research') return { kind, size: IMPORTANT.test(t) || t.length > 1200 ? 'large' : 'small', sensitive: false };

  const listed = content.split('\n').filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(l)).length;
  const verbs = actions(t).size;
  let size: WorkSize = 'small';
  if (LARGE.test(t) || t.length > 1200 || listed >= 7 || verbs >= 5) size = 'large';
  else if (MEDIUM.test(t) || t.length > 240 || listed >= 2 || verbs >= 2) size = 'medium';

  const risky = new Set([...t.matchAll(SENSITIVE)].map((m) => m[1]!));
  // Un botón o un color de la pantalla de acceso no cambia la seguridad: basta con revisarlo.
  const cosmetic = VISUAL.test(t) && t.length < 120 && [...risky].every((w) => /^(login|sesion|sesiones|inicio de sesion|iniciar sesion)$/.test(w));
  if (risky.size && cosmetic) return { kind, size: size === 'small' ? 'medium' : size, sensitive: false };
  return { kind, size, sensitive: risky.size > 0 };
}
