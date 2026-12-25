import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { OutputDecoder } from './decode.ts';
import { addEvent } from './events.ts';
import { getProject, ProjectError, projectGuard } from './projects.ts';

/**
 * Ejecución no bloqueante de comandos del proyecto (§38): `npm run dev`, pruebas, scripts…
 * Los comandos los escribe el usuario; se ejecutan en la carpeta del proyecto con sus permisos.
 * La salida se guarda (últimos 256 KB) y se detectan direcciones locales para la vista previa.
 */

export type RunStatus = 'running' | 'succeeded' | 'failed' | 'stopped' | 'interrupted';

export interface SavedCommand {
  id: string;
  name: string;
  command: string;
  createdAt: string;
}

export interface CommandRun {
  id: string;
  projectId: string;
  commandId: string | null;
  name: string;
  command: string;
  status: RunStatus;
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
  output: string;
  previewUrls: string[];
}

const MAX_OUTPUT = 256 * 1024;
const MAX_CONCURRENT = 4;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{2,5})?(?:\/[^\s"'<>`)\]]*)?/g;

export function extractPreviewUrls(output: string): string[] {
  const urls = new Set<string>();
  for (const m of output.matchAll(LOCAL_URL)) urls.add(m[0].replace('0.0.0.0', 'localhost').replace(/[.,;:]+$/, ''));
  return [...urls].slice(0, 5);
}

interface RunRow {
  id: string;
  project_id: string;
  command_id: string | null;
  name: string;
  command: string;
  status: RunStatus;
  exit_code: number | null;
  output: string;
  started_at: string;
  ended_at: string | null;
}

interface Active {
  child: ChildProcess;
  output: string;
  stopRequested: boolean;
  flushTimer: NodeJS.Timeout | null;
}

export function listCommands(db: Db, projectId: string): SavedCommand[] {
  return getRows<{ id: string; name: string; command: string; created_at: string }>(
    db,
    'SELECT id, name, command, created_at FROM project_commands WHERE project_id = ? ORDER BY created_at',
    projectId,
  ).map((r) => ({ id: r.id, name: r.name, command: r.command, createdAt: r.created_at }));
}

export function addCommand(db: Db, projectId: string, name: string, command: string): SavedCommand {
  getProject(db, projectId);
  const clean = command.trim();
  if (!clean || clean.includes('\n') || clean.includes('\r')) throw new ProjectError(400, 'El comando debe ocupar una sola línea.');
  const id = randomUUID();
  const now = new Date().toISOString();
  run(db, 'INSERT INTO project_commands (id, project_id, name, command, created_at) VALUES (?, ?, ?, ?, ?)', id, projectId, name.trim().slice(0, 80) || clean.slice(0, 80), clean, now);
  addEvent(db, projectId, 'command.saved', `Comando guardado: ${clean}`);
  return { id, name: name.trim() || clean, command: clean, createdAt: now };
}

export function removeCommand(db: Db, commandId: string): void {
  const row = getRow<{ project_id: string; command: string }>(db, 'SELECT project_id, command FROM project_commands WHERE id = ?', commandId);
  if (!row) throw new ProjectError(404, 'El comando no existe.');
  run(db, 'DELETE FROM project_commands WHERE id = ?', commandId);
  addEvent(db, row.project_id, 'command.removed', `Comando eliminado: ${row.command}`);
}

export class CommandRunner {
  readonly #db: Db;
  readonly #active = new Map<string, Active>();

  constructor(db: Db) {
    this.#db = db;
  }

  get activeCount(): number {
    return this.#active.size;
  }

  /** Ejecuciones que quedaron "en curso" por un cierre brusco se marcan como interrumpidas. */
  recoverInterrupted(): number {
    return run(this.#db, "UPDATE command_runs SET status = 'interrupted', ended_at = ? WHERE status = 'running'", new Date().toISOString()).changes;
  }

  start(projectId: string, input: { commandId?: string | undefined; name?: string | undefined; command?: string | undefined }, actor = 'usuario'): CommandRun {
    const project = getProject(this.#db, projectId);
    projectGuard(project);
    let name = input.name?.trim() ?? '';
    let command = input.command?.trim() ?? '';
    if (input.commandId) {
      const saved = getRow<{ name: string; command: string; project_id: string }>(this.#db, 'SELECT name, command, project_id FROM project_commands WHERE id = ?', input.commandId);
      if (!saved || saved.project_id !== projectId) throw new ProjectError(404, 'El comando no existe.');
      name = saved.name;
      command = saved.command;
    }
    if (!command || /[\r\n]/.test(command)) throw new ProjectError(400, 'Indica un comando de una sola línea.');
    if (this.#active.size >= MAX_CONCURRENT) throw new ProjectError(409, `Ya hay ${MAX_CONCURRENT} comandos en ejecución. Detén alguno antes de iniciar otro.`);

    const id = randomUUID();
    const now = new Date().toISOString();
    run(
      this.#db,
      "INSERT INTO command_runs (id, project_id, command_id, name, command, status, started_at) VALUES (?, ?, ?, ?, ?, 'running', ?)",
      id,
      projectId,
      input.commandId ?? null,
      (name || command).slice(0, 80),
      command,
      now,
    );
    addEvent(this.#db, projectId, 'command.started', `Ejecutando: ${command}`);
    audit(this.#db, { actor, action: 'command.run', target: projectId, outcome: 'ok', details: { command } });

    // /s /c "…": cmd ejecuta el comando tal cual lo escribió el usuario (con &&, |, etc.).
    const child = spawn(process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], {
      cwd: project.path!,
      windowsHide: true,
      windowsVerbatimArguments: true,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', BROWSER: 'none' },
    });
    const state: Active = { child, output: '', stopRequested: false, flushTimer: null };
    this.#active.set(id, state);

    const decoders = { out: new OutputDecoder(), err: new OutputDecoder() };
    const append = (text: string) => {
      state.output += text.replace(ANSI, '').replace(/\r\n/g, '\n');
      if (state.output.length > MAX_OUTPUT) state.output = `[…salida anterior recortada…]\n${state.output.slice(-MAX_OUTPUT)}`;
      state.flushTimer ??= setTimeout(() => this.#flush(id), 500);
    };
    child.stdout?.on('data', (chunk: Buffer) => append(decoders.out.write(chunk)));
    child.stderr?.on('data', (chunk: Buffer) => append(decoders.err.write(chunk)));
    child.on('error', (error) => {
      state.output += `\nNo se pudo ejecutar el comando: ${error.message}\n`;
    });
    child.on('close', (code) => {
      append(decoders.out.end() + decoders.err.end());
      const status: RunStatus = state.stopRequested ? 'stopped' : code === 0 ? 'succeeded' : 'failed';
      this.#flush(id);
      this.#active.delete(id);
      try {
        run(this.#db, 'UPDATE command_runs SET status = ?, exit_code = ?, ended_at = ? WHERE id = ?', status, code, new Date().toISOString(), id);
        const label = status === 'succeeded' ? 'terminó bien' : status === 'stopped' ? 'se detuvo' : `falló (código ${code})`;
        addEvent(this.#db, projectId, 'command.finished', `${command} ${label}`, { exitCode: code });
      } catch {
        /* la base pudo cerrarse durante el apagado */
      }
    });
    return this.get(id);
  }

  #flush(id: string): void {
    const state = this.#active.get(id);
    if (!state) return;
    if (state.flushTimer) clearTimeout(state.flushTimer);
    state.flushTimer = null;
    try {
      run(this.#db, 'UPDATE command_runs SET output = ? WHERE id = ?', state.output, id);
    } catch {
      /* base cerrada */
    }
  }

  get(id: string): CommandRun {
    const row = getRow<RunRow>(this.#db, 'SELECT * FROM command_runs WHERE id = ?', id);
    if (!row) throw new ProjectError(404, 'La ejecución no existe.');
    const output = this.#active.get(id)?.output ?? row.output;
    return {
      id: row.id,
      projectId: row.project_id,
      commandId: row.command_id,
      name: row.name,
      command: row.command,
      status: row.status,
      exitCode: row.exit_code,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      output,
      previewUrls: extractPreviewUrls(output),
    };
  }

  list(projectId: string, limit = 15): Omit<CommandRun, 'output'>[] {
    return getRows<RunRow>(this.#db, 'SELECT * FROM command_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT ?', projectId, Math.min(limit, 50)).map((r) => {
      const output = this.#active.get(r.id)?.output ?? r.output;
      return {
        id: r.id,
        projectId: r.project_id,
        commandId: r.command_id,
        name: r.name,
        command: r.command,
        status: r.status,
        exitCode: r.exit_code,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        previewUrls: extractPreviewUrls(output),
      };
    });
  }

  /** Detiene el proceso y todos sus hijos (taskkill /T). */
  stop(id: string): Promise<void> {
    const state = this.#active.get(id);
    if (!state || state.child.pid === undefined) return Promise.resolve();
    state.stopRequested = true;
    return new Promise((resolve) => {
      execFile('taskkill', ['/pid', String(state.child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
    });
  }

  /** Detiene lo que esté en marcha en un proyecto. */
  async stopProject(projectId: string): Promise<void> {
    const ids = getRows<{ id: string }>(this.#db, "SELECT id FROM command_runs WHERE project_id = ? AND status = 'running'", projectId);
    await Promise.all(ids.map((r) => this.stop(r.id)));
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#active.keys()].map((id) => this.stop(id)));
    const deadline = Date.now() + 3000;
    while (this.#active.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  }
}
