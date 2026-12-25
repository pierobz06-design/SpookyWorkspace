import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../core/config.ts';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { indexEntity, removeEntity } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { addRoot, revokeRoot, rootRejectionReason } from '../core/security/authorizedRoots.ts';
import { assertSafeSyntax, isWithin, PathAccessError, PathGuard } from '../core/security/pathGuard.ts';
import { getSetting } from '../core/settings.ts';
import { addEvent } from './events.ts';

/**
 * Proyectos reales (§31–32): solo los que crea o importa el usuario. Nunca hay proyectos de ejemplo.
 * Un proyecto puede tener carpeta (creada en la ubicación autorizada o importada) o ser solo
 * conversación/investigación, sin carpeta. Quitar un proyecto NUNCA borra sus archivos.
 */

export const PROJECT_KINDS = ['software', 'academic', 'research', 'document', 'general'] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];
export const SUPERVISION_MODES = ['conversation', 'learning', 'supervised', 'autonomous', 'audit'] as const;
export type SupervisionMode = (typeof SUPERVISION_MODES)[number];

export interface Project {
  id: string;
  name: string;
  kind: ProjectKind;
  description: string;
  instructions: string;
  path: string | null;
  origin: 'created' | 'imported' | 'none';
  supervisionMode: SupervisionMode;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  /** La carpeta existe ahora mismo en el disco (null si el proyecto no tiene carpeta). */
  folderExists: boolean | null;
  options: ProjectOptions;
}

/** Opciones de orquestación por proyecto (Fase 5). */
export interface ProjectOptions {
  /** Otra IA revisa en solo lectura los cambios aplicados (§11: sin autoaprobación). */
  collabReview: boolean;
  /** Menos razonamiento e historial más corto para ahorrar cuota (§16). */
  economy: boolean;
  /** En modo Auto, las IA se reparten el trabajo: planificar, hacer, probar y revisar. */
  team: boolean;
}

const DEFAULT_OPTIONS: ProjectOptions = { collabReview: false, economy: false, team: true };

export class ProjectError extends Error {
  override name = 'ProjectError';
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

interface ProjectRow {
  id: string;
  name: string;
  kind: ProjectKind;
  description: string;
  instructions: string;
  path: string | null;
  origin: Project['origin'];
  supervision_mode: SupervisionMode;
  status: Project['status'];
  created_at: string;
  updated_at: string;
  last_opened_at: string | null;
  options: string | null;
}

function parseOptions(raw: string | null): ProjectOptions {
  try {
    const o = JSON.parse(raw ?? '{}') as Partial<ProjectOptions>;
    return { collabReview: o.collabReview === true, economy: o.economy === true, team: o.team !== false };
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

function toProject(r: ProjectRow): Project {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    description: r.description,
    instructions: r.instructions,
    path: r.path,
    origin: r.origin,
    supervisionMode: r.supervision_mode,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastOpenedAt: r.last_opened_at,
    folderExists: r.path ? fs.existsSync(r.path) : null,
    options: parseOptions(r.options),
  };
}

function pathKey(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

/** Nombre de carpeta legible y válido en Windows a partir del nombre del proyecto. */
export function folderNameFor(name: string): string {
  const clean = name
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
    .trim();
  if (!clean) throw new ProjectError(400, 'El nombre no permite crear una carpeta válida.');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) throw new ProjectError(400, `"${clean}" es un nombre reservado de Windows.`);
  return clean;
}

function index(db: Db, p: { id: string; name: string; description: string; instructions: string }): void {
  indexEntity(db, 'project', p.id, p.name, `${p.description}\n${p.instructions}`);
}

export function getProject(db: Db, id: string): Project {
  const row = getRow<ProjectRow>(db, 'SELECT * FROM projects WHERE id = ?', id);
  if (!row) throw new ProjectError(404, 'El proyecto no existe.');
  return toProject(row);
}

export function listProjects(db: Db, filter: { status?: 'active' | 'archived'; q?: string } = {}): Project[] {
  const status = filter.status ?? 'active';
  const q = filter.q?.trim();
  const rows = q
    ? getRows<ProjectRow>(
        db,
        `SELECT * FROM projects WHERE status = ? AND (name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
         ORDER BY coalesce(last_opened_at, updated_at) DESC`,
        status,
        `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
        `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
      )
    : getRows<ProjectRow>(db, 'SELECT * FROM projects WHERE status = ? ORDER BY coalesce(last_opened_at, updated_at) DESC', status);
  return rows.map(toProject);
}

/** Valida la ubicación predeterminada de proyectos (no puede ser un disco ni una carpeta del sistema). */
export function validateProjectsRoot(candidate: string): string {
  assertSafeSyntax(candidate);
  if (!path.isAbsolute(candidate)) throw new ProjectError(400, 'Indica una ruta completa, por ejemplo C:\\SpookyProjects.');
  const resolved = path.resolve(candidate);
  const reason = rootRejectionReason(resolved);
  if (reason) throw new ProjectError(400, reason);
  for (const internal of [path.join(ROOT_DIR, 'data'), path.join(ROOT_DIR, 'backups')]) {
    // Ni dentro de los datos de SpookyWorkspace ni en una carpeta que los contenga
    // (un agente podría leer la base de datos o la clave de sesión).
    if (isWithin(internal, resolved) || isWithin(resolved, internal)) {
      throw new ProjectError(400, 'Esa carpeta contiene o forma parte de los datos internos de SpookyWorkspace.');
    }
  }
  return resolved;
}

export interface CreateInput {
  name: string;
  kind: ProjectKind;
  description?: string;
  instructions?: string;
  /** true: crea una carpeta real en la ubicación de proyectos autorizada. */
  createFolder: boolean;
}

export function createProject(db: Db, input: CreateInput, actor = 'usuario'): Project {
  const name = input.name.trim();
  if (!name) throw new ProjectError(400, 'El nombre es obligatorio.');

  let folder: string | null = null;
  if (input.createFolder) {
    const root = validateProjectsRoot(getSetting(db, 'projects.defaultRoot'));
    // La ubicación de proyectos se crea solo cuando hace falta (§32: sin carpetas innecesarias).
    fs.mkdirSync(root, { recursive: true });
    if (!getRow(db, 'SELECT 1 FROM authorized_roots WHERE path_key = ? AND revoked_at IS NULL', pathKey(root))) {
      addRoot(db, root, 'Carpeta de proyectos', actor);
    }
    folder = path.join(root, folderNameFor(name));
    new PathGuard([root]).resolve(folder);
    if (fs.existsSync(folder)) {
      throw new ProjectError(409, `Ya existe la carpeta ${folder}. Si es un proyecto tuyo, usa "Importar carpeta".`);
    }
    if (getRow(db, 'SELECT 1 FROM projects WHERE path_key = ?', pathKey(folder))) throw new ProjectError(409, 'Esa carpeta ya pertenece a otro proyecto.');
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  try {
    if (folder) fs.mkdirSync(folder);
    transaction(db, () => {
      run(
        db,
        `INSERT INTO projects (id, name, kind, description, instructions, path, path_key, origin, created_at, updated_at, last_opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        name,
        input.kind,
        input.description?.trim() ?? '',
        input.instructions?.trim() ?? '',
        folder,
        folder ? pathKey(folder) : null,
        folder ? 'created' : 'none',
        now,
        now,
        now,
      );
      addEvent(db, id, 'project.created', folder ? `Proyecto creado con la carpeta ${folder}` : 'Proyecto creado sin carpeta (conversación e investigación)');
      index(db, { id, name, description: input.description ?? '', instructions: input.instructions ?? '' });
      audit(db, { actor, action: 'project.create', target: id, outcome: 'ok', details: { name, folder } });
    });
  } catch (error) {
    // Si el registro falla, no se deja una carpeta vacía huérfana.
    if (folder && fs.existsSync(folder) && fs.readdirSync(folder).length === 0) fs.rmdirSync(folder);
    throw error;
  }
  return getProject(db, id);
}

export interface ImportInput {
  path: string;
  name?: string;
  kind: ProjectKind;
  description?: string;
}

/** Vincula una carpeta existente. Importarla es la autorización expresa para usarla (§3). */
export function importProject(db: Db, input: ImportInput, actor = 'usuario'): Project {
  assertSafeSyntax(input.path);
  if (!path.isAbsolute(input.path)) throw new ProjectError(400, 'Indica la ruta completa de la carpeta.');
  const folder = path.resolve(input.path);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new ProjectError(400, 'La carpeta no existe.');
  validateProjectsRoot(folder);
  validateProjectsRoot(fs.realpathSync.native(folder));
  if (getRow(db, 'SELECT 1 FROM projects WHERE path_key = ?', pathKey(folder))) throw new ProjectError(409, 'Esa carpeta ya está registrada como proyecto.');

  const name = (input.name?.trim() || path.basename(folder)).slice(0, 120);
  const id = randomUUID();
  const now = new Date().toISOString();
  const detected = {
    git: fs.existsSync(path.join(folder, '.git')),
    packageJson: fs.existsSync(path.join(folder, 'package.json')),
    entries: fs.readdirSync(folder).length,
  };
  transaction(db, () => {
    addRoot(db, folder, `Proyecto: ${name}`.slice(0, 200), actor);
    run(
      db,
      `INSERT INTO projects (id, name, kind, description, path, path_key, origin, created_at, updated_at, last_opened_at)
       VALUES (?, ?, ?, ?, ?, ?, 'imported', ?, ?, ?)`,
      id,
      name,
      input.kind,
      input.description?.trim() ?? '',
      folder,
      pathKey(folder),
      now,
      now,
      now,
    );
    addEvent(db, id, 'project.imported', `Carpeta vinculada: ${folder}`, detected);
    index(db, { id, name, description: input.description ?? '', instructions: '' });
    audit(db, { actor, action: 'project.import', target: id, outcome: 'ok', details: { name, folder } });
  });
  return getProject(db, id);
}

export interface ProjectPatch {
  name?: string;
  description?: string;
  instructions?: string;
  supervisionMode?: SupervisionMode;
  status?: 'active' | 'archived';
  options?: Partial<ProjectOptions>;
}

const MODE_LABELS: Record<SupervisionMode, string> = {
  conversation: 'Conversación',
  learning: 'Aprendizaje',
  supervised: 'Supervisado',
  autonomous: 'Autónomo',
  audit: 'Auditoría',
};

export function updateProject(db: Db, id: string, patch: ProjectPatch, actor = 'usuario'): Project {
  const before = getProject(db, id);
  transaction(db, () => {
    const now = new Date().toISOString();
    const next = {
      name: patch.name?.trim() || before.name,
      description: patch.description ?? before.description,
      instructions: patch.instructions ?? before.instructions,
      supervisionMode: patch.supervisionMode ?? before.supervisionMode,
      status: patch.status ?? before.status,
    };
    run(
      db,
      'UPDATE projects SET name = ?, description = ?, instructions = ?, supervision_mode = ?, status = ?, updated_at = ? WHERE id = ?',
      next.name,
      next.description,
      next.instructions,
      next.supervisionMode,
      next.status,
      now,
      id,
    );
    if (next.name !== before.name) addEvent(db, id, 'project.renamed', `Renombrado de "${before.name}" a "${next.name}"`);
    if (next.instructions !== before.instructions) addEvent(db, id, 'project.instructions', 'Instrucciones del proyecto actualizadas');
    if (next.supervisionMode !== before.supervisionMode) {
      addEvent(db, id, 'project.supervision', `Modo de supervisión: ${MODE_LABELS[next.supervisionMode]}`);
      audit(db, { actor, action: 'project.supervision', target: id, outcome: 'ok', details: { from: before.supervisionMode, to: next.supervisionMode } });
    }
    if (next.status !== before.status) addEvent(db, id, 'project.status', next.status === 'archived' ? 'Proyecto archivado' : 'Proyecto reactivado');
    if (patch.options) {
      const options: ProjectOptions = { ...before.options, ...Object.fromEntries(Object.entries(patch.options).filter(([, v]) => typeof v === 'boolean')) };
      run(db, 'UPDATE projects SET options = ? WHERE id = ?', JSON.stringify(options), id);
      if (options.collabReview !== before.options.collabReview) {
        addEvent(db, id, 'project.options', options.collabReview ? 'Revisión independiente activada' : 'Revisión independiente desactivada');
      }
      if (options.economy !== before.options.economy) addEvent(db, id, 'project.options', options.economy ? 'Modo económico activado' : 'Modo económico desactivado');
      if (options.team !== before.options.team) addEvent(db, id, 'project.options', options.team ? 'Trabajo en equipo activado' : 'Trabajo en equipo desactivado');
    }
    index(db, { id, ...next });
  });
  return getProject(db, id);
}

export function touchOpened(db: Db, id: string): void {
  run(db, 'UPDATE projects SET last_opened_at = ? WHERE id = ?', new Date().toISOString(), id);
}

/**
 * Quita el proyecto de SpookyWorkspace (conversaciones, historial, adjuntos y permiso de carpeta).
 * Los archivos del proyecto NO se tocan. Exige escribir el nombre exacto como confirmación.
 */
export function removeProject(db: Db, id: string, confirmName: string, attachmentsDir: string, actor = 'usuario'): void {
  const project = getProject(db, id);
  if (confirmName.trim() !== project.name) throw new ProjectError(400, 'Para confirmar, escribe el nombre exacto del proyecto.');
  transaction(db, () => {
    run(
      db,
      `UPDATE tasks SET status = 'cancelled', cancel_requested = 1, updated_at = ?, finished_at = ?
       WHERE json_extract(payload, '$.projectId') = ? AND status IN ('pending', 'needs_review')`,
      new Date().toISOString(),
      new Date().toISOString(),
      id,
    );
    // Una respuesta en curso se detiene en su próxima comprobación.
    run(db, "UPDATE tasks SET cancel_requested = 1 WHERE json_extract(payload, '$.projectId') = ? AND status = 'running'", id);
    run(db, "DELETE FROM search_index WHERE entity_type = 'message' AND entity_id LIKE ?", `${id}:%`);
    run(db, 'DELETE FROM repo_fts WHERE project_id = ?', id);
    removeEntity(db, 'project', id);
    if (project.origin === 'imported' && project.path) {
      const root = getRow<{ id: string }>(db, 'SELECT id FROM authorized_roots WHERE path_key = ? AND revoked_at IS NULL', pathKey(project.path));
      if (root) revokeRoot(db, root.id, actor);
    }
    run(db, 'DELETE FROM projects WHERE id = ?', id);
    audit(db, { actor, action: 'project.remove', target: id, outcome: 'ok', details: { name: project.name, folderKept: project.path } });
  });
  fs.rmSync(path.join(attachmentsDir, id), { recursive: true, force: true });
}

/** Guardián que limita cualquier acceso a archivos a la carpeta del proyecto. */
export function projectGuard(project: Project): PathGuard {
  if (!project.path) throw new ProjectError(400, 'Este proyecto no tiene carpeta.');
  if (!fs.existsSync(project.path)) throw new ProjectError(410, `La carpeta del proyecto ya no existe: ${project.path}`);
  try {
    return new PathGuard([project.path]);
  } catch (error) {
    if (error instanceof PathAccessError) throw new ProjectError(403, error.message);
    throw error;
  }
}

/** Exportación completa en JSON (sin el contenido de los adjuntos). */
export function exportProject(db: Db, id: string): Record<string, unknown> {
  const project = getProject(db, id);
  const conversations = getRows<{ id: string; title: string; archived: number; created_at: string }>(
    db,
    'SELECT id, title, archived, created_at FROM conversations WHERE project_id = ? ORDER BY created_at',
    id,
  ).map((c) => ({
    ...c,
    archived: c.archived === 1,
    messages: getRows(
      db,
      `SELECT m.id, m.role, m.author, m.content, m.created_at,
              (SELECT json_group_array(json_object('name', a.name, 'mime', a.mime, 'size', a.size, 'sha256', a.sha256))
                 FROM attachments a WHERE a.message_id = m.id) AS attachments
         FROM messages m WHERE m.conversation_id = ? ORDER BY m.created_at`,
      c.id,
    ).map((m) => ({ ...(m as Record<string, unknown>), attachments: JSON.parse(String((m as { attachments: string }).attachments)) as unknown })),
  }));
  return {
    format: 'spookyworkspace.project',
    version: 1,
    exportedAt: new Date().toISOString(),
    project,
    conversations,
    commands: getRows(db, 'SELECT name, command, created_at FROM project_commands WHERE project_id = ? ORDER BY created_at', id),
    events: getRows(db, 'SELECT at, type, summary FROM project_events WHERE project_id = ? ORDER BY id', id),
  };
}
