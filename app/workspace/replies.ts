import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runAgentCli, type AgentRunner, type ErrorKind } from '../core/ai/adapters.ts';
import { AGENT_IDS, AGENT_INFO, saveQuota, type AgentId } from '../core/ai/agents.ts';
import { accessFor, buildPrompt, extractProposal, needsApproval, type HistoryItem, type Phase } from '../core/ai/prompt.ts';
import { availability, budgetState, chooseAgent, chooseForRole, recordFailure, recordSuccess, type AgentChoice, type TeamRole } from '../core/ai/router.ts';
import { needsWeb } from '../core/ai/triage.ts';
import { assessWork } from '../core/ai/triage.ts';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { LeaseLostError, TaskQueue, type Task } from '../core/queue/taskQueue.ts';
import { indexEntity } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { messageAttachmentFiles } from './conversations.ts';
import { ensureExtractedText } from '../core/docs/extract.ts';
import { snapshotUserEdits, touchedNotice, touchedUserEdits, writerBusy } from './editGuard.ts';
import { academicContext } from './academic.ts';
import { nightObjective } from './autonomy.ts';
import type { CommandRunner } from './runner.ts';
import {
  awaitingTeam,
  collectChanges,
  createTeam,
  detectTests,
  dropSnapshot,
  getTeam,
  MAX_FIX_ROUNDS,
  needsPlan,
  needsReview,
  parsePlan,
  parseVerdict,
  preferredAgent,
  roleFor,
  runTests,
  takeSnapshot,
  teamContext,
  updateTeam,
  type TeamRun,
} from './team.ts';
import { addEvent } from './events.ts';
import { getProject, type Project } from './projects.ts';
import { indexProjectAsync, repoMap } from './repoIndex.ts';
import { addLesson, extractLessons, lessonsFile, lessonsForPrompt } from './lessons.ts';
import { createMemory, extractMemoryProposals, memoriesForPrompt, skillsForPrompt } from './memory.ts';

/**
 * Trabajador de respuestas del chat (Fases 4 y 5).
 * Toma de la cola persistente las tareas `chat.reply` y:
 *  - elige la IA (manual o automática, con reglas deterministas),
 *  - respeta el presupuesto diario (la tarea espera, no falla),
 *  - ejecuta el CLI oficial y transmite la respuesta en vivo,
 *  - guarda la sesión del agente para retomarla (ahorro de tokens),
 *  - ante cuota, sesión o conexión, pausa esa IA (disyuntor) y otra continúa (relevo, máx. 2),
 *  - en modo Auto reparte el trabajo entre las IA (team.ts): plan, ejecución, pruebas, revisión y corrección,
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
  teamId?: string;
}

const PHASES: readonly Phase[] = ['answer', 'plan', 'apply', 'review', 'fix'];

/** Qué hace la IA en esta etapa, para mostrarlo en el chat. */
function stageLabel(team: TeamRun, phase: Phase): string {
  if (team.profile === 'web' && phase === 'plan') return 'Investiga el negocio';
  if (team.profile === 'web' && phase === 'apply') return 'Elige el diseño y escribe los textos';
  if (phase === 'plan') return 'Planifica';
  if (phase === 'apply') return team.steps.length > 1 ? `Aplica el paso ${team.step + 1} de ${team.steps.length}` : 'Aplica el plan';
  if (phase === 'review') return `Revisa lo que hizo ${team.writers.map((a) => AGENT_INFO[a].name).join(' y ')}`;
  if (phase === 'fix') return `Corrige (${team.round} de ${MAX_FIX_ROUNDS})`;
  return 'Se encarga de la tarea';
}

/** Lo que la app hace por su cuenta en una demo web. */
export interface WebHooks {
  /** Deja en la carpeta lo que publica la web actual del negocio, antes de investigar. */
  material: (db: Db, project: Project, signal: AbortSignal) => Promise<void>;
  /** Petición corta de cada etapa: solo lo que esa IA necesita. */
  prompt: (db: Db, project: Project, team: TeamRun, phase: Phase) => { text: string; images: string[] };
  /** Guarda lo investigado y, si faltan fotos propias, descarga algunas con licencia libre. */
  research: (project: Project, notes: string, queries: string[], signal: AbortSignal) => Promise<void>;
  /** Valida la ficha de diseño, pinta la web y la audita. `text` es lo que se muestra en el chat. */
  build: (db: Db, project: Project, answer: string, signal: AbortSignal) => Promise<BuildResult>;
  /** Aplica cambios exactos de texto y vuelve a pintar y auditar. Null si no se pudo: corrige la IA. */
  edit: (db: Db, project: Project, edits: TextEdit[], signal: AbortSignal) => Promise<BuildResult | null>;
}
export interface BuildResult {
  ok: boolean;
  output: string;
  text: string;
}
export interface TextEdit {
  from: string;
  to: string;
}
/** Cambios de texto que pide quien revisa una web: [[CAMBIO: actual => nuevo]]. */
const EDIT_MARKER = /\[\[CAMBIO:\s*([^\n]+?)\s*=>\s*([^\n]+?)\s*\]\]/g;
export function extractEdits(text: string): { text: string; edits: TextEdit[] } {
  const bare = (s: string) => s.replace(/^[«"“](.*)[»"”]$/, '$1');
  const edits = [...text.matchAll(EDIT_MARKER)].map((m) => ({ from: bare(m[1]!), to: bare(m[2]!) }));
  return { text: text.replace(EDIT_MARKER, (_, a: string, b: string) => (bare(b) === 'QUITAR' ? `Quitar «${bare(a)}».` : `Cambiar «${bare(a)}» por «${bare(b)}».`)).trim(), edits };
}
const WEB_AUDIT = 'auditoría web de la app';

/** Fotos que pide el plan de una web: [[FOTOS: búsqueda 1; búsqueda 2]]. */
const PHOTOS_MARKER = /\[\[FOTOS:\s*([^\]]{3,400})\]\]/gi;
export function extractPhotos(text: string): { text: string; queries: string[] } {
  const queries = [...text.matchAll(PHOTOS_MARKER)].flatMap((m) => m[1]!.split(';')).map((q) => q.trim()).filter((q) => q.length >= 3).slice(0, 5);
  return { text: text.replace(PHOTOS_MARKER, '').trim(), queries };
}

interface Assignment {
  payload: ReplyPayload;
  project: Project;
  content: string;
  phase: Phase;
  team: TeamRun | null;
}

export interface ReplyWorkerOptions {
  attachmentsDir: string;
  /** Ejecutor de comandos del proyecto, para las pruebas del equipo. */
  commands?: CommandRunner;
  web?: WebHooks;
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
  readonly #commands: CommandRunner | undefined;
  readonly #web: WebHooks | undefined;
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
    this.#commands = options.commands;
    this.#web = options.web;
    this.#owner = options.owner ?? `respuestas-${process.pid}`;
    this.#heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  }

  get activeCount(): number {
    return this.#active.size;
  }

  start(): void {
    if (this.#timer) return;
    this.#cleanSnapshots();
    this.#timer = setInterval(() => {
      try {
        this.tick()?.catch((error: unknown) => console.error('Error al procesar una respuesta:', error));
      } catch (error) {
        console.error('Error al tomar una tarea:', error);
      }
    }, TICK_MS);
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

  /** Copias previas de los trabajos ya cerrados (o abandonados hace más de una semana). */
  #cleanSnapshots(): void {
    const root = path.dirname(this.#teamDir('x'));
    if (!fs.existsSync(root)) return;
    for (const id of fs.readdirSync(root)) {
      const row = getRow<{ status: string; updated_at: string }>(this.#db, 'SELECT status, updated_at FROM team_runs WHERE id = ?', id);
      const old = !row || Date.now() - Date.parse(row.updated_at) > 7 * 24 * 60 * 60_000;
      if (old || row.status === 'done' || row.status === 'stopped') dropSnapshot(path.join(root, id));
    }
  }

  #teamDir(teamId: string): string {
    return path.join(path.dirname(this.#attachmentsDir), 'equipo', teamId);
  }

  /** Elige con las reglas del papel (equipo o revisión) o, si no lo hay, según la petición. */
  #pick(a: Assignment, exclude: AgentId[]): { agent: AgentId; reason: string } | null {
    const role: TeamRole | null = a.team ? roleFor(a.team, a.phase) : a.phase === 'review' ? 'review' : a.phase === 'apply' ? 'execute' : null;
    const blocked: AgentId[] = [...exclude, ...(a.payload.reviewOf ? [a.payload.reviewOf] : []), ...(a.team && a.phase === 'review' ? a.team.writers : [])];
    if (role) {
      const agent = chooseForRole(this.#db, role, { exclude: blocked, prefer: a.team ? preferredAgent(a.team, a.phase) : null });
      return agent ? { agent, reason: a.team ? stageLabel(a.team, a.phase) : 'Elegida automáticamente para esta etapa' } : null;
    }
    const prefer = a.team ? preferredAgent(a.team, a.phase) : null;
    if (prefer && !blocked.includes(prefer) && availability(this.#db)[prefer].ok) return { agent: prefer, reason: stageLabel(a.team!, a.phase) };
    const hasFolder = Boolean(a.project.path && a.project.folderExists);
    const decision = chooseAgent(this.#db, { content: nightObjective(a.content) ?? a.content, projectKind: a.project.kind, hasFolder, exclude: blocked });
    return decision ? { agent: decision.agent, reason: a.team && a.phase !== 'answer' ? stageLabel(a.team, a.phase) : decision.reason } : null;
  }

  /** Decide qué IA atiende la tarea. null = ninguna disponible ahora. */
  #resolveAgent(a: Assignment): { agent: AgentId; route: string | null } | null {
    const { payload } = a;
    const tried = payload.failoverFrom ?? [];
    const names = tried.map((x) => AGENT_INFO[x].name).join(', ');
    const requested = payload.agent && payload.agent !== 'auto' && (AGENT_IDS as readonly string[]).includes(payload.agent) ? payload.agent : null;

    if (requested && !tried.includes(requested) && requested !== payload.reviewOf) {
      const avail = availability(this.#db)[requested];
      const relay = tried.length ? `Relevo: continúa ${AGENT_INFO[requested].name} (${names} no pudo)` : null;
      if (avail.ok) return { agent: requested, route: relay };
      if (!getSetting(this.#db, 'agents.failover')) return { agent: requested, route: null };
      const alt = this.#pick(a, [...tried, requested]);
      return alt ? { agent: alt.agent, route: `${AGENT_INFO[requested].name} no está disponible (${avail.reason}); responde ${AGENT_INFO[alt.agent].name}` } : null;
    }
    const decision = this.#pick(a, tried);
    if (!decision) return null;
    if (tried.length) return { agent: decision.agent, route: `Relevo: continúa ${AGENT_INFO[decision.agent].name} (${names} no pudo)` };
    if (payload.reviewOf) return { agent: decision.agent, route: `Revisión independiente: ${AGENT_INFO[decision.agent].name} revisa lo que aplicó ${AGENT_INFO[payload.reviewOf].name}` };
    return { agent: decision.agent, route: decision.reason };
  }

  /** Equipo de esta tarea: el que ya tenía, el plan que espera respuesta o uno nuevo si el encargo lo pide. */
  #teamFor(task: Task, payload: ReplyPayload, project: Project, message: { content: string; meta: string | null }): TeamRun | null {
    const known = payload.teamId ?? (message.meta ? (JSON.parse(message.meta) as { teamId?: string }).teamId : undefined);
    if (known) return getTeam(this.#db, known);
    const mode = project.supervisionMode;
    // El trabajo nocturno sigue siendo de una sola IA: así respeta su horario y su límite de ejecuciones.
    if (payload.agent !== 'auto' || (payload.phase ?? 'answer') !== 'answer' || !project.options.team || mode === 'audit' || nightObjective(message.content) !== null) return null;
    const hasFolder = Boolean(project.path && project.folderExists);
    const canWrite = hasFolder && mode !== 'conversation';
    let team = canWrite ? awaitingTeam(this.#db, payload.conversationId) : null;
    if (team) team = updateTeam(this.#db, team.id, { status: 'planning', taskId: task.id });
    else {
      const work = assessWork(message.content, project.kind, hasFolder);
      const teamwork = work.kind === 'code' ? canWrite : work.kind === 'research' && work.size === 'large' && project.options.collabReview;
      if (!teamwork) return null;
      team = createTeam(this.#db, { projectId: project.id, conversationId: payload.conversationId, messageId: payload.messageId, taskId: task.id, request: message.content, work });
    }
    run(this.#db, "UPDATE messages SET meta = json_set(coalesce(meta, '{}'), '$.teamId', ?) WHERE id = ?", team.id, payload.messageId);
    return team;
  }

  async #process(task: Task): Promise<void> {
    const payload = task.payload as ReplyPayload;
    let phase: Phase = payload.phase && PHASES.includes(payload.phase) ? payload.phase : 'answer';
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
      const message = getRow<{ content: string; meta: string | null }>(this.#db, 'SELECT content, meta FROM messages WHERE id = ?', payload.messageId);
      if (!message) return this.#fail(task, null, 'El mensaje ya no existe.', false);

      // Presupuesto por proyecto: la tarea espera hasta mañana sin contarse como fallo.
      const budget = budgetState(this.#db, project.id);
      if (budget.projectExceeded) {
        this.#queue.defer(task.id, this.#owner, tomorrowMidnight(), `Presupuesto diario del proyecto alcanzado (${budget.projectLimit} respuestas).`);
        return;
      }

      let team = this.#teamFor(task, payload, project, message);
      if (team && phase === 'answer' && needsPlan(team)) phase = 'plan';
      const route = this.#resolveAgent({ payload, project, content: message.content, phase, team });
      if (!route) {
        // §10: si no hay IA disponible, la tarea se conserva y espera condiciones válidas.
        this.#queue.defer(task.id, this.#owner, new Date(Date.now() + NO_AGENT_RETRY_MS), 'Ninguna IA disponible ahora; se reintentará en 10 minutos.');
        return;
      }
      agent = route.agent;
      if (getSetting(this.#db, 'agents.disabled').includes(agent)) return this.#fail(task, null, `${AGENT_INFO[agent].name} está desactivada en Agentes IA.`, false);

      const hasFolder = Boolean(project.path && project.folderExists);
      // En una web demo ninguna IA toca los archivos: la app pinta la web con la ficha que devuelven.
      const web = team?.profile === 'web' && phase !== 'answer' && hasFolder ? (this.#web ?? null) : null;
      const access = web || (team?.kind === 'text' && phase === 'fix') ? 'read' : accessFor(project.supervisionMode, phase, hasFolder);
      const cwd = hasFolder ? project.path! : path.join(this.#attachmentsDir, project.id);
      fs.mkdirSync(cwd, { recursive: true });

      // Quien revisa empieza de cero: juicio independiente y sin arrastrar toda la conversación.
      const session =
        phase === 'review' || web
          ? undefined
          : getRow<{ session_id: string; updated_at: string }>(this.#db, 'SELECT session_id, updated_at FROM agent_sessions WHERE conversation_id = ? AND agent = ?', payload.conversationId, agent);
      const handoff = team !== null && (phase === 'apply' || phase === 'fix' || phase === 'review');
      const history: HistoryItem[] = handoff || phase === 'review'
        ? []
        : session
          ? this.#newsSince(payload, agent, session.updated_at)
          : getRows<HistoryItem>(
            this.#db,
            `SELECT role, author, content FROM messages WHERE conversation_id = ? AND id <> ? AND status IN ('complete', 'proposal', 'applied')
             ORDER BY created_at, rowid`,
            payload.conversationId,
            payload.messageId,
          );
      // El equipo trabaja sobre el encargo original: sus adjuntos (rúbrica, imágenes) acompañan a cada IA nueva.
      const attachments = messageAttachmentFiles(this.#db, handoff && !session ? team!.messageId : payload.messageId, this.#attachmentsDir);
      if (web && phase === 'plan') {
        await web.material(this.#db, project, controller.signal);
        if (controller.signal.aborted) {
          this.#queue.acknowledgeCancel(task.id, this.#owner);
          return;
        }
      }
      // Sesión nueva en un proyecto con carpeta: se actualiza el índice (incremental) y se entrega el mapa (§18).
      let map: string | null = null;
      if (!session && hasFolder && phase !== 'review' && !web) {
        await indexProjectAsync(this.#db, project);
        map = repoMap(this.#db, project.id, project.options.economy || handoff ? 3000 : 6000);
      }
      const snapshotDir = team ? this.#teamDir(team.id) : null;
      const context =
        team && handoff && !web
          ? teamContext(team, phase, {
              knowsPlan: Boolean(session) && (phase === 'fix' ? team.writers.includes(agent) : team.planner === agent),
              ...(phase === 'review' ? (team.kind === 'text' ? { answer: team.plan } : { changes: await collectChanges(snapshotDir!, cwd) }) : {}),
            })
          : null;
      const request = team?.request ?? nightObjective(message.content) ?? message.content;
      const recent = project.kind === 'research' || needsWeb(request);
      const short = web ? web.prompt(this.#db, project, team!, phase) : null;
      const economy = project.options.economy || (web !== null && (phase === 'plan' || phase === 'review'));
      const prompt = short?.text ?? buildPrompt({
        agent,
        webToday: recent ? new Date().toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' }) : null,
        project: { name: project.name, kind: project.kind, instructions: project.instructions, hasFolder },
        cwd,
        mode: project.supervisionMode,
        phase,
        access,
        content: message.content,
        // PDF, Word y PowerPoint: texto extraído junto al archivo para las IA que no los leen (§35).
        attachments: attachments.map((a) => ({ name: a.name, path: a.path, ...ensureExtractedText(a.path, a.name) })),
        history,
        historyIsNews: Boolean(session),
        team: context,
        economy: project.options.economy,
        takeoverFrom: payload.failoverFrom?.length ? payload.failoverFrom.map((a) => AGENT_INFO[a].name).join(' y ') : null,
        repoMap: map,
        memories: session ? null : memoriesForPrompt(this.#db, project.id, message.content, project.options.economy ? 1000 : 2000),
        skills: skillsForPrompt(this.#db, message.content),
        lessons: !session && project.kind === 'software' && hasFolder && ['answer', 'plan', 'apply'].includes(phase) ? lessonsForPrompt(lessonsFile(this.#attachmentsDir)) : null,
        askLesson: project.kind === 'software' && access === 'write',
        academic: project.kind === 'academic' ? academicContext(this.#db, project.id) : null,
      });

      // Turno por proyecto (§55): una sola IA escribe a la vez. Comprobación y registro sin esperas
      // intermedias, para que dos trabajadores no entren a la vez.
      if (access === 'write' && writerBusy(this.#db, project.id)) {
        this.#queue.defer(task.id, this.#owner, new Date(Date.now() + WRITER_WAIT_MS), 'Otra IA está modificando este proyecto: espera su turno.');
        return;
      }
      // Copia previa al primer cambio: de ella salen los cambios exactos que verá quien revise.
      if (team && access === 'write' && snapshotDir) await takeSnapshot(snapshotDir, cwd);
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
        JSON.stringify({ agent, phase, access, runId, replyTo: payload.messageId, ...(route.route ? { route: route.route } : {}), ...(team ? { teamId: team.id } : {}), economy }),
      );
      run(
        this.#db,
        "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at, team_id, role) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)",
        runId,
        task.id,
        project.id,
        agent,
        access,
        now,
        team?.id ?? null,
        team ? phase : null,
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
          images: short?.images ?? attachments.filter((a) => a.mime.startsWith('image/')).map((a) => a.path),
          economy,
          webSearch: project.kind === 'research' && agent === 'claude',
          closed: web !== null && phase !== 'plan',
        },
        {
          onText: (text) => (pending = web && (phase === 'apply' || phase === 'fix') ? 'Preparando el diseño…' : this.#visible(text, phase)),
          onSession: (id) => {
            if (phase !== 'review' && !web) this.#saveSession(payload.conversationId, currentAgent, id);
          },
          onQuota: (windows) => saveQuota(this.#db, currentAgent, windows, 'última respuesta'),
        },
        controller.signal,
      ).finally(() => clearInterval(streamTimer));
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
      if (result.sessionId && phase !== 'review' && !web) this.#saveSession(payload.conversationId, agent, result.sessionId);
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
            // Al cerrar la app sin que el usuario la cancelara, la tarea sigue pendiente para la próxima vez.
            if (this.#stopping && !this.#queue.get(task.id)?.cancelRequested && !getSetting(this.#db, 'system.emergencyStop')) this.#queue.defer(task.id, this.#owner, new Date(), 'Interrumpida al cerrar la aplicación; continuará al abrirla.');
            else this.#queue.acknowledgeCancel(task.id, this.#owner);
          } catch (e) {
            if (!(e instanceof LeaseLostError)) throw e;
          }
          return;
        }
        const pause = recordFailure(this.#db, agent, kind);
        if (this.#tryFailover(task, { payload, project, content: message.content, phase, team }, agent, kind, replyId, result.error?.message ?? '', pause?.reason ?? null)) return;
        const partial = result.text ? `${extractProposal(result.text).text}\n\n— ` : '';
        run(this.#db, "UPDATE messages SET content = ?, status = 'error' WHERE id = ?", `${partial}${result.error?.message ?? 'Error desconocido.'}`, replyId);
        noteTouched();
        this.#fail(task, kind, result.error?.message ?? 'Error', !NON_RETRYABLE.includes(kind));
        return;
      }

      recordSuccess(this.#db, agent);
      const proposalParts = extractProposal(result.text);
      const proposal = proposalParts.proposal;
      const lessonParts = extractLessons(proposalParts.text);
      if (project.kind === 'software' && access === 'write') for (const l of lessonParts.lessons) addLesson(this.#db, lessonsFile(this.#attachmentsDir), l);
      const memoryParts = extractMemoryProposals(lessonParts.text);
      const verdict = phase === 'review' && team ? parseVerdict(memoryParts.text) : null;
      const photos = team?.profile === 'web' && phase === 'plan' ? extractPhotos(memoryParts.text) : null;
      const planned = parsePlan(photos?.text ?? memoryParts.text);
      const built = web && (phase === 'apply' || phase === 'fix') ? await web.build(this.#db, project, result.text, controller.signal) : null;
      const review = web && verdict ? extractEdits(verdict.text) : null;
      const text = built ? built.text : review ? review.text : verdict ? verdict.text : planned.plan;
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
      const status = proposal && needsApproval(project.supervisionMode) && (phase === 'answer' || phase === 'plan') && hasFolder ? 'proposal' : 'complete';
      const tests = team && status === 'proposal' ? detectTests(this.#db, project, true) : null;
      const shown = tests ? `${text}\n\nAl terminar, la app ejecutará las pruebas: ${tests.command}` : text;
      run(this.#db, 'UPDATE messages SET content = ?, status = ? WHERE id = ?', shown, status, replyId);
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
        phase === 'apply' ? 'agent.applied' : phase === 'fix' ? 'agent.fixed' : phase === 'review' ? 'agent.reviewed' : access === 'write' ? 'agent.worked' : 'agent.replied',
        phase === 'apply'
          ? `${name} aplicó el plan${team && team.steps.length > 1 ? ` (paso ${team.step + 1} de ${team.steps.length})` : ' aprobado'}`
          : phase === 'fix'
            ? `${name} corrigió lo que pidió la revisión`
          : phase === 'review'
            ? `${name} hizo una revisión independiente`
            : status === 'proposal'
              ? `${name} propuso cambios (pendiente de aprobación)`
              : `${name} respondió`,
        { durationMs: duration, access, ...(route.route ? { route: route.route } : {}) },
      );
      if (team) {
        const next = await this.#nextStage({ team, project, phase, agent, access, text, steps: planned.steps, proposal, photos: photos?.queries ?? [], built, edits: review?.edits ?? [], verdict: verdict?.result ?? null, replyId, message: message.content, tests, cwd, signal: controller.signal });
        if (controller.signal.aborted) {
          this.#queue.acknowledgeCancel(task.id, this.#owner);
          return;
        }
        transaction(this.#db, () => {
          this.#queue.complete(task.id, this.#owner, { replyId, runId, status, agent });
          team = next();
        });
        if (team.status === 'done' || team.status === 'stopped') dropSnapshot(this.#teamDir(team.id));
        return;
      }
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

  /** Texto mientras se escribe, sin las marcas internas. */
  #visible(text: string, phase: Phase): string {
    const clean = extractMemoryProposals(extractLessons(extractProposal(text).text).text).text;
    return phase === 'review' ? extractEdits(parseVerdict(clean).text).text : extractPhotos(parsePlan(clean).plan).text;
  }

  /** Lo que dijeron el usuario y otras IA después del último turno de esta (su sesión no lo conoce). */
  #newsSince(payload: ReplyPayload, agent: AgentId, since: string): HistoryItem[] {
    const items = getRows<HistoryItem>(
      this.#db,
      `SELECT role, author, content FROM messages WHERE conversation_id = ? AND id <> ? AND created_at > ? AND status IN ('complete', 'proposal', 'applied')
          AND coalesce(author, '') <> ? ORDER BY created_at, rowid`,
      payload.conversationId,
      payload.messageId,
      since,
      AGENT_INFO[agent].name,
    );
    return items.some((i) => i.role === 'assistant') ? items : [];
  }

  /**
   * Decide la etapa siguiente del equipo. Las esperas (pruebas, cambios) van aquí; lo que devuelve
   * se ejecuta en la misma transacción que cierra la tarea, para no perder el hilo si la app se corta.
   */
  async #nextStage(d: {
    team: TeamRun;
    project: Project;
    phase: Phase;
    agent: AgentId;
    access: 'read' | 'write';
    text: string;
    steps: string[];
    proposal: boolean;
    photos: string[];
    built: BuildResult | null;
    edits: TextEdit[];
    verdict: 'approved' | 'changes' | 'unclear' | 'skipped' | null;
    replyId: string;
    message: string;
    tests: { command: string; script: string | null } | null;
    cwd: string;
    signal: AbortSignal;
  }): Promise<() => TeamRun> {
    const { project, phase, agent } = d;
    let team = d.team;
    const update = (patch: Parameters<typeof updateTeam>[2]) => (team = updateTeam(this.#db, team.id, patch));
    const finish = (note: string) => this.#closeTeam(team, 'done', note);
    const stop = (note: string) => this.#closeTeam(team, 'stopped', note);
    const review = (): TeamRun => {
      if (!chooseForRole(this.#db, roleFor(team, 'review')!, { exclude: team.writers })) {
        update({ reviewResult: 'skipped' });
        return finish('Sin revisar: no hay otra IA disponible.');
      }
      return this.#enqueueStage(team, 'review', 'reviewing', 'Revisión independiente', 'Otra IA revisa el resultado antes de darlo por terminado.');
    };
    const fix = (problems: string, reason: string): TeamRun => {
      if (team.round >= MAX_FIX_ROUNDS) return stop(`Siguen quedando problemas después de ${MAX_FIX_ROUNDS} correcciones. Lee lo último que se indicó y decide cómo seguir.`);
      update({ round: team.round + 1, feedback: problems });
      return this.#enqueueStage(team, 'fix', 'fixing', `Corrección ${team.round} de ${MAX_FIX_ROUNDS}`, reason);
    };

    if (phase === 'review') {
      if (d.verdict === 'approved' && d.edits.length && this.#web) {
        const edited = await this.#web.edit(this.#db, project, d.edits, d.signal);
        const n = d.edits.length;
        if (!edited?.ok) return () => (update({ reviewResult: 'changes' }), fix(d.text, `${AGENT_INFO[agent].name} pidió cambios que la app no pudo aplicar sola.`));
        return () => (update({ reviewResult: 'approved', testStatus: 'passed', testOutput: edited.output }), finish(`${AGENT_INFO[agent].name} revisó los textos y la app aplicó ${n === 1 ? 'el cambio que pidió' : `los ${n} cambios que pidió`}.`));
      }
      if (d.verdict === 'approved') return () => (update({ reviewResult: 'approved' }), finish(`${AGENT_INFO[agent].name} revisó el resultado y lo aprobó.`));
      if (d.verdict === 'changes') return () => (update({ reviewResult: 'changes' }), fix(d.text, `${AGENT_INFO[agent].name} encontró problemas que hay que corregir.`));
      return () => (update({ reviewResult: 'unclear' }), finish('La revisión no dio un veredicto claro: léela antes de dar el trabajo por bueno.'));
    }

    if ((phase === 'answer' || phase === 'plan') && d.access === 'read') {
      if (team.profile === 'web' && project.path) {
        if (!d.text.trim()) return () => stop('La investigación no dejó un plan: vuelve a pedir la web.');
        await this.#web?.research(project, d.text, d.photos, d.signal);
        return () => {
          update({ plan: d.text, planner: agent, steps: [], step: 0, testCommand: WEB_AUDIT });
          return this.#enqueueStage(team, 'apply', 'working', 'Investigación lista', 'Se elige la plantilla y se escriben los textos. La app arma la web con los datos del negocio.');
        };
      }
      if (d.proposal && project.path) {
        return () => {
          // Un plan nuevo sustituye al anterior: solo se puede aprobar el último.
          run(this.#db, "UPDATE messages SET status = 'complete' WHERE status = 'proposal' AND id <> ? AND json_extract(meta, '$.teamId') = ?", d.replyId, team.id);
          const request = team.plan ? `${team.request}\n\nCambios que pidió después:\n${d.message}` : team.request;
          const tests = d.tests ?? detectTests(this.#db, project, false);
          update({ kind: 'code', request, plan: d.text, planner: agent, steps: d.steps, step: 0, status: 'awaiting', testCommand: tests?.command ?? null, testScript: tests?.script ?? null });
          if (needsApproval(project.supervisionMode)) return team;
          return this.#enqueueStage(team, 'apply', 'working', 'Plan listo', 'El proyecto está en modo Autónomo: el equipo aplica el plan.');
        };
      }
      if (team.kind === 'text') return () => (update({ plan: d.text, planner: agent, writers: [agent] }), review());
      // Respondió sin proponer cambios: si había un plan esperando, sigue vigente.
      return () => update({ status: team.plan ? 'awaiting' : 'done' });
    }

    if (d.built) {
      const { ok, output } = d.built;
      return () => {
        update({ writers: [...team.writers.filter((w) => w !== agent), agent], testStatus: ok ? 'passed' : 'failed', testOutput: output });
        return ok ? review() : fix(output, 'La app encontró problemas en el diseño o en la auditoría de seguridad.');
      };
    }
    if (team.kind === 'text') return () => (update({ plan: d.text, writers: [...new Set([...team.writers, agent])] }), review());

    // A partir de aquí la IA escribió en el proyecto.
    const writers = [...team.writers.filter((w) => w !== agent), agent];
    if (phase === 'apply' && team.step + 1 < team.steps.length) {
      return () => {
        update({ writers, step: team.step + 1 });
        return this.#enqueueStage(team, 'apply', 'working', `Paso ${team.step + 1} de ${team.steps.length}`, team.steps[team.step]!);
      };
    }
    const { files } = await collectChanges(this.#teamDir(team.id), d.cwd);
    if (!files.length) return () => (update({ writers }), finish('No hubo cambios en los archivos.'));
    if (phase === 'answer' && team.profile !== 'web' && !team.testCommand) {
      const saved = detectTests(this.#db, project, false);
      if (saved) update({ testCommand: saved.command, testScript: saved.script });
    }
    const tests = await runTests(team, project, this.#commands, d.signal);
    return () => {
      update({ writers, testStatus: tests.status, testOutput: tests.output });
      if (tests.status === 'failed') return fix(`Las pruebas (${team.testCommand}) fallaron:\n${tests.output}`, 'Las pruebas del proyecto fallaron.');
      if (needsReview(team, project.options.collabReview)) return review();
      return finish(tests.status === 'passed' ? 'Hecho por una sola IA, con las pruebas correctas.' : 'Hecho por una sola IA, sin pruebas automáticas ni otra revisión. Compruébalo antes de darlo por bueno.');
    };
  }

  /** Cierra el trabajo y lo explica en el chat. */
  #closeTeam(team: TeamRun, status: 'done' | 'stopped', note: string): TeamRun {
    const tests =
      team.testStatus === 'passed' ? `Pruebas correctas (${team.testCommand}).` : team.testStatus === 'failed' ? `Las pruebas fallan (${team.testCommand}).` : team.testStatus === 'skipped' ? `Pruebas no ejecutadas: ${team.testOutput}` : '';
    const now = new Date().toISOString();
    run(
      this.#db,
      "INSERT INTO messages (id, conversation_id, role, content, created_at, meta) VALUES (?, ?, 'system', ?, ?, ?)",
      randomUUID(),
      team.conversationId,
      [note, tests].filter(Boolean).join('\n'),
      now,
      JSON.stringify({ teamId: team.id, label: status === 'done' ? 'Trabajo en equipo terminado' : 'Trabajo en equipo detenido' }),
    );
    addEvent(this.#db, team.projectId, status === 'done' ? 'team.done' : 'team.stopped', `Trabajo en equipo ${status === 'done' ? 'terminado' : 'detenido'}: ${note}`);
    return updateTeam(this.#db, team.id, { status, note });
  }

  /** Encola la etapa siguiente con un aviso visible en el chat. Va antes que otros encargos en espera. */
  #enqueueStage(team: TeamRun, phase: Phase, status: TeamRun['status'], label: string, content: string): TeamRun {
    const messageId = randomUUID();
    run(
      this.#db,
      "INSERT INTO messages (id, conversation_id, role, content, created_at, meta) VALUES (?, ?, 'system', ?, ?, ?)",
      messageId,
      team.conversationId,
      content,
      new Date().toISOString(),
      JSON.stringify({ agent: 'auto', teamId: team.id, label }),
    );
    const { task } = this.#queue.enqueue({
      kind: 'chat.reply',
      idempotencyKey: `chat.team:${messageId}`,
      payload: { title: `Equipo: ${label.toLowerCase()}`, projectId: team.projectId, conversationId: team.conversationId, messageId, agent: 'auto', phase, teamId: team.id },
      priority: 1,
      resumePolicy: phase === 'review' || team.kind === 'text' || team.profile === 'web' ? 'retry' : 'verify',
    });
    run(this.#db, 'UPDATE messages SET task_id = ? WHERE id = ?', task.id, messageId);
    return updateTeam(this.#db, team.id, { status, taskId: task.id });
  }

  /** Relevo: la tarea pasa a otra IA disponible. Devuelve true si se hizo. */
  #tryFailover(task: Task, assignment: Assignment, agent: AgentId, kind: ErrorKind, replyId: string, errorMessage: string, pauseReason: string | null): boolean {
    const { payload, phase, team } = assignment;
    // Una revisión no deja nada a medias: ante cualquier fallo la hace otra IA.
    const reviewFailed = team !== null && phase === 'review' && kind !== 'cancelled';
    if (!(FAILOVER_KINDS.includes(kind) || reviewFailed) || !getSetting(this.#db, 'agents.failover')) return false;
    const tried = [...(payload.failoverFrom ?? []), agent];
    if (tried.length > MAX_FAILOVERS) return false;
    const next = this.#pick(assignment, tried);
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
        resumePolicy: phase === 'apply' || phase === 'fix' ? 'verify' : 'retry',
        priority: team ? 1 : 0,
      });
      run(this.#db, 'UPDATE messages SET task_id = ? WHERE id = ?', nextTask.id, payload.messageId);
      // Pudo dejar archivos a medias: cuenta como autora y no podrá revisar.
      const wrote = team?.kind === 'code' && phase !== 'review' && fs.existsSync(this.#teamDir(team.id));
      if (team) updateTeam(this.#db, team.id, { taskId: nextTask.id, ...(wrote ? { writers: [...team.writers.filter((w) => w !== agent), agent] } : {}) });
    });
    addEvent(this.#db, payload.projectId, 'agent.failover', `${name} no pudo (${kind}); continúa ${AGENT_INFO[next.agent].name}`);
    audit(this.#db, { actor: 'sistema', action: 'agent.failover', target: payload.projectId, outcome: 'ok', details: { from: agent, to: next.agent, kind } });
    return true;
  }

  #enqueueReview(project: Project, conversationId: string, applier: AgentId, applyText: string): void {
    const reviewer = chooseForRole(this.#db, 'review', { exclude: [applier] });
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
        JSON.stringify({ agent: reviewer, review: true, label: 'Revisión independiente solicitada' }),
      );
      const { task } = this.#queue.enqueue({
        kind: 'chat.reply',
        idempotencyKey: `chat.review:${messageId}`,
        payload: { title: `${AGENT_INFO[reviewer].name} revisa los cambios de ${AGENT_INFO[applier].name}`, projectId: project.id, conversationId, messageId, agent: 'auto', phase: 'review', reviewOf: applier },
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

/** Cierra lo que quedó a medias por un corte. Se llama al arrancar, antes de atender tareas. */
export function closeInterrupted(db: Db): void {
  const now = new Date().toISOString();
  transaction(db, () => {
    run(db, "UPDATE agent_runs SET status = 'cancelled', error_kind = 'cancelled', error = 'Interrumpida por el cierre de la aplicación', ended_at = ? WHERE status = 'running'", now);
    run(db, "UPDATE messages SET status = 'cancelled', content = CASE WHEN content = '' THEN '' ELSE content || char(10, 10) END || '— Respuesta interrumpida por el cierre de la aplicación.' WHERE status = 'streaming'");
  });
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
