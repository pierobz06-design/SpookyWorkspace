import { randomUUID } from 'node:crypto';
import { budgetState, chooseAgent, type AgentChoice } from '../core/ai/router.ts';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { TaskQueue } from '../core/queue/taskQueue.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { createConversation, postUserMessage } from './conversations.ts';
import { getProject, ProjectError } from './projects.ts';

/**
 * Trabajo autónomo nocturno (§50). Cada tarea nocturna es un objetivo escrito por el usuario
 * para un proyecto; dentro del horario permitido se envía al chat del proyecto y la IA trabaja
 * con el modo de supervisión de ese proyecto (en «Supervisado» solo propone: la decisión queda
 * para el usuario). Se detiene por: autonomía desactivada, fuera de horario, parada de emergencia,
 * presupuesto agotado, ninguna IA disponible (cuota), límite de ejecuciones o dos errores seguidos.
 */

export interface NightJob {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  instructions: string;
  agent: AgentChoice;
  priority: number;
  maxRunsPerNight: number;
  status: 'active' | 'paused';
  pausedReason: string;
  conversationId: string | null;
  lastRunAt: string | null;
}

interface JobRow {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  instructions: string;
  agent: AgentChoice;
  priority: number;
  max_runs: number;
  status: 'active' | 'paused';
  paused_reason: string;
  conversation_id: string | null;
  last_run_at: string | null;
}

const toJob = (r: JobRow): NightJob => ({
  id: r.id,
  projectId: r.project_id,
  projectName: r.project_name,
  title: r.title,
  instructions: r.instructions,
  agent: r.agent,
  priority: r.priority,
  maxRunsPerNight: r.max_runs,
  status: r.status,
  pausedReason: r.paused_reason,
  conversationId: r.conversation_id,
  lastRunAt: r.last_run_at,
});

const SELECT = 'SELECT j.*, p.name AS project_name FROM night_jobs j JOIN projects p ON p.id = j.project_id';

export function listJobs(db: Db): NightJob[] {
  return getRows<JobRow>(db, `${SELECT} ORDER BY j.status = 'active' DESC, j.priority DESC, j.created_at`).map(toJob);
}

export function getJob(db: Db, id: string): NightJob {
  const r = getRow<JobRow>(db, `${SELECT} WHERE j.id = ?`, id);
  if (!r) throw new ProjectError(404, 'La tarea nocturna no existe.');
  return toJob(r);
}

export function saveJob(db: Db, input: { id?: string; projectId?: string; title?: string; instructions?: string; agent?: AgentChoice; priority?: number; maxRunsPerNight?: number; status?: 'active' | 'paused' }): NightJob {
  const t = new Date().toISOString();
  if (input.id) {
    const c = getJob(db, input.id);
    run(
      db,
      'UPDATE night_jobs SET title = ?, instructions = ?, agent = ?, priority = ?, max_runs = ?, status = ?, paused_reason = ?, consecutive_failures = CASE WHEN ? = \'active\' THEN 0 ELSE consecutive_failures END, updated_at = ? WHERE id = ?',
      (input.title ?? c.title).trim().slice(0, 120),
      (input.instructions ?? c.instructions).trim().slice(0, 8000),
      input.agent ?? c.agent,
      input.priority ?? c.priority,
      input.maxRunsPerNight ?? c.maxRunsPerNight,
      input.status ?? c.status,
      input.status === 'active' ? '' : c.pausedReason,
      input.status ?? c.status,
      t,
      c.id,
    );
    return getJob(db, c.id);
  }
  const project = getProject(db, input.projectId ?? '');
  if (!input.title?.trim() || !input.instructions?.trim()) throw new ProjectError(400, 'La tarea nocturna necesita un título y un objetivo claro.');
  const id = randomUUID();
  run(
    db,
    'INSERT INTO night_jobs (id, project_id, title, instructions, agent, priority, max_runs, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    project.id,
    input.title.trim().slice(0, 120),
    input.instructions.trim().slice(0, 8000),
    input.agent ?? 'auto',
    input.priority ?? 0,
    input.maxRunsPerNight ?? 1,
    t,
    t,
  );
  audit(db, { actor: 'usuario', action: 'autonomy.job.create', target: id, outcome: 'ok', details: { project: project.id } });
  return getJob(db, id);
}

export function deleteJob(db: Db, id: string): void {
  getJob(db, id);
  run(db, 'DELETE FROM night_jobs WHERE id = ?', id);
}

export function inWindow(hour: number, from: number, to: number): boolean {
  if (from === to) return true;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Inicio de la «noche» actual (o la última): para contar ejecuciones y armar el informe. */
export function nightStart(now: Date, from: number): Date {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(from);
  if (d > now) d.setDate(d.getDate() - 1);
  return d;
}

const NIGHT_HEADER = '[Trabajo autónomo nocturno: el usuario no está presente.]';
const NIGHT_GOAL = '\n\nObjetivo: ';

/** Objetivo escrito por el usuario, sin las reglas fijas; null si no es un mensaje nocturno. */
export function nightObjective(content: string): string | null {
  if (!content.startsWith(NIGHT_HEADER)) return null;
  const at = content.indexOf(NIGHT_GOAL);
  return at >= 0 ? content.slice(at + NIGHT_GOAL.length) : content;
}

const NIGHT_RULES = [
  NIGHT_HEADER,
  'Avanza solo en lo que este objetivo pide. Si necesitas una decisión del usuario, hay un riesgo, o algo implica publicar, enviar, pagar, borrar o salir de la carpeta del proyecto: detente y explica qué decisión queda pendiente.',
  'Al final, resume en 3–5 viñetas: qué hiciste, resultados verificados, problemas y decisiones pendientes.',
].join('\n');

export interface TickResult {
  started: string[];
  skipped: string | null;
  cancelled: number;
}

/** Un ciclo del programador. Es idempotente: no lanza una tarea si la anterior de ese objetivo sigue en curso. */
export function autonomyTick(db: Db, attachmentsDir: string, now = new Date()): TickResult {
  const result: TickResult = { started: [], skipped: null, cancelled: 0 };
  const enabled = getSetting(db, 'autonomy.enabled');
  const win = getSetting(db, 'autonomy.window');
  const queue = new TaskQueue(db);

  // Fuera de horario (o desactivado): las tareas nocturnas aún en cola se cancelan; las que corren terminan.
  if (!enabled || !inWindow(now.getHours(), win.from, win.to)) {
    for (const r of getRows<{ task_id: string }>(db, "SELECT nr.task_id FROM night_runs nr JOIN tasks t ON t.id = nr.task_id WHERE t.status = 'pending'")) {
      try {
        queue.requestCancel(r.task_id);
        run(db, "UPDATE messages SET status = 'cancelled' WHERE task_id = ? AND role = 'user'", r.task_id);
        result.cancelled++;
      } catch {
        /* ya cambió de estado */
      }
    }
    result.skipped = enabled ? 'Fuera del horario' : 'Autonomía desactivada';
    return result;
  }
  if (getSetting(db, 'system.emergencyStop')) return { ...result, skipped: 'Parada de emergencia activa' };
  if (budgetState(db, null, now).exceeded) return { ...result, skipped: 'Presupuesto de IA agotado' };
  // La IA local no cuenta: sin herramientas no puede avanzar un objetivo.
  if (!chooseAgent(db, { content: 'trabajo nocturno', projectKind: 'general', hasFolder: false, exclude: ['local'] })) return { ...result, skipped: 'Ninguna IA disponible (cuota o sesión)' };

  const since = nightStart(now, win.from).toISOString();
  for (const job of listJobs(db).filter((j) => j.status === 'active')) {
    // Errores repetidos: dos fallos seguidos pausan el objetivo.
    const last = getRows<{ status: string }>(db, 'SELECT t.status FROM night_runs nr JOIN tasks t ON t.id = nr.task_id WHERE nr.job_id = ? ORDER BY nr.started_at DESC LIMIT 2', job.id);
    if (last.length === 2 && last.every((r) => r.status === 'failed')) {
      run(db, "UPDATE night_jobs SET status = 'paused', paused_reason = ?, updated_at = ? WHERE id = ?", 'Dos errores seguidos: revisa el proyecto antes de reactivarla.', now.toISOString(), job.id);
      audit(db, { actor: 'sistema', action: 'autonomy.job.paused', target: job.id, outcome: 'ok', details: { reason: 'errores repetidos' } });
      continue;
    }
    const busy = getRow(db, "SELECT 1 FROM night_runs nr JOIN tasks t ON t.id = nr.task_id WHERE nr.job_id = ? AND t.status IN ('pending', 'running')", job.id);
    if (busy) continue;
    const runs = getRow<{ n: number }>(db, 'SELECT count(*) AS n FROM night_runs WHERE job_id = ? AND started_at >= ?', job.id, since)?.n ?? 0;
    if (runs >= job.maxRunsPerNight) continue;
    let conversationId = job.conversationId;
    if (!conversationId || !getRow(db, 'SELECT 1 FROM conversations WHERE id = ?', conversationId)) {
      conversationId = createConversation(db, job.projectId, `Nocturno: ${job.title}`).id;
      run(db, 'UPDATE night_jobs SET conversation_id = ? WHERE id = ?', conversationId, job.id);
    }
    const msg = postUserMessage(db, conversationId, { content: `${NIGHT_RULES}${NIGHT_GOAL}${job.instructions}`, agent: job.agent }, attachmentsDir);
    const taskId = getRow<{ task_id: string }>(db, 'SELECT task_id FROM messages WHERE id = ?', msg.id)!.task_id;
    run(db, 'INSERT INTO night_runs (id, job_id, task_id, message_id, started_at) VALUES (?, ?, ?, ?, ?)', randomUUID(), job.id, taskId, msg.id, now.toISOString());
    run(db, 'UPDATE night_jobs SET last_run_at = ? WHERE id = ?', now.toISOString(), job.id);
    result.started.push(job.id);
  }
  return result;
}

export interface NightReport {
  since: string;
  runs: { jobTitle: string; projectId: string; projectName: string; status: string; startedAt: string; error: string | null }[];
  counts: { done: number; review: number; failed: number; pending: number; cancelled: number };
  pausedJobs: { id: string; title: string; reason: string }[];
}

/** Informe operativo (§50): qué se hizo anoche, resultados, problemas y decisiones pendientes. */
export function nightReport(db: Db, now = new Date()): NightReport {
  const win = getSetting(db, 'autonomy.window');
  const since = nightStart(now, win.from).toISOString();
  const runs = getRows<{ title: string; project_id: string; project_name: string; status: string; started_at: string; last_error: string | null }>(
    db,
    `SELECT j.title, j.project_id, p.name AS project_name, t.status, nr.started_at, t.last_error
       FROM night_runs nr JOIN night_jobs j ON j.id = nr.job_id JOIN projects p ON p.id = j.project_id JOIN tasks t ON t.id = nr.task_id
      WHERE nr.started_at >= ? ORDER BY nr.started_at`,
    since,
  );
  const counts = { done: 0, review: 0, failed: 0, pending: 0, cancelled: 0 };
  for (const r of runs) {
    if (r.status === 'succeeded') counts.done++;
    else if (r.status === 'needs_review') counts.review++;
    else if (r.status === 'failed') counts.failed++;
    else if (r.status === 'cancelled') counts.cancelled++;
    else counts.pending++;
  }
  return {
    since,
    runs: runs.map((r) => ({ jobTitle: r.title, projectId: r.project_id, projectName: r.project_name, status: r.status, startedAt: r.started_at, error: r.last_error })),
    counts,
    pausedJobs: listJobs(db)
      .filter((j) => j.status === 'paused' && j.pausedReason)
      .map((j) => ({ id: j.id, title: j.title, reason: j.pausedReason })),
  };
}
