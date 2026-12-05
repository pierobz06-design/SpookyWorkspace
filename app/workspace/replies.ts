import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runAgentCli, type AgentRunner, type ErrorKind } from '../core/ai/adapters.ts';
import { AGENT_IDS, AGENT_INFO, saveQuota, type AgentId } from '../core/ai/agents.ts';
import { accessFor, buildPrompt, extractProposal, needsApproval, type HistoryItem, type Phase } from '../core/ai/prompt.ts';
import { availability, budgetState, chooseAgent, recordFailure, recordSuccess, type AgentChoice } from '../core/ai/router.ts';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { LeaseLostError, TaskQueue, type Task } from '../core/queue/taskQueue.ts';
import { indexEntity } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { messageAttachmentFiles } from './conversations.ts';
import { ensureExtractedText } from '../core/docs/extract.ts';
import { snapshotUserEdits, touchedNotice, touchedUserEdits, writerBusy } from './editGuard.ts';
import { academicContext } from './academic.ts';
import { addEvent } from './events.ts';
import { getProject, type Project } from './projects.ts';
import { indexProjectAsync, repoMap } from './repoIndex.ts';
import { createMemory, extractMemoryProposals, memoriesForPrompt, skillsForPrompt } from './memory.ts';

/**
 * Trabajador de respuestas del chat (Fases 4 y 5).
 * Toma de la cola persistente las tareas `chat.reply` y:
 *  - elige la IA (manual o automática, con reglas deterministas),
 *  - respeta el presupuesto diario (la tarea espera, no falla),
 *  - ejecuta el CLI oficial y transmite la respuesta en vivo,
 *  - guarda la sesión del agente para retomarla (ahorro de tokens),
 *  - ante cuota, sesión o conexión, pausa esa IA (disyuntor) y otra continúa (relevo, máx. 2),
 *  - tras aplicar cambios, puede pedir una revisión independiente a OTRA IA,
 *  - registra el consumo y respeta cancelación, parada de emergencia y concurrencia.
 */

const LEASE_MS = 120_000;
const HEARTBEAT_MS = 20_000;
const TICK_MS = 1500;
const STREAM_FLUSH_MS = 400;
const NO_AGENT_RETRY_MS = 10 * 60_000;
/** Si otra IA está escribiendo en el mismo proyecto, la tarea espera su turno (§55). */
const WRITER_WAIT_MS = 30_000;
const MAX_FAILOVERS = 2;
const NON_RETRYABLE: ErrorKind[] = ['quota', 'auth', 'not_installed', 'cancelled', 'timeout'];
const FAILOVER_KINDS: ErrorKind[] = ['quota', 'auth', 'not_installed', 'network', 'timeout'];

interface ReplyPayload {
  projectId: string;
  conversationId: string;
  messageId: string;
  agent?: AgentChoice;
  phase?: Phase;
  /** IA que ya intentaron esta tarea y no pudieron (relevo). */
  failoverFrom?: AgentId[];
  /** IA que aplicó los cambios (para que la revisión la haga otra). */
  reviewOf?: AgentId;
}

export interface ReplyWorkerOptions {
  attachmentsDir: string;
  /** Ejecutor de agentes; en pruebas se sustituye por uno simulado. */
  runner?: AgentRunner;
  owner?: string;
  /** Cada cuánto se renueva el arrendamiento y se comprueba si hay que cancelar. */
  heartbeatMs?: number;
}

function tomorrowMidnight(now = new Date()): Date {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d;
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
    if (this.#active.size >= getSetting(this.#db, 'agents.maxConcurrency')) return undefined;
    // Presupuesto diario total alcanzado: las tareas esperan en la cola (control preventivo, §52).
    if (budgetState(this.#db, null).exceeded) return undefined;
    const task = this.#queue.lease(this.#owner, LEASE_MS, ['chat.reply']);
    if (!task) return undefined;
    return this.#process(task);
  }

  /** Decide qué IA atiende la tarea. null = ninguna disponible ahora. */
  #resolveAgent(payload: ReplyPayload, project: Project, content: string): { agent: AgentId; route: string | null } | null {
    const tried = payload.failoverFrom ?? [];
    const exclude = payload.reviewOf ? [...tried, payload.reviewOf] : tried;
    const hasFolder = Boolean(project.path && project.folderExists);
    const requested = payload.agent && payload.agent !== 'auto' && (AGENT_IDS as readonly string[]).includes(payload.agent) ? payload.agent : null;

    if (requested && !exclude.includes(requested)) {
      const avail = availability(this.#db)[requested];
      const relay = tried.length ? `Relevo: continúa ${AGENT_INFO[requested].name} (${tried.map((a) => AGENT_INFO[a].name).join(', ')} no pudo)` : null;
      if (avail.ok) return { agent: requested, route: relay };
      if (!getSetting(this.#db, 'agents.failover')) return { agent: requested, route: null };
      const alt = chooseAgent(this.#db, { content, projectKind: project.kind, hasFolder, exclude: [...exclude, requested] });
      return alt ? { agent: alt.agent, route: `${AGENT_INFO[requested].name} no está disponible (${avail.reason}); responde ${AGENT_INFO[alt.agent].name}` } : null;
    }
    const decision = chooseAgent(this.#db, { content, projectKind: project.kind, hasFolder, exclude });
    if (!decision) return null;
    if (payload.reviewOf) return { agent: decision.agent, route: `Revisión independiente: ${AGENT_INFO[decision.agent].name} revisa lo que aplicó ${AGENT_INFO[payload.reviewOf].name}` };
    if (tried.length) return { agent: decision.agent, route: `Relevo: continúa ${AGENT_INFO[decision.agent].name} (${tried.map((a) => AGENT_INFO[a].name).join(', ')} no pudo)` };
    return { agent: decision.agent, route: decision.reason };
  }

  async #process(task: Task): Promise<void> {
    const payload = task.payload as ReplyPayload;
    const phase: Phase = payload.phase === 'apply' || payload.phase === 'review' ? payload.phase : 'answer';
    const controller = new AbortController();
    this.#active.set(task.id, controller);
    const started = Date.now();
    const runId = randomUUID();
    let replyId: string | null = null;
    let agent: AgentId | null = null;

    const heartbeat = setInterval(() => {
      try {
        if (!this.#queue.heartbeat(task.id, this.#owner, LEASE_MS).continue) controller.abort();
      } catch {
        controller.abort();
      }
    }, this.#heartbeatMs);

    try {
      const project = getProject(this.#db, payload.projectId);
      const message = getRow<{ content: string }>(this.#db, 'SELECT content FROM messages WHERE id = ?', payload.messageId);
      if (!message) return this.#fail(task, null, 'El mensaje ya no existe.', false);

      // Presupuesto por proyecto: la tarea espera hasta mañana sin contarse como fallo.
      const budget = budgetState(this.#db, project.id);
      if (budget.projectExceeded) {
        this.#queue.defer(task.id, this.#owner, tomorrowMidnight(), `Presupuesto diario del proyecto alcanzado (${budget.projectLimit} respuestas).`);
        return;
      }

      const route = this.#resolveAgent(payload, project, message.content);
      if (!route) {
        // §10: si no hay IA disponible, la tarea se conserva y espera condiciones válidas.
        this.#queue.defer(task.id, this.#owner, new Date(Date.now() + NO_AGENT_RETRY_MS), 'Ninguna IA disponible ahora; se reintentará en 10 minutos.');
        return;
      }
      agent = route.agent;
      if (getSetting(this.#db, 'agents.disabled').includes(agent)) return this.#fail(task, null, `${AGENT_INFO[agent].name} está desactivada en Agentes IA.`, false);

      // La IA local (Ollama) no tiene herramientas: nunca escribe ni ve la carpeta (§14).
      const hasFolder = Boolean(project.path && project.folderExists) && agent !== 'local';
      const access = accessFor(project.supervisionMode, phase, hasFolder);
      const cwd = hasFolder ? project.path! : path.join(this.#attachmentsDir, project.id);
      fs.mkdirSync(cwd, { recursive: true });

      const session = getRow<{ session_id: string }>(this.#db, 'SELECT session_id FROM agent_sessions WHERE conversation_id = ? AND agent = ?', payload.conversationId, agent);
      const history: HistoryItem[] = session
        ? []
        : getRows<HistoryItem>(
            this.#db,
            `SELECT role, author, content FROM messages WHERE conversation_id = ? AND id <> ? AND status IN ('complete', 'proposal', 'applied')
             ORDER BY created_at, rowid`,
            payload.conversationId,
            payload.messageId,
          );
      const attachments = messageAttachmentFiles(this.#db, payload.messageId, this.#attachmentsDir);
      // Sesión nueva en un proyecto con carpeta: se actualiza el índice (incremental) y se entrega el mapa (§18).
      let map: string | null = null;
      if (!session && hasFolder) {
        await indexProjectAsync(this.#db, project);
        map = repoMap(this.#db, project.id, project.options.economy ? 3000 : 6000);
      }
      const prompt = buildPrompt({
        agent,
        project: { name: project.name, kind: project.kind, instructions: project.instructions, hasFolder },
        cwd,
        mode: project.supervisionMode,
        phase,
        access,
        content: message.content,
        // PDF, Word y PowerPoint: texto extraído junto al archivo para las IA que no los leen (§35).
        attachments: attachments.map((a) => ({ name: a.name, path: a.path, ...ensureExtractedText(a.path, a.name) })),
        history,
        economy: project.options.economy,
        takeoverFrom: payload.failoverFrom?.length ? payload.failoverFrom.map((a) => AGENT_INFO[a].name).join(' y ') : null,
        repoMap: map,
        memories: session ? null : memoriesForPrompt(this.#db, project.id, message.content, project.options.economy ? 1000 : 2000),
        skills: skillsForPrompt(this.#db, message.content),
        academic: project.kind === 'academic' ? academicContext(this.#db, project.id) : null,
      });

      // Turno por proyecto (§55): una sola IA escribe a la vez. Comprobación y registro sin esperas
      // intermedias, para que dos trabajadores no entren a la vez.
      if (access === 'write' && writerBusy(this.#db, project.id)) {
        this.#queue.defer(task.id, this.#owner, new Date(Date.now() + WRITER_WAIT_MS), 'Otra IA está modificando este proyecto: espera su turno.');
        return;
      }
      // Ediciones recientes del usuario: se anotan para avisar si la IA las toca.
      const userEdits = access === 'write' && hasFolder ? snapshotUserEdits(this.#db, project.id, cwd) : new Map<string, string>();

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
        JSON.stringify({ agent, phase, access, runId, replyTo: payload.messageId, ...(route.route ? { route: route.route } : {}), economy: project.options.economy }),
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
      audit(this.#db, { actor: AGENT_INFO[agent].name, action: 'agent.run', target: project.id, outcome: 'ok', details: { access, phase, resumed: Boolean(session), route: route.route } });

      let pending: string | null = null;
      const flush = () => {
        if (pending !== null && replyId) run(this.#db, 'UPDATE messages SET content = ? WHERE id = ?', pending, replyId);
        pending = null;
      };
      const streamTimer = setInterval(flush, STREAM_FLUSH_MS);
      const currentAgent = agent;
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
          economy: project.options.economy,
          webSearch: project.kind === 'research' && agent === 'claude',
          ...(agent === 'local' ? { model: getSetting(this.#db, 'agents.localModel') } : {}),
        },
        {
          onText: (text) => (pending = extractMemoryProposals(extractProposal(text).text).text),
          onSession: (id) => this.#saveSession(payload.conversationId, currentAgent, id),
          onQuota: (windows) => saveQuota(this.#db, currentAgent, windows, 'última respuesta'),
        },
        controller.signal,
      );
      clearInterval(streamTimer);
      pending = null;
      const touched = userEdits.size ? touchedUserEdits(cwd, userEdits) : [];
      const noteTouched = () => {
        if (!touched.length || !replyId) return;
        run(this.#db, "UPDATE messages SET content = content || ?, meta = json_set(meta, '$.userEditsTouched', json(?)) WHERE id = ?", touchedNotice(touched), JSON.stringify(touched), replyId);
      };
      if (touched.length) {
        addEvent(this.#db, project.id, 'agent.touched_user_edits', `${AGENT_INFO[agent].name} modificó archivos que editaste hace poco: revisa tus cambios`, { files: touched.slice(0, 50) });
        audit(this.#db, { actor: AGENT_INFO[agent].name, action: 'agent.touched_user_edits', target: project.id, outcome: 'ok', details: { files: touched.length } });
      }
      if (result.sessionId) this.#saveSession(payload.conversationId, agent, result.sessionId);
      const duration = Date.now() - started;
      const usage = [result.inputTokens, result.outputTokens, result.costUsdEstimated, duration];

      if (!result.ok || result.error) {
        const kind = result.error?.kind ?? 'other';
        const cancelled = kind === 'cancelled' || controller.signal.aborted;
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
          run(this.#db, "UPDATE messages SET content = ?, status = 'cancelled' WHERE id = ?", `${result.text ? `${extractProposal(result.text).text}\n\n— ` : ''}${result.error?.message ?? 'Detenida.'}`, replyId);
          noteTouched();
          try {
            this.#queue.acknowledgeCancel(task.id, this.#owner);
          } catch (e) {
            if (!(e instanceof LeaseLostError)) throw e;
          }
          return;
        }
        const pause = recordFailure(this.#db, agent, kind);
        if (this.#tryFailover(task, payload, agent, kind, replyId, result.error?.message ?? '', pause?.reason ?? null)) return;
        const partial = result.text ? `${extractProposal(result.text).text}\n\n— ` : '';
        run(this.#db, "UPDATE messages SET content = ?, status = 'error' WHERE id = ?", `${partial}${result.error?.message ?? 'Error desconocido.'}`, replyId);
        noteTouched();
        this.#fail(task, kind, result.error?.message ?? 'Error', !NON_RETRYABLE.includes(kind));
        return;
      }

      recordSuccess(this.#db, agent);
      const proposalParts = extractProposal(result.text);
      const proposal = proposalParts.proposal;
      const memoryParts = extractMemoryProposals(proposalParts.text);
      const text = memoryParts.text;
      // Aprendizaje supervisado (§21): lo que la IA propone recordar queda pendiente de validación.
      let learned = 0;
      for (const content of memoryParts.proposals) {
        try {
          createMemory(this.#db, { scope: 'project', projectId: project.id, kind: 'project', content, source: 'agent', sourceAgent: AGENT_INFO[agent].name, sourceMessageId: replyId, evidence: `Propuesto por ${AGENT_INFO[agent].name} en el chat del proyecto` }, AGENT_INFO[agent].name);
          learned++;
        } catch {
          /* p. ej. parecía un secreto: se descarta */
        }
      }
      if (learned) run(this.#db, "UPDATE messages SET meta = json_set(meta, '$.memoryProposals', ?) WHERE id = ?", learned, replyId);
      const status = proposal && needsApproval(project.supervisionMode) && phase === 'answer' && hasFolder ? 'proposal' : 'complete';
      run(this.#db, 'UPDATE messages SET content = ?, status = ? WHERE id = ?', text, status, replyId);
      noteTouched();
      run(
        this.#db,
        "UPDATE agent_runs SET status = 'succeeded', input_tokens = ?, output_tokens = ?, cost_usd_estimated = ?, duration_ms = ?, ended_at = ? WHERE id = ?",
        ...usage,
        new Date().toISOString(),
        runId,
      );
      run(this.#db, 'UPDATE conversations SET updated_at = ? WHERE id = ?', new Date().toISOString(), payload.conversationId);
      indexEntity(this.#db, 'message', `${project.id}:${payload.conversationId}:${replyId}`, AGENT_INFO[agent].name, text);
      const name = AGENT_INFO[agent].name;
      addEvent(
        this.#db,
        project.id,
        phase === 'apply' ? 'agent.applied' : phase === 'review' ? 'agent.reviewed' : access === 'write' ? 'agent.worked' : 'agent.replied',
        phase === 'apply'
          ? `${name} aplicó el plan aprobado`
          : phase === 'review'
            ? `${name} hizo una revisión independiente`
            : status === 'proposal'
              ? `${name} propuso cambios (pendiente de aprobación)`
              : `${name} respondió`,
        { durationMs: duration, access, ...(route.route ? { route: route.route } : {}) },
      );
      this.#queue.complete(task.id, this.#owner, { replyId, runId, status, agent });

      // Revisión independiente (§11): tras aplicar cambios, otra IA los revisa en solo lectura.
      if ((phase === 'apply' || (phase === 'answer' && access === 'write')) && project.options.collabReview) this.#enqueueReview(project, payload.conversationId, agent, text);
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

  /** Relevo: la tarea pasa a otra IA disponible. Devuelve true si se hizo. */
  #tryFailover(task: Task, payload: ReplyPayload, agent: AgentId, kind: ErrorKind, replyId: string, errorMessage: string, pauseReason: string | null): boolean {
    if (!FAILOVER_KINDS.includes(kind) || !getSetting(this.#db, 'agents.failover')) return false;
    const tried = [...(payload.failoverFrom ?? []), agent];
    if (tried.length > MAX_FAILOVERS) return false;
    const project = getProject(this.#db, payload.projectId);
    const content = getRow<{ content: string }>(this.#db, 'SELECT content FROM messages WHERE id = ?', payload.messageId)?.content ?? '';
    const next = chooseAgent(this.#db, { content, projectKind: project.kind, hasFolder: Boolean(project.path && project.folderExists), exclude: payload.reviewOf ? [...tried, payload.reviewOf] : tried });
    if (!next) return false;
    const name = AGENT_INFO[agent].name;
    transaction(this.#db, () => {
      run(
        this.#db,
        "UPDATE messages SET content = ?, status = 'error' WHERE id = ?",
        `${errorMessage}\n\nContinúa ${AGENT_INFO[next.agent].name} automáticamente.${pauseReason ? ` ${name} queda en pausa: ${pauseReason.toLowerCase()}.` : ''}`,
        replyId,
      );
      this.#queue.complete(task.id, this.#owner, { failover: true, from: agent, to: next.agent });
      const { task: nextTask } = this.#queue.enqueue({
        kind: 'chat.reply',
        idempotencyKey: `chat.reply:${payload.messageId}:relevo:${tried.length}`,
        payload: { ...payload, title: `${AGENT_INFO[next.agent].name} continúa la tarea de ${name}`, agent: next.agent, failoverFrom: tried },
        resumePolicy: payload.phase === 'apply' ? 'verify' : 'retry',
      });
      run(this.#db, 'UPDATE messages SET task_id = ? WHERE id = ?', nextTask.id, payload.messageId);
    });
    addEvent(this.#db, payload.projectId, 'agent.failover', `${name} no pudo (${kind}); continúa ${AGENT_INFO[next.agent].name}`);
    audit(this.#db, { actor: 'sistema', action: 'agent.failover', target: payload.projectId, outcome: 'ok', details: { from: agent, to: next.agent, kind } });
    return true;
  }

  #enqueueReview(project: Project, conversationId: string, applier: AgentId, applyText: string): void {
    const reviewer = chooseAgent(this.#db, { content: 'revisa el código', projectKind: project.kind, hasFolder: true, exclude: [applier] });
    if (!reviewer) {
      addEvent(this.#db, project.id, 'agent.review_skipped', 'Revisión independiente pendiente: no hay otra IA disponible');
      return;
    }
    const messageId = randomUUID();
    transaction(this.#db, () => {
      run(
        this.#db,
        "INSERT INTO messages (id, conversation_id, role, content, created_at, meta) VALUES (?, ?, 'system', ?, ?, ?)",
        messageId,
        conversationId,
        `Revisión independiente: revisa los cambios que acaba de aplicar ${AGENT_INFO[applier].name}. Su resumen fue:\n${applyText.slice(0, 3000)}`,
        new Date().toISOString(),
        JSON.stringify({ agent: reviewer.agent, review: true }),
      );
      const { task } = this.#queue.enqueue({
        kind: 'chat.reply',
        idempotencyKey: `chat.review:${messageId}`,
        payload: { title: `${AGENT_INFO[reviewer.agent].name} revisa los cambios de ${AGENT_INFO[applier].name}`, projectId: project.id, conversationId, messageId, agent: 'auto', phase: 'review', reviewOf: applier },
        resumePolicy: 'retry',
      });
      run(this.#db, 'UPDATE messages SET task_id = ? WHERE id = ?', task.id, messageId);
    });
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
