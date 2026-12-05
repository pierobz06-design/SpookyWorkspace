import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runAgentCli, type AgentRunner, type ErrorKind } from '../core/ai/adapters.ts';
import { AGENT_IDS, AGENT_INFO, saveQuota, type AgentId } from '../core/ai/agents.ts';
import { accessFor, buildPrompt, extractProposal, needsApproval, type HistoryItem, type Phase } from '../core/ai/prompt.ts';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { LeaseLostError, TaskQueue, type Task } from '../core/queue/taskQueue.ts';
import { indexEntity } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { messageAttachmentFiles } from './conversations.ts';
import { addEvent } from './events.ts';
import { getProject } from './projects.ts';

/**
 * Trabajador de respuestas del chat (Fase 4, modo directo y selección manual).
 * Toma de la cola persistente las tareas `chat.reply`, ejecuta la IA elegida con su CLI oficial,
 * transmite la respuesta en vivo, guarda la sesión del agente para retomarla (ahorro de tokens),
 * registra el consumo y clasifica los errores. Respeta la cancelación, la parada de emergencia,
 * el límite de agentes simultáneos y las IA desactivadas.
 */

const LEASE_MS = 120_000;
const HEARTBEAT_MS = 20_000;
const TICK_MS = 1500;
const STREAM_FLUSH_MS = 400;
const NON_RETRYABLE: ErrorKind[] = ['quota', 'auth', 'not_installed', 'cancelled', 'timeout'];

interface ReplyPayload {
  projectId: string;
  conversationId: string;
  messageId: string;
  agent?: AgentId;
  phase?: Phase;
}

export interface ReplyWorkerOptions {
  attachmentsDir: string;
  /** Ejecutor de agentes; en pruebas se sustituye por uno simulado. */
  runner?: AgentRunner;
  owner?: string;
  /** Cada cuánto se renueva el arrendamiento y se comprueba si hay que cancelar. */
  heartbeatMs?: number;
}

export class ReplyWorker {
  readonly #db: Db;
  readonly #queue: TaskQueue;
  readonly #runner: AgentRunner;
  readonly #attachmentsDir: string;
  readonly #owner: string;
  readonly #heartbeatMs: number;
  readonly #active = new Map<string, AbortController>();
  #timer: NodeJS.Timeout | null = null;
  #stopping = false;

  constructor(db: Db, options: ReplyWorkerOptions) {
    this.#db = db;
    this.#queue = new TaskQueue(db);
    this.#runner = options.runner ?? runAgentCli;
    this.#attachmentsDir = options.attachmentsDir;
    this.#owner = options.owner ?? `respuestas-${process.pid}`;
    this.#heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  }

  get activeCount(): number {
    return this.#active.size;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), TICK_MS);
    this.#timer.unref();
  }

  /** Intenta tomar una tarea; devuelve la promesa de su procesamiento (útil en pruebas). */
  tick(): Promise<void> | undefined {
    if (this.#stopping) return undefined;
    const max = getSetting(this.#db, 'agents.maxConcurrency');
    if (this.#active.size >= max) return undefined;
    const task = this.#queue.lease(this.#owner, LEASE_MS, ['chat.reply']);
    if (!task) return undefined;
    return this.#process(task);
  }

  async #process(task: Task): Promise<void> {
    const payload = task.payload as ReplyPayload;
    const agent: AgentId = payload.agent && (AGENT_IDS as readonly string[]).includes(payload.agent) ? payload.agent : getSetting(this.#db, 'agents.default');
    const phase: Phase = payload.phase === 'apply' ? 'apply' : 'answer';
    const controller = new AbortController();
    this.#active.set(task.id, controller);
    const started = Date.now();
    const runId = randomUUID();
    let replyId: string | null = null;

    const heartbeat = setInterval(() => {
      try {
        if (!this.#queue.heartbeat(task.id, this.#owner, LEASE_MS).continue) controller.abort();
      } catch {
        controller.abort();
      }
    }, this.#heartbeatMs);

    try {
      if (getSetting(this.#db, 'agents.disabled').includes(agent)) {
        this.#fail(task, null, `${AGENT_INFO[agent].name} está desactivada en Agentes IA.`, false);
        return;
      }
      const project = getProject(this.#db, payload.projectId);
      const message = getRow<{ content: string }>(this.#db, 'SELECT content FROM messages WHERE id = ?', payload.messageId);
      if (!message) {
        this.#fail(task, null, 'El mensaje ya no existe.', false);
        return;
      }
      const hasFolder = Boolean(project.path && project.folderExists);
      const access = accessFor(project.supervisionMode, phase, hasFolder);
      const cwd = hasFolder ? project.path! : path.join(this.#attachmentsDir, project.id);
      fs.mkdirSync(cwd, { recursive: true });

      const session = getRow<{ session_id: string }>(this.#db, 'SELECT session_id FROM agent_sessions WHERE conversation_id = ? AND agent = ?', payload.conversationId, agent);
      const history: HistoryItem[] = session
        ? []
        : getRows<HistoryItem & { id: string }>(
            this.#db,
            `SELECT id, role, author, content FROM messages WHERE conversation_id = ? AND id <> ? AND status IN ('complete', 'proposal', 'applied')
             ORDER BY created_at, rowid`,
            payload.conversationId,
            payload.messageId,
          );
      const attachments = messageAttachmentFiles(this.#db, payload.messageId, this.#attachmentsDir);
      const prompt = buildPrompt({
        agent,
        project: { name: project.name, kind: project.kind, instructions: project.instructions, hasFolder },
        cwd,
        mode: project.supervisionMode,
        phase,
        access,
        content: message.content,
        attachments: attachments.map((a) => ({ name: a.name, path: a.path })),
        history,
      });

      // Mensaje del asistente que se va llenando en vivo.
      replyId = randomUUID();
      const now = new Date().toISOString();
      run(
        this.#db,
        "INSERT INTO messages (id, conversation_id, role, content, author, created_at, status, meta) VALUES (?, ?, 'assistant', '', ?, ?, 'streaming', ?)",
        replyId,
        payload.conversationId,
        AGENT_INFO[agent].name,
        now,
        JSON.stringify({ agent, phase, access, runId, replyTo: payload.messageId }),
      );
      run(
        this.#db,
        "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at) VALUES (?, ?, ?, ?, ?, 'running', ?)",
        runId,
        task.id,
        project.id,
        agent,
        access,
        now,
      );
      audit(this.#db, { actor: AGENT_INFO[agent].name, action: 'agent.run', target: project.id, outcome: 'ok', details: { access, phase, resumed: Boolean(session) } });

      let pending: string | null = null;
      const flush = () => {
        if (pending !== null && replyId) run(this.#db, 'UPDATE messages SET content = ? WHERE id = ?', pending, replyId);
        pending = null;
      };
      const streamTimer = setInterval(flush, STREAM_FLUSH_MS);

      const attachmentDirs = attachments.length ? [path.join(this.#attachmentsDir, project.id)] : [];
      const result = await this.#runner(
        {
          agent,
          cwd,
          prompt,
          access,
          sessionId: session?.session_id ?? null,
          addDirs: attachmentDirs.filter((d) => d !== cwd),
          images: attachments.filter((a) => a.mime.startsWith('image/')).map((a) => a.path),
        },
        {
          onText: (text) => (pending = extractProposal(text).text),
          onSession: (id) => this.#saveSession(payload.conversationId, agent, id),
          onQuota: (windows) => saveQuota(this.#db, agent, windows, 'última respuesta'),
        },
        controller.signal,
      );
      clearInterval(streamTimer);
      pending = null;
      if (result.sessionId) this.#saveSession(payload.conversationId, agent, result.sessionId);

      const duration = Date.now() - started;
      const usage = [result.inputTokens, result.outputTokens, result.costUsdEstimated, duration];

      if (!result.ok || result.error) {
        const kind = result.error?.kind ?? 'other';
        const cancelled = kind === 'cancelled' || controller.signal.aborted;
        const partial = result.text ? `${extractProposal(result.text).text}\n\n— ` : '';
        run(this.#db, 'UPDATE messages SET content = ?, status = ? WHERE id = ?', `${partial}${result.error?.message ?? 'Error desconocido.'}`, cancelled ? 'cancelled' : 'error', replyId);
        run(
          this.#db,
          'UPDATE agent_runs SET status = ?, error_kind = ?, error = ?, input_tokens = ?, output_tokens = ?, cost_usd_estimated = ?, duration_ms = ?, ended_at = ? WHERE id = ?',
          cancelled ? 'cancelled' : 'failed',
          kind,
          result.error?.message ?? null,
          ...usage,
          new Date().toISOString(),
          runId,
        );
        if (cancelled) {
          try {
            this.#queue.acknowledgeCancel(task.id, this.#owner);
          } catch (e) {
            if (!(e instanceof LeaseLostError)) throw e;
          }
        } else {
          this.#fail(task, kind, result.error?.message ?? 'Error', !NON_RETRYABLE.includes(kind));
        }
        return;
      }

      const { text, proposal } = extractProposal(result.text);
      const status = proposal && needsApproval(project.supervisionMode) && phase === 'answer' && hasFolder ? 'proposal' : 'complete';
      run(this.#db, 'UPDATE messages SET content = ?, status = ? WHERE id = ?', text, status, replyId);
      run(
        this.#db,
        "UPDATE agent_runs SET status = 'succeeded', input_tokens = ?, output_tokens = ?, cost_usd_estimated = ?, duration_ms = ?, ended_at = ? WHERE id = ?",
        ...usage,
        new Date().toISOString(),
        runId,
      );
      run(this.#db, 'UPDATE conversations SET updated_at = ? WHERE id = ?', new Date().toISOString(), payload.conversationId);
      indexEntity(this.#db, 'message', `${project.id}:${payload.conversationId}:${replyId}`, AGENT_INFO[agent].name, text);
      addEvent(
        this.#db,
        project.id,
        phase === 'apply' ? 'agent.applied' : access === 'write' ? 'agent.worked' : 'agent.replied',
        phase === 'apply' ? `${AGENT_INFO[agent].name} aplicó el plan aprobado` : status === 'proposal' ? `${AGENT_INFO[agent].name} propuso cambios (pendiente de aprobación)` : `${AGENT_INFO[agent].name} respondió`,
        { durationMs: duration, access },
      );
      this.#queue.complete(task.id, this.#owner, { replyId, runId, status });
    } catch (error) {
      if (error instanceof LeaseLostError) return;
      const message = error instanceof Error ? error.message : String(error);
      if (replyId) run(this.#db, "UPDATE messages SET content = ?, status = 'error' WHERE id = ?", `No se pudo completar la respuesta: ${message}`, replyId);
      run(this.#db, "UPDATE agent_runs SET status = 'failed', error_kind = 'other', error = ?, ended_at = ? WHERE id = ? AND status = 'running'", message, new Date().toISOString(), runId);
      this.#fail(task, 'other', message, false);
    } finally {
      clearInterval(heartbeat);
      this.#active.delete(task.id);
    }
  }

  #saveSession(conversationId: string, agent: AgentId, sessionId: string): void {
    run(
      this.#db,
      `INSERT INTO agent_sessions (conversation_id, agent, session_id, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(conversation_id, agent) DO UPDATE SET session_id = excluded.session_id, updated_at = excluded.updated_at`,
      conversationId,
      agent,
      sessionId,
      new Date().toISOString(),
    );
  }

  #fail(task: Task, kind: ErrorKind | null, message: string, retryable: boolean): void {
    try {
      this.#queue.fail(task.id, this.#owner, kind ? `[${kind}] ${message}` : message, { retryable });
    } catch (e) {
      if (!(e instanceof LeaseLostError)) throw e;
    }
  }

  /** Detiene las respuestas en curso (cierre de la app). Las tareas quedan recuperables. */
  async stop(): Promise<void> {
    this.#stopping = true;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    for (const c of this.#active.values()) c.abort();
    const deadline = Date.now() + 5000;
    while (this.#active.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  }
}

/** Uso reciente de los agentes (para la página Agentes IA). */
export function recentAgentRuns(db: Db, limit = 30) {
  return getRows<{
    id: string;
    agent: AgentId;
    access: string;
    status: string;
    error_kind: string | null;
    input_tokens: number | null;
    output_tokens: number | null;
    cost_usd_estimated: number | null;
    duration_ms: number | null;
    started_at: string;
    project: string | null;
    project_id: string | null;
  }>(
    db,
    `SELECT r.id, r.agent, r.access, r.status, r.error_kind, r.input_tokens, r.output_tokens, r.cost_usd_estimated, r.duration_ms,
            r.started_at, r.project_id, p.name AS project
       FROM agent_runs r LEFT JOIN projects p ON p.id = r.project_id
      ORDER BY r.started_at DESC LIMIT ?`,
    Math.min(limit, 100),
  );
}
