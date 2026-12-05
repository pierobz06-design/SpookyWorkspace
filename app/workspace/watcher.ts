import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { Db } from '../core/db/database.ts';
import { addEvent } from './events.ts';
import { HEAVY_DIRS } from './files.ts';
import type { Project } from './projects.ts';

/**
 * Detecta cambios GUARDADOS en las carpetas de proyecto hechos fuera de SpookyWorkspace
 * (VS Code, Explorador, otras herramientas) (§34). Agrupa ráfagas de cambios en un único
 * evento del historial y avisa para invalidar contexto (los índices llegan en la Fase 6).
 * Los cambios sin guardar en el editor no son visibles desde el disco.
 */

const BATCH_MS = 1500;
const MAX_WATCHERS = 30;
const MAX_LISTED = 50;

export function isIgnoredChange(relative: string): boolean {
  const parts = relative.split(/[\\/]/);
  if (parts.some((p) => HEAVY_DIRS.has(p))) return true;
  const name = parts.at(-1) ?? '';
  return name.startsWith('~$') || name.startsWith('.#') || name.endsWith('~') || /\.(tmp|swp|swx|crdownload|part)$/i.test(name);
}

interface WatchState {
  watcher: fs.FSWatcher;
  pending: Set<string>;
  timer: NodeJS.Timeout | null;
}

export class ProjectWatchers extends EventEmitter<{ changed: [projectId: string, files: string[]] }> {
  readonly #db: Db;
  readonly #states = new Map<string, WatchState>();

  constructor(db: Db) {
    super();
    this.#db = db;
  }

  get size(): number {
    return this.#states.size;
  }

  isWatching(projectId: string): boolean {
    return this.#states.has(projectId);
  }

  watch(project: Project): boolean {
    if (this.#states.has(project.id)) return true;
    if (!project.path || project.status !== 'active' || !fs.existsSync(project.path)) return false;
    if (this.#states.size >= MAX_WATCHERS) return false;
    let watcher: fs.FSWatcher;
    try {
      watcher = fs.watch(project.path, { recursive: true, persistent: false });
    } catch {
      return false;
    }
    const state: WatchState = { watcher, pending: new Set(), timer: null };
    watcher.on('change', (_type, filename) => {
      if (!filename) return;
      const rel = String(filename).split('\\').join('/');
      if (isIgnoredChange(rel)) return;
      state.pending.add(rel);
      state.timer ??= setTimeout(() => this.#flush(project.id), BATCH_MS);
    });
    watcher.on('error', () => {
      this.unwatch(project.id);
      try {
        addEvent(this.#db, project.id, 'watch.stopped', 'Se dejó de vigilar la carpeta (se movió, eliminó o no es accesible).');
      } catch {
        /* el proyecto pudo haberse quitado */
      }
    });
    this.#states.set(project.id, state);
    return true;
  }

  #flush(projectId: string): void {
    const state = this.#states.get(projectId);
    if (!state) return;
    state.timer = null;
    const files = [...state.pending].sort();
    state.pending.clear();
    if (!files.length) return;
    const n = files.length;
    try {
      addEvent(
        this.#db,
        projectId,
        'files.changed',
        n === 1 ? `Cambio detectado fuera de SpookyWorkspace: ${files[0]}` : `${n} cambios detectados fuera de SpookyWorkspace`,
        { files: files.slice(0, MAX_LISTED), truncated: n > MAX_LISTED },
      );
    } catch {
      /* el proyecto pudo haberse quitado entre tanto */
    }
    this.emit('changed', projectId, files);
  }

  unwatch(projectId: string): void {
    const state = this.#states.get(projectId);
    if (!state) return;
    if (state.timer) clearTimeout(state.timer);
    state.watcher.close();
    this.#states.delete(projectId);
  }

  /** Vigila exactamente los proyectos activos con carpeta. */
  sync(projects: Project[]): void {
    const wanted = new Set(projects.filter((p) => p.status === 'active' && p.path).map((p) => p.id));
    for (const id of [...this.#states.keys()]) if (!wanted.has(id)) this.unwatch(id);
    for (const p of projects) if (wanted.has(p.id)) this.watch(p);
  }

  /** Vacía los cambios pendientes de inmediato (útil al cerrar y en pruebas). */
  flushAll(): void {
    for (const id of this.#states.keys()) this.#flush(id);
  }

  dispose(): void {
    this.flushAll();
    for (const id of [...this.#states.keys()]) this.unwatch(id);
  }
}
