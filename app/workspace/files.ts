import fs from 'node:fs';
import path from 'node:path';
import type { Project } from './projects.ts';
import { ProjectError, projectGuard } from './projects.ts';

/**
 * Consulta de archivos del proyecto (§38), solo lectura y siempre dentro de su carpeta
 * (guardián de rutas). La edición se hace en VS Code: no se reconstruye un editor.
 */

/** Carpetas pesadas o generadas: se listan, pero no se vigilan ni indexan. */
export const HEAVY_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'dist',
  'build',
  'out',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  'target',
  '.turbo',
  '.idea',
  '.vs',
  'coverage',
  'bin',
  'obj',
]);

const MAX_ENTRIES = 2000;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_RAW_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
};

export interface DirEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'link';
  size: number | null;
  modifiedAt: string | null;
  heavy: boolean;
}

function relativeOf(project: Project, absolute: string): string {
  return path.relative(project.path!, absolute).split(path.sep).join('/');
}

export function resolveInProject(project: Project, rel: string): string {
  const guard = projectGuard(project);
  try {
    return guard.resolve(rel && rel !== '/' ? rel.replace(/^\/+/, '') : '.', project.path!);
  } catch (error) {
    throw new ProjectError(403, (error as Error).message);
  }
}

export function listDir(project: Project, rel = ''): { path: string; entries: DirEntry[]; truncated: boolean } {
  const dir = resolveInProject(project, rel);
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new ProjectError(404, 'La carpeta no existe.');
    if (code === 'ENOTDIR') throw new ProjectError(400, 'No es una carpeta.');
    if (code === 'EPERM' || code === 'EACCES') throw new ProjectError(403, 'Windows no permite leer esta carpeta.');
    throw error;
  }
  const entries: DirEntry[] = [];
  for (const d of dirents.slice(0, MAX_ENTRIES)) {
    const full = path.join(dir, d.name);
    let size: number | null = null;
    let modifiedAt: string | null = null;
    try {
      const st = fs.lstatSync(full);
      size = st.isFile() ? st.size : null;
      modifiedAt = st.mtime.toISOString();
    } catch {
      /* archivo bloqueado o eliminado mientras se listaba */
    }
    entries.push({
      name: d.name,
      path: relativeOf(project, full),
      type: d.isSymbolicLink() ? 'link' : d.isDirectory() ? 'dir' : 'file',
      size,
      modifiedAt,
      heavy: d.isDirectory() && HEAVY_DIRS.has(d.name),
    });
  }
  entries.sort((a, b) => (a.type === 'dir') !== (b.type === 'dir') ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true }));
  return { path: relativeOf(project, dir), entries, truncated: dirents.length > MAX_ENTRIES };
}

export type FileView =
  | { kind: 'text'; path: string; size: number; modifiedAt: string; content: string }
  | { kind: 'image' | 'binary' | 'too_large'; path: string; size: number; modifiedAt: string };

export function readProjectFile(project: Project, rel: string): FileView {
  const file = resolveInProject(project, rel);
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    throw new ProjectError(404, 'El archivo no existe.');
  }
  if (!st.isFile()) throw new ProjectError(400, 'No es un archivo.');
  const base = { path: relativeOf(project, file), size: st.size, modifiedAt: st.mtime.toISOString() };
  if (IMAGE_TYPES[path.extname(file).toLowerCase()]) return { kind: 'image', ...base };
  if (st.size > MAX_TEXT_BYTES) return { kind: 'too_large', ...base };
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 8000).includes(0)) return { kind: 'binary', ...base };
  return { kind: 'text', ...base, content: buf.toString('utf8').replace(/^﻿/, '') };
}

/** Imagen del proyecto para la vista previa. */
export function readProjectImage(project: Project, rel: string): { data: Buffer; mime: string } {
  const file = resolveInProject(project, rel);
  const mime = IMAGE_TYPES[path.extname(file).toLowerCase()];
  if (!mime) throw new ProjectError(415, 'Solo se pueden previsualizar imágenes.');
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > MAX_RAW_BYTES) throw new ProjectError(413, 'La imagen es demasiado grande para previsualizarla.');
  return { data: fs.readFileSync(file), mime };
}
