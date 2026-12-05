import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getRow, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { writerBusy } from './editGuard.ts';
import { addEvent } from './events.ts';
import { resolveInProject } from './files.ts';
import { ProjectError, type Project } from './projects.ts';

/**
 * Versiones de un archivo con Git (§31: recuperar versiones). Git se usa solo para LEER
 * (`log`, `show`): nunca hace checkout, reset ni commits. Restaurar escribe el contenido en el
 * archivo y antes guarda una copia de lo actual en los datos de la app, para poder deshacerlo.
 */

const MAX_VERSION_BYTES = 5 * 1024 * 1024;

function git(cwd: string, args: string[], encoding: 'utf8' | 'buffer' = 'utf8'): Promise<string | Buffer> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd, timeout: 15_000, maxBuffer: MAX_VERSION_BYTES * 2, windowsHide: true, encoding }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
}

export interface FileVersion {
  sha: string;
  author: string;
  date: string;
  subject: string;
  /** Ruta del archivo en esa versión (cambia si se renombró). */
  path: string;
}

function relativeFor(project: Project, rel: string): string {
  const file = resolveInProject(project, rel);
  return path.relative(project.path!, file).split(path.sep).join('/');
}

function requireRepo(project: Project): void {
  if (!project.path || !fs.existsSync(path.join(project.path, '.git'))) throw new ProjectError(400, 'Este proyecto no usa Git: no hay versiones anteriores que recuperar.');
}

/** Últimas 50 versiones confirmadas del archivo (sigue los renombres). */
export async function fileHistory(project: Project, rel: string): Promise<FileVersion[]> {
  requireRepo(project);
  const relative = relativeFor(project, rel);
  const SEP = '\u001f';
  let out: string;
  try {
    out = (await git(project.path!, ['log', '--follow', '-n', '50', `--format=@@${SEP}%H${SEP}%an${SEP}%aI${SEP}%s`, '--name-only', '--', relative])) as string;
  } catch {
    return [];
  }
  const versions: FileVersion[] = [];
  for (const block of out.split('@@').filter((b) => b.trim())) {
    const [header, ...rest] = block.split(/\r?\n/);
    const [, sha, author, date, subject] = header!.split(SEP);
    const filePath = rest.map((l) => l.trim()).find(Boolean) ?? relative;
    if (sha) versions.push({ sha, author: author ?? '', date: date ?? '', subject: subject ?? '', path: filePath });
  }
  return versions;
}

async function versionContent(project: Project, rel: string, sha: string): Promise<{ version: FileVersion; content: Buffer }> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw new ProjectError(400, 'Versión no válida.');
  const version = (await fileHistory(project, rel)).find((v) => v.sha.startsWith(sha));
  if (!version) throw new ProjectError(404, 'Esa versión no existe en el historial de este archivo.');
  const content = (await git(project.path!, ['show', `${version.sha}:${version.path}`], 'buffer')) as Buffer;
  if (content.length > MAX_VERSION_BYTES) throw new ProjectError(413, 'Esa versión es demasiado grande para mostrarla o restaurarla desde aquí.');
  return { version, content };
}

/** Contenido de una versión, para verlo antes de restaurar. */
export async function readVersion(project: Project, rel: string, sha: string): Promise<{ version: FileVersion; binary: boolean; content: string | null; size: number }> {
  requireRepo(project);
  const { version, content } = await versionContent(project, rel, sha);
  const binary = content.subarray(0, 8000).includes(0);
  return { version, binary, content: binary ? null : content.toString('utf8').replace(/^﻿/, ''), size: content.length };
}

/**
 * Restaura una versión: guarda una copia de lo actual (si existe) y escribe el contenido anterior.
 * No se permite mientras una IA está modificando el proyecto (§55).
 */
export async function restoreVersion(db: Db, project: Project, rel: string, sha: string, versionsDir: string): Promise<{ restoredFrom: FileVersion; undoId: string | null }> {
  requireRepo(project);
  if (writerBusy(db, project.id)) throw new ProjectError(409, 'Una IA está modificando este proyecto ahora: espera a que termine para restaurar.');
  const { version, content } = await versionContent(project, rel, sha);
  const file = resolveInProject(project, rel);
  const relative = relativeFor(project, rel);
  let undoId: string | null = null;
  if (fs.existsSync(file)) {
    undoId = randomUUID();
    const dir = path.join(versionsDir, project.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(file, path.join(dir, undoId));
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  const short = version.sha.slice(0, 7);
  addEvent(db, project.id, 'file.restored', `Se restauró ${relative} a la versión ${short} («${version.subject}»)`, { path: relative, sha: version.sha, undoId });
  audit(db, { actor: 'usuario', action: 'file.restore', target: project.id, outcome: 'ok', details: { path: relative, sha: version.sha } });
  return { restoredFrom: version, undoId };
}

/** Deshace una restauración: vuelve a poner el contenido que había antes de restaurar. */
export function undoRestore(db: Db, project: Project, undoId: string, versionsDir: string): { path: string } {
  if (!/^[0-9a-f-]{36}$/.test(undoId)) throw new ProjectError(400, 'Identificador no válido.');
  const ev = getRow<{ details: string }>(db, "SELECT details FROM project_events WHERE project_id = ? AND type = 'file.restored' AND json_extract(details, '$.undoId') = ? ORDER BY id DESC LIMIT 1", project.id, undoId);
  if (!ev) throw new ProjectError(404, 'No hay nada que deshacer.');
  const saved = path.join(versionsDir, project.id, undoId);
  if (!fs.existsSync(saved)) throw new ProjectError(410, 'La copia para deshacer ya no existe.');
  if (writerBusy(db, project.id)) throw new ProjectError(409, 'Una IA está modificando este proyecto ahora: espera a que termine.');
  const { path: relative } = JSON.parse(ev.details) as { path: string };
  fs.writeFileSync(resolveInProject(project, relative), fs.readFileSync(saved));
  fs.rmSync(saved);
  addEvent(db, project.id, 'file.restore_undone', `Se deshizo la restauración de ${relative}`, { path: relative });
  audit(db, { actor: 'usuario', action: 'file.restore_undo', target: project.id, outcome: 'ok', details: { path: relative } });
  return { path: relative };
}
