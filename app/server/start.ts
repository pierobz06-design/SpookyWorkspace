import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { ensureDirectories, type AppConfig } from '../core/config.ts';
import { createBackup } from '../core/db/backup.ts';
import { openDatabase, type Db } from '../core/db/database.ts';
import { migrate, pendingMigrations, schemaVersion } from '../core/db/migrations.ts';
import { TaskQueue } from '../core/queue/taskQueue.ts';
import { audit } from '../core/security/audit.ts';
import { buildApp } from './app.ts';
import { activeInstance, removeRuntime, writeRuntime, type RuntimeInfo } from './runtime.ts';

export interface RunningServer {
  app: FastifyInstance;
  db: Db;
  port: number;
  token: string;
  /** Enlace que abre la sesión en el navegador. */
  sessionUrl: string;
  startupMs: number;
  recovered: { requeued: string[]; needsReview: string[] };
  stop: (reason?: string) => Promise<void>;
}

export class AlreadyRunningError extends Error {
  override name = 'AlreadyRunningError';
  readonly instance: RuntimeInfo;
  constructor(instance: RuntimeInfo) {
    super(`SpookyWorkspace ya está en ejecución (proceso ${instance.pid}, puerto ${instance.port}).`);
    this.instance = instance;
  }
}

/**
 * Secuencia de arranque:
 * 1. Comprobar que no hay otra instancia (evita duplicar trabajos).
 * 2. Abrir la base; si hay migraciones pendientes sobre datos existentes, copia previa.
 * 3. Migrar, recuperar tareas interrumpidas y registrar el arranque.
 * 4. Escuchar SOLO en 127.0.0.1 y escribir el archivo de ejecución.
 */
export async function startServer(config: AppConfig): Promise<RunningServer> {
  const t0 = performance.now();
  ensureDirectories(config);

  const existing = activeInstance(config.dataDir);
  if (existing) throw new AlreadyRunningError(existing);

  const dbExisted = fs.existsSync(config.dbPath);
  const db = openDatabase(config.dbPath);
  try {
    if (dbExisted && schemaVersion(db) > 0 && pendingMigrations(db).length > 0) {
      createBackup(db, config.backupsDir, { label: 'antes-de-migrar' });
    }
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }

  const recovered = new TaskQueue(db).recoverExpired();
  const token = randomBytes(32).toString('base64url');
  const startedAt = new Date();
  const app = buildApp({ config, db, token, startedAt });

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    db.close();
    throw error;
  }

  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  writeRuntime(config.dataDir, { pid: process.pid, port, token, startedAt: startedAt.toISOString(), version: config.version });
  const startupMs = Math.round(performance.now() - t0);
  audit(db, { actor: 'sistema', action: 'system.start', outcome: 'ok', details: { env: config.env, port, startupMs, recovered } });

  let stopped = false;
  const stop = async (reason = 'cierre normal') => {
    if (stopped) return;
    stopped = true;
    try {
      await app.close();
    } finally {
      try {
        audit(db, { actor: 'sistema', action: 'system.stop', outcome: 'ok', details: { reason } });
      } finally {
        db.close();
        removeRuntime(config.dataDir);
      }
    }
  };

  return { app, db, port, token, sessionUrl: `http://${config.host}:${port}/auth/session?t=${token}`, startupMs, recovered, stop };
}
