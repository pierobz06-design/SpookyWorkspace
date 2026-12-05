import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getRow, getRows, type Db } from '../core/db/database.ts';

/**
 * Protección de las ediciones del usuario frente a los agentes (§55).
 * - Turno por proyecto: solo una IA con permiso de escritura trabaja a la vez en cada proyecto.
 * - Aviso de solapamiento: antes de que una IA escriba se anotan los archivos que el usuario
 *   cambió hace poco (vigilante de la carpeta, sin contar lo que escribieron las IA); si la IA
 *   los modifica, se avisa en el chat y en el historial para que el usuario revise sus cambios.
 * No bloquea archivos en disco ni deshace nada: el usuario decide.
 */

/** Ventana en la que un cambio se considera «edición reciente del usuario». */
export const RECENT_EDIT_MS = 2 * 60 * 60_000;
/** El vigilante agrupa cambios cada 1,5 s: lo que llega justo después de una IA es de la IA. */
const AGENT_GRACE_MS = 5_000;
const MAX_FILES = 200;
const MAX_HASH_BYTES = 5 * 1024 * 1024;

/** ¿Hay otra IA escribiendo ahora en este proyecto? */
export function writerBusy(db: Db, projectId: string): boolean {
  return Boolean(getRow(db, "SELECT 1 FROM agent_runs WHERE project_id = ? AND access = 'write' AND status = 'running'", projectId));
}

/** Archivos cambiados fuera de la app en las últimas horas, descontando los periodos en que escribía una IA. */
export function recentUserEdits(db: Db, projectId: string, now = new Date()): string[] {
  const since = new Date(now.getTime() - RECENT_EDIT_MS).toISOString();
  const nowIso = now.toISOString();
  const agentSpans = getRows<{ s: string; e: string }>(
    db,
    "SELECT started_at AS s, coalesce(ended_at, ?) AS e FROM agent_runs WHERE project_id = ? AND access = 'write' AND coalesce(ended_at, ?) >= ?",
    nowIso,
    projectId,
    nowIso,
    since,
  ).map((r) => [Date.parse(r.s), Date.parse(r.e) + AGENT_GRACE_MS] as const);
  const files = new Set<string>();
  for (const ev of getRows<{ at: string; details: string | null }>(db, "SELECT at, details FROM project_events WHERE project_id = ? AND type = 'files.changed' AND at >= ? ORDER BY id DESC LIMIT 500", projectId, since)) {
    const t = Date.parse(ev.at);
    if (agentSpans.some(([s, e]) => t >= s && t <= e)) continue;
    for (const f of (ev.details ? ((JSON.parse(ev.details) as { files?: string[] }).files ?? []) : [])) {
      files.add(f);
      if (files.size >= MAX_FILES) return [...files];
    }
  }
  return [...files];
}

function hashOf(root: string, rel: string): string {
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return 'fuera';
  try {
    const st = fs.lstatSync(full);
    if (!st.isFile()) return 'no-archivo';
    if (st.size > MAX_HASH_BYTES) return `grande:${st.size}:${st.mtimeMs}`;
    return createHash('sha1').update(fs.readFileSync(full)).digest('hex');
  } catch {
    return 'no-existe';
  }
}

/** Huella de los archivos editados recientemente por el usuario, justo antes de que una IA escriba. */
export function snapshotUserEdits(db: Db, projectId: string, root: string, now = new Date()): Map<string, string> {
  const snap = new Map<string, string>();
  for (const rel of recentUserEdits(db, projectId, now)) snap.set(rel, hashOf(root, rel));
  return snap;
}

/** Cuáles de esos archivos cambió la IA (contenido distinto, creado o borrado). */
export function touchedUserEdits(root: string, before: Map<string, string>): string[] {
  return [...before].filter(([rel, h]) => hashOf(root, rel) !== h).map(([rel]) => rel);
}

export function touchedNotice(files: string[]): string {
  const list = files.slice(0, 8).join(', ') + (files.length > 8 ? ` y ${files.length - 8} más` : '');
  return `\n\n⚠ Aviso de SpookyWorkspace: la IA modificó archivos que editaste hace poco (${list}). Revisa en Archivos que tus cambios se conservaron.`;
}
