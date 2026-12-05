import path from 'node:path';
import type { AppConfig } from '../core/config.ts';
import type { Db } from '../core/db/database.ts';
import { listProjects } from './projects.ts';
import { CommandRunner } from './runner.ts';
import { ProjectWatchers } from './watcher.ts';

/** Recursos vivos del módulo Workspace: vigilantes de carpetas y procesos en ejecución. */
export class WorkspaceRuntime {
  readonly watchers: ProjectWatchers;
  readonly runner: CommandRunner;
  readonly attachmentsDir: string;
  readonly #db: Db;

  constructor(db: Db, config: AppConfig) {
    this.#db = db;
    this.watchers = new ProjectWatchers(db);
    this.runner = new CommandRunner(db);
    this.attachmentsDir = path.join(config.dataDir, 'attachments');
    this.runner.recoverInterrupted();
  }

  /** Vigila los proyectos activos con carpeta (al arrancar y tras crear/archivar/quitar). */
  syncWatchers(): void {
    this.watchers.sync(listProjects(this.#db, { status: 'active' }));
  }

  async dispose(): Promise<void> {
    this.watchers.dispose();
    await this.runner.dispose();
  }
}
