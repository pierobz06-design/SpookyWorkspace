import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { ensureDirectories, type AppConfig } from '../core/config.ts';
import { createBackup } from '../core/db/backup.ts';
import { openDatabase, type Db } from '../core/db/database.ts';
import { migrate, pendingMigrations, schemaVersion } from '../core/db/migrations.ts';
import { TaskQueue } from '../core/queue/taskQueue.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import type { AgentRunner } from '../core/ai/adapters.ts';
import { agentStatuses } from '../core/ai/agents.ts';
import { webHooks } from '../business/webDemo.ts';
import { closeInterrupted, ReplyWorker } from '../workspace/replies.ts';
import { autonomyTick } from '../workspace/autonomy.ts';
import { checkPendingCloudRuns } from '../workspace/cloud.ts';
import { maybeAutoMaintain } from '../core/optimize.ts';
import { WorkspaceRuntime } from '../workspace/runtime.ts';
import { buildApp } from './app.ts';
import { activeInstance, isResponding, removeRuntime, writeRuntime, type RuntimeInfo } from './runtime.ts';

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

/** ¿Debe cerrarse el servidor para liberar memoria? Nunca con tareas en curso. */
export function shouldIdleShutdown(input: { lastActivityMs: number; nowMs: number; idleMinutes: number; runningTasks: number }): boolean {
  if (input.idleMinutes <= 0 || input.runningTasks > 0) return false;
  return input.nowMs - input.lastActivityMs >= input.idleMinutes * 60_000;
}

export interface StartOptions {
  /** Se llama cuando el servidor terminó de cerrarse (por señal, interfaz o inactividad). */
  onStopped?: (reason: string) => void;
  /** Solo pruebas: IA simulada para las respuestas del chat. */
  agentRunner?: AgentRunner;
}

/**
 * Secuencia de arranque:
 * 1. Comprobar que no hay otra instancia (evita duplicar trabajos).
 * 2. Abrir la base; si hay migraciones pendientes sobre datos existentes, copia previa.
 * 3. Migrar, recuperar tareas interrumpidas y registrar el arranque.
 * 4. Escuchar SOLO en 127.0.0.1 y escribir el archivo de ejecución.
 */
export async function startServer(config: AppConfig, options: StartOptions = {}): Promise<RunningServer> {
  const t0 = performance.now();
  ensureDirectories(config);

  const existing = activeInstance(config.dataDir);
  if (existing && (await isResponding(existing))) throw new AlreadyRunningError(existing);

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

  const queue = new TaskQueue(db);
  const token = randomBytes(32).toString('base64url');
  const startedAt = new Date();
  let lastActivityMs = Date.now();
  // Se asigna más abajo, cuando el servidor ya escucha.
  let stop: (reason?: string) => Promise<void>;
  const workspace = new WorkspaceRuntime(db, config);
  const app = buildApp({
    config,
    db,
    token,
    startedAt,
    workspace,
    ...(options.agentRunner ? { agentRunner: options.agentRunner } : {}),
    onActivity: () => {
      lastActivityMs = Date.now();
    },
    onShutdownRequest: () => void stop('cierre desde la interfaz'),
  });

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    db.close();
    throw error;
  }

  // Con el puerto ya ocupado por este proceso, nadie más puede estar trabajando en estas tareas.
  const recovered = queue.recoverExpired({ all: true });
  closeInterrupted(db);
  workspace.syncWatchers();
  // Respuestas de IA. En pruebas solo se activa con un ejecutor simulado: nunca se gasta cuota real.
  const replies =
    config.env !== 'test' || options.agentRunner
      ? new ReplyWorker(db, { attachmentsDir: workspace.attachmentsDir, commands: workspace.runner, web: webHooks(config.dataDir), ...(options.agentRunner ? { runner: options.agentRunner } : {}) })
      : null;
  replies?.start();
  // Estado de las IA en segundo plano: cuando el usuario abra el chat ya estará listo.
  agentStatuses(db).catch(() => undefined);
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  writeRuntime(config.dataDir, { pid: process.pid, port, token, startedAt: startedAt.toISOString(), version: config.version });
  const startupMs = Math.round(performance.now() - t0);
  audit(db, { actor: 'sistema', action: 'system.start', outcome: 'ok', details: { env: config.env, port, startupMs, recovered } });

  // Cierre por inactividad (§28): libera RAM cuando la ventana lleva tiempo cerrada.
  const idleTimer = setInterval(() => {
    if (config.env === 'test') return;
    // Con el trabajo nocturno activo, el servidor debe seguir vivo para lanzarlo a su hora.
    if (getSetting(db, 'autonomy.enabled')) return;
    const idle = shouldIdleShutdown({ lastActivityMs, nowMs: Date.now(), idleMinutes: getSetting(db, 'system.idleShutdownMinutes'), runningTasks: queue.counts().running + workspace.runner.activeCount + (replies?.activeCount ?? 0) });
    if (idle) void stop('inactividad');
  }, 60_000);
  idleTimer.unref();
  // Trabajo nocturno (§50): solo con un trabajador de IA activo (nunca en pruebas sin IA simulada).
  const nightTimer = setInterval(() => {
    if (!replies) return;
    try {
      autonomyTick(db, workspace.attachmentsDir);
    } catch (error) {
      audit(db, { actor: 'sistema', action: 'autonomy.tick', outcome: 'error', details: { error: String(error) } });
    }
  }, 60_000);
  nightTimer.unref();
  // Resultados del trabajo en la nube (Fase 15): solo lectura de GitHub y del CLI oficial, cada 15 min.
  const cloudTimer = setInterval(() => {
    if (config.env === 'test') return;
    checkPendingCloudRuns(db).catch((error: unknown) => audit(db, { actor: 'sistema', action: 'cloud.check', outcome: 'error', details: { error: String(error) } }));
  }, 15 * 60_000);
  cloudTimer.unref();
  // Mantenimiento semanal de la base (§23): bajo riesgo, con copia previa y sin IA trabajando.
  const maintainTimer = setInterval(() => {
    if (config.env === 'test') return;
    try {
      maybeAutoMaintain(db, config.backupsDir);
    } catch (error) {
      audit(db, { actor: 'sistema', action: 'db.maintain', outcome: 'error', details: { error: String(error) } });
    }
  }, 60 * 60_000);
  maintainTimer.unref();

  let stopped = false;
  stop = async (reason = 'cierre normal') => {
    if (stopped) return;
    stopped = true;
    clearInterval(idleTimer);
    clearInterval(nightTimer);
    clearInterval(cloudTimer);
    clearInterval(maintainTimer);
    try {
      await replies?.stop();
      await app.close();
      await workspace.dispose();
    } finally {
      try {
        audit(db, { actor: 'sistema', action: 'system.stop', outcome: 'ok', details: { reason } });
      } finally {
        db.close();
        removeRuntime(config.dataDir);
        options.onStopped?.(reason);
      }
    }
  };

  return { app, db, port, token, sessionUrl: `http://${config.host}:${port}/auth/session?t=${token}`, startupMs, recovered, stop };
}
