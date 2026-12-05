import path from 'node:path';
import type { AppConfig } from '../core/config.ts';
import type { Db } from '../core/db/database.ts';
import { getProject, listProjects } from './projects.ts';
import { indexProject, indexProjectAsync, indexStatus } from './repoIndex.ts';
import { CommandRunner } from './runner.ts';
import { ProjectWatchers } from './watcher.ts';

/**
 * Recursos vivos del módulo Workspace: vigilantes de carpetas, procesos en ejecución e índice de
 * repositorios. Los cambios guardados fuera de la app (VS Code…) actualizan el índice al momento,
 * solo para los archivos afectados (§34: invalidación de contexto).
 */
export class WorkspaceRuntime {
  readonly watchers: ProjectWatchers;
  readonly runner: CommandRunner;
  readonly attachmentsDir: string;
  readonly #db: Db;
  readonly #indexQueue = new Set<string>();
  #indexing = false;
  #disposed = false;

  constructor(db: Db, config: AppConfig) {
    this.#db = db;
    this.watchers = new ProjectWatchers(db);
    this.runner = new CommandRunner(db);
    this.attachmentsDir = path.join(config.dataDir, 'attachments');
    this.runner.recoverInterrupted();
    this.watchers.on('changed', (projectId, files) => {
      if (this.#disposed) return;
      try {
        indexProject(db, getProject(db, projectId), files);
      } catch {
        /* el proyecto pudo quitarse; el índice se rehace al volver a abrirlo */
      }
    });
  }

  /** Vigila los proyectos activos con carpeta y prepara su índice en segundo plano si falta. */
  syncWatchers(): void {
    const active = listProjects(this.#db, { status: 'active' });
    this.watchers.sync(active);
    for (const p of active) if (p.path && p.folderExists && indexStatus(this.#db, p.id).files === 0) this.scheduleIndex(p.id);
  }

  /** Indexa un proyecto completo en segundo plano, por tandas y uno a la vez (no bloquea la app). */
  scheduleIndex(projectId: string): void {
    this.#indexQueue.add(projectId);
    if (this.#indexing) return;
    this.#indexing = true;
    void (async () => {
      while (!this.#disposed) {
        const id = this.#indexQueue.values().next().value;
        if (id === undefined) break;
        this.#indexQueue.delete(id);
        try {
          await indexProjectAsync(this.#db, getProject(this.#db, id), () => this.#disposed);
        } catch {
          /* proyecto quitado o carpeta inaccesible */
        }
      }
      this.#indexing = false;
    })();
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.watchers.dispose();
    await this.runner.dispose();
  }
}
