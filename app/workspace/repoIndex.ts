import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { toFtsQuery } from '../core/search.ts';
import { HEAVY_DIRS } from './files.ts';
import type { Project } from './projects.ts';

/**
 * Inteligencia de repositorios (§18–19) sin IA: índice incremental por proyecto con archivos,
 * lenguaje, símbolos (funciones, clases, tipos, rutas) e importaciones, más búsqueda de texto
 * completo en el código. Solo se reprocesa lo que cambió (tamaño + fecha + SHA-1).
 * Se usa para dar a los agentes un mapa compacto del proyecto y ahorrar tokens de exploración.
 * Extracción por expresiones regulares por lenguaje (rápida y sin dependencias); no es un AST completo.
 */

const MAX_FILES = 5000;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_INDEXED_TEXT = 200 * 1024;
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|.*\.min\.(js|css)|.*\.map|\.env(\..*)?|.*\.(pem|key|pfx|p12))$/i;
export const SECRET_NAMES = /(^|\/)(\.env(\..*)?|.*\.(pem|key|pfx|p12)|id_rsa.*|credentials.*\.json|secrets?\..*)$/i;

const LANGS: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.py': 'python', '.java': 'java', '.cs': 'csharp', '.php': 'php', '.go': 'go', '.rs': 'rust',
  '.rb': 'ruby', '.kt': 'kotlin', '.swift': 'swift', '.dart': 'dart', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp',
  '.html': 'html', '.htm': 'html', '.css': 'css', '.scss': 'css', '.vue': 'vue', '.svelte': 'svelte',
  '.json': 'json', '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'toml', '.xml': 'xml', '.sql': 'sql',
  '.md': 'markdown', '.txt': 'text', '.sh': 'shell', '.ps1': 'powershell', '.bat': 'batch',
};

export interface RepoSymbol {
  kind: 'function' | 'class' | 'type' | 'const' | 'route' | 'heading' | 'id';
  name: string;
  line: number;
}

type Rule = [RepoSymbol['kind'], RegExp];
const JS_RULES: Rule[] = [
  ['class', /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/],
  ['function', /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/],
  ['function', /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/],
  ['type', /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/],
  ['const', /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/],
  ['route', /\b(?:app|router|server)\.(?:get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/],
];
const RULES: Record<string, Rule[]> = {
  typescript: JS_RULES,
  javascript: JS_RULES,
  vue: JS_RULES,
  svelte: JS_RULES,
  python: [
    ['class', /^\s*class\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/],
    ['route', /@\w+\.(?:get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/],
  ],
  java: [
    ['class', /^\s*(?:public|private|protected)?\s*(?:abstract\s+|final\s+)?(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:public|private|protected)\s+(?:static\s+)?(?:[\w<>[\],\s]+)\s+([a-zA-Z_]\w*)\s*\([^;]*$/],
    ['route', /@(?:Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:value\s*=\s*)?"([^"]+)"/],
  ],
  csharp: [
    ['class', /^\s*(?:public|internal|private)?\s*(?:static\s+|abstract\s+|sealed\s+|partial\s+)*(?:class|interface|enum|record|struct)\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:public|private|protected|internal)\s+(?:static\s+|async\s+|override\s+|virtual\s+)*[\w<>[\],?\s]+\s+([A-Z]\w*)\s*\(/],
  ],
  php: [
    ['class', /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:public\s+|private\s+|protected\s+)?(?:static\s+)?function\s+([A-Za-z_]\w*)/],
  ],
  go: [
    ['function', /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/],
    ['type', /^type\s+([A-Za-z_]\w*)/],
  ],
  rust: [
    ['function', /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/],
    ['type', /^\s*(?:pub\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/],
  ],
  dart: [
    ['class', /^\s*(?:abstract\s+)?class\s+([A-Za-z_]\w*)/],
  ],
  markdown: [['heading', /^#{1,3}\s+(.+?)\s*#*$/]],
  html: [['id', /\bid=["']([\w-]+)["']/]],
  sql: [['type', /\bCREATE\s+(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([\w.]+)/i]],
};

const IMPORT_RULES: Record<string, RegExp[]> = {
  typescript: [/\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g, /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g],
  python: [/^\s*from\s+([\w.]+)\s+import/gm, /^\s*import\s+([\w.]+)/gm],
  java: [/^\s*import\s+([\w.]+);/gm],
  csharp: [/^\s*using\s+([\w.]+);/gm],
  php: [/\b(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/g, /^\s*use\s+([\w\\]+)/gm],
  go: [/^\s*"([\w./-]+)"$/gm],
  rust: [/^\s*use\s+([\w:]+)/gm],
  css: [/@import\s+(?:url\()?['"]([^'"]+)['"]/g],
  html: [/<script[^>]+src=["']([^"']+)["']/g, /<link[^>]+href=["']([^"']+\.css)["']/g],
};
IMPORT_RULES['javascript'] = IMPORT_RULES['typescript']!;
IMPORT_RULES['vue'] = IMPORT_RULES['typescript']!;
IMPORT_RULES['svelte'] = IMPORT_RULES['typescript']!;

export function extract(lang: string | null, text: string): { symbols: RepoSymbol[]; imports: string[] } {
  const symbols: RepoSymbol[] = [];
  const rules = lang ? (RULES[lang] ?? []) : [];
  if (rules.length) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length && symbols.length < 200; i++) {
      for (const [kind, re] of rules) {
        const m = re.exec(lines[i]!);
        if (m?.[1]) {
          symbols.push({ kind, name: m[1].trim().slice(0, 120), line: i + 1 });
          break;
        }
      }
    }
  }
  const imports = new Set<string>();
  for (const re of lang ? (IMPORT_RULES[lang] ?? []) : []) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) if (m[1] && imports.size < 100) imports.add(m[1]);
  }
  return { symbols, imports: [...imports] };
}

/** Recorre el proyecto saltando dependencias, compilados, binarios grandes y secretos. */
export function walk(root: string): { rel: string; full: string; size: number; mtimeMs: number }[] {
  const out: { rel: string; full: string; size: number; mtimeMs: number }[] = [];
  const stack = [''];
  while (stack.length && out.length < MAX_FILES) {
    const relDir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(root, relDir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue; // nunca se siguen enlaces ni junctions
      if (e.isDirectory()) {
        if (!HEAVY_DIRS.has(e.name) && !e.name.startsWith('.git')) stack.push(rel);
        continue;
      }
      if (!e.isFile() || SKIP_FILES.test(rel)) continue;
      try {
        const st = fs.statSync(path.join(root, rel));
        if (st.size <= MAX_FILE_BYTES) out.push({ rel, full: path.join(root, rel), size: st.size, mtimeMs: Math.trunc(st.mtimeMs) });
      } catch {
        /* archivo eliminado durante el recorrido */
      }
    }
  }
  return out;
}

export interface IndexResult {
  files: number;
  updated: number;
  removed: number;
  unchanged: number;
  ms: number;
  truncated: boolean;
}

type FileEntry = { rel: string; full: string; size: number; mtimeMs: number };
type Known = Map<string, { path: string; size: number; mtime_ms: number; sha1: string }>;

function loadKnown(db: Db, projectId: string): Known {
  return new Map(
    getRows<{ path: string; size: number; mtime_ms: number; sha1: string }>(db, 'SELECT path, size, mtime_ms, sha1 FROM repo_files WHERE project_id = ?', projectId).map((r) => [r.path, r]),
  );
}

/** Lista de archivos a revisar: todo el proyecto o solo las rutas indicadas (vigilante). */
function collect(db: Db, project: Project, known: Known, only?: string[]): FileEntry[] {
  if (!only) return walk(project.path!);
  const files: FileEntry[] = [];
  for (const rel of only) {
    const clean = rel.split('\\').join('/');
    if (clean.split('/').some((p) => HEAVY_DIRS.has(p)) || SKIP_FILES.test(clean)) continue;
    const full = path.join(project.path!, clean);
    try {
      const st = fs.lstatSync(full);
      if (st.isFile() && st.size <= MAX_FILE_BYTES) files.push({ rel: clean, full, size: st.size, mtimeMs: Math.trunc(st.mtimeMs) });
      else if (known.has(clean)) removeFile(db, project.id, clean);
    } catch {
      if (known.has(clean)) removeFile(db, project.id, clean);
    }
  }
  return files;
}

/** Procesa una tanda de archivos en una transacción. Devuelve [actualizados, sin cambios]. */
function processBatch(db: Db, projectId: string, files: FileEntry[], known: Known): [number, number] {
  let updated = 0;
  let unchanged = 0;
  const now = new Date().toISOString();
  transaction(db, () => {
    for (const f of files) {
      const prev = known.get(f.rel);
      known.delete(f.rel);
      if (prev && prev.size === f.size && prev.mtime_ms === f.mtimeMs) {
        unchanged++;
        continue;
      }
      let buf: Buffer;
      try {
        buf = fs.readFileSync(f.full);
      } catch {
        continue;
      }
      const sha1 = createHash('sha1').update(buf).digest('hex');
      if (prev && prev.sha1 === sha1) {
        run(db, 'UPDATE repo_files SET mtime_ms = ?, size = ? WHERE project_id = ? AND path = ?', f.mtimeMs, f.size, projectId, f.rel);
        unchanged++;
        continue;
      }
      const binary = buf.subarray(0, 8000).includes(0);
      const lang = binary ? null : (LANGS[path.extname(f.rel).toLowerCase()] ?? null);
      const text = binary ? '' : buf.toString('utf8');
      const { symbols, imports } = extract(lang, text);
      run(
        db,
        `INSERT INTO repo_files (project_id, path, size, mtime_ms, sha1, lang, lines, symbols, imports, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, sha1 = excluded.sha1, lang = excluded.lang,
           lines = excluded.lines, symbols = excluded.symbols, imports = excluded.imports, indexed_at = excluded.indexed_at`,
        projectId,
        f.rel,
        f.size,
        f.mtimeMs,
        sha1,
        lang,
        binary ? 0 : text.split('\n').length,
        JSON.stringify(symbols),
        JSON.stringify(imports),
        now,
      );
      run(db, 'DELETE FROM repo_fts WHERE project_id = ? AND path = ?', projectId, f.rel);
      // Los archivos con nombre de secreto nunca entran en la búsqueda de contenido.
      if (!binary && !SECRET_NAMES.test(f.rel)) {
        run(db, 'INSERT INTO repo_fts (project_id, path, symbols, content) VALUES (?, ?, ?, ?)', projectId, f.rel, symbols.map((s) => s.name).join(' '), text.slice(0, MAX_INDEXED_TEXT));
      }
      updated++;
    }
  });
  return [updated, unchanged];
}

function emptyResult(): IndexResult {
  return { files: 0, updated: 0, removed: 0, unchanged: 0, ms: 0, truncated: false };
}

/**
 * Indexa (o actualiza) el proyecto de una vez. Úsala para cambios pequeños (vigilante,
 * reindexación incremental); para proyectos grandes, indexProjectAsync no bloquea la app.
 */
export function indexProject(db: Db, project: Project, only?: string[]): IndexResult {
  const t0 = Date.now();
  if (!project.path || !fs.existsSync(project.path)) return emptyResult();
  const known = loadKnown(db, project.id);
  const files = collect(db, project, known, only);
  const [updated, unchanged] = processBatch(db, project.id, files, known);
  let removed = 0;
  if (!only) {
    transaction(db, () => {
      for (const gone of known.keys()) removeFile(db, project.id, gone);
    });
    removed = known.size;
  }
  return { files: files.length, updated, removed, unchanged, ms: Date.now() - t0, truncated: !only && files.length >= MAX_FILES };
}

const BATCH = 20;

/**
 * Igual que indexProject pero por tandas, cediendo el control entre ellas (§28): el servidor y la
 * interfaz siguen respondiendo mientras se indexa un proyecto grande.
 */
export async function indexProjectAsync(db: Db, project: Project, isCancelled: () => boolean = () => false): Promise<IndexResult> {
  const t0 = Date.now();
  if (!project.path || !fs.existsSync(project.path)) return emptyResult();
  const known = loadKnown(db, project.id);
  const files = collect(db, project, known);
  let updated = 0;
  let unchanged = 0;
  for (let i = 0; i < files.length; i += BATCH) {
    if (isCancelled()) return { files: files.length, updated, removed: 0, unchanged, ms: Date.now() - t0, truncated: true };
    const [u, n] = processBatch(db, project.id, files.slice(i, i + BATCH), known);
    updated += u;
    unchanged += n;
    await new Promise((r) => setImmediate(r));
  }
  transaction(db, () => {
    for (const gone of known.keys()) removeFile(db, project.id, gone);
  });
  return { files: files.length, updated, removed: known.size, unchanged, ms: Date.now() - t0, truncated: files.length >= MAX_FILES };
}

function removeFile(db: Db, projectId: string, rel: string): void {
  run(db, 'DELETE FROM repo_files WHERE project_id = ? AND path = ?', projectId, rel);
  run(db, 'DELETE FROM repo_fts WHERE project_id = ? AND path = ?', projectId, rel);
}

export interface IndexStatus {
  files: number;
  lines: number;
  languages: { lang: string; files: number }[];
  indexedAt: string | null;
}

export function indexStatus(db: Db, projectId: string): IndexStatus {
  const row = getRow<{ files: number; lines: number; at: string | null }>(db, 'SELECT count(*) AS files, coalesce(sum(lines), 0) AS lines, max(indexed_at) AS at FROM repo_files WHERE project_id = ?', projectId);
  const languages = getRows<{ lang: string; files: number }>(
    db,
    'SELECT lang, count(*) AS files FROM repo_files WHERE project_id = ? AND lang IS NOT NULL GROUP BY lang ORDER BY files DESC LIMIT 8',
    projectId,
  );
  return { files: row?.files ?? 0, lines: row?.lines ?? 0, languages, indexedAt: row?.at ?? null };
}

export interface CodeHit {
  path: string;
  snippet: string;
  line: number | null;
}

/** Búsqueda en el código del proyecto (sin IA). */
export function searchCode(db: Db, projectId: string, text: string, limit = 30): CodeHit[] {
  const q = toFtsQuery(text);
  if (!q) return [];
  const rows = getRows<{ path: string; snippet: string; content: string }>(
    db,
    `SELECT path, snippet(repo_fts, 3, '«', '»', '…', 16) AS snippet, content FROM repo_fts
      WHERE repo_fts MATCH ? AND project_id = ? ORDER BY rank LIMIT ?`,
    q,
    projectId,
    Math.min(Math.max(1, limit), 100),
  );
  const first = text.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return rows.map((r) => {
    const idx = first ? r.content.toLowerCase().indexOf(first) : -1;
    return { path: r.path, snippet: r.snippet.replace(/\s+/g, ' ').trim(), line: idx >= 0 ? r.content.slice(0, idx).split('\n').length : null };
  });
}

/**
 * Mapa compacto del proyecto para los agentes (§18): estructura, lenguajes y símbolos principales,
 * dentro de un presupuesto de caracteres. Evita que la IA gaste tokens explorando a ciegas.
 */
export function repoMap(db: Db, projectId: string, budgetChars = 6000): string | null {
  const files = getRows<{ path: string; lang: string | null; lines: number; symbols: string; imports: string }>(
    db,
    'SELECT path, lang, lines, symbols, imports FROM repo_files WHERE project_id = ? ORDER BY path',
    projectId,
  );
  if (!files.length) return null;
  const status = indexStatus(db, projectId);
  // Dependencias externas más usadas (importaciones que no son rutas del propio proyecto).
  const deps = new Map<string, number>();
  for (const f of files) {
    for (const imp of JSON.parse(f.imports) as string[]) {
      if (/^[./\\]/.test(imp) || /^https?:/.test(imp)) continue;
      const name = imp.startsWith('@') ? imp.split('/').slice(0, 2).join('/') : imp.split('/')[0]!;
      deps.set(name, (deps.get(name) ?? 0) + 1);
    }
  }
  const topDeps = [...deps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n]) => n);
  const header =
    `${status.files} archivos, ${status.lines} líneas. Lenguajes: ${status.languages.map((l) => `${l.lang} (${l.files})`).join(', ') || '—'}.` +
    (topDeps.length ? `\nDependencias externas usadas: ${topDeps.join(', ')}.` : '');
  // Prioridad: archivos con más símbolos y de código; los de texto plano al final.
  const ranked = files
    .map((f) => ({ ...f, syms: JSON.parse(f.symbols) as RepoSymbol[] }))
    .sort((a, b) => b.syms.length - a.syms.length || a.path.localeCompare(b.path));
  const lines: string[] = [];
  let used = header.length;
  const listed = new Set<string>();
  for (const f of ranked) {
    const names = f.syms.filter((s) => s.kind !== 'heading' && s.kind !== 'id').slice(0, 12).map((s) => (s.kind === 'route' ? `ruta ${s.name}` : s.name));
    const line = `- ${f.path}${f.lines ? ` (${f.lines} l.)` : ''}${names.length ? `: ${names.join(', ')}` : ''}`;
    if (used + line.length > budgetChars) break;
    used += line.length + 1;
    lines.push(line);
    listed.add(f.path);
  }
  const rest = files.length - listed.size;
  lines.sort();
  return `${header}\n${lines.join('\n')}${rest > 0 ? `\n- … y ${rest} archivos más (consulta la carpeta si los necesitas)` : ''}`;
}
