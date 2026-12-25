import { getRow, getRows, run, type Db } from '../db/database.ts';
import { getSetting, setSetting } from '../settings.ts';
import type { ErrorKind } from './adapters.ts';
import { AGENT_IDS, AGENT_INFO, cachedAgentStatuses, loadQuota, type AgentId } from './agents.ts';
import { classifyRequest, needsWeb, type RequestKind } from './triage.ts';

/**
 * Orquestación determinista (§10–12, §52). No se llama a ninguna IA para decidir:
 *  - Disponibilidad: desactivada, sin instalar o sin sesión, en pausa (disyuntor) o cuota agotada.
 *  - Selección automática según el tipo de petición y el rendimiento medido en agent_runs.
 *  - Disyuntor: tras fallos de cuota o sesión, la IA queda en pausa un tiempo y otra continúa.
 *  - Presupuesto preventivo de respuestas por día (total y por proyecto).
 */

export type AgentChoice = AgentId | 'auto';
export { classifyRequest };

const PREFERENCES: Record<RequestKind, AgentId[]> = {
  code: ['codex', 'claude', 'gemini'],
  research: ['gemini', 'claude', 'codex'],
  question: ['gemini', 'claude', 'codex'],
};

/** Información reciente: Gemini busca en vivo y fue la más exacta; Codex usa una copia guardada; Claude solo busca en proyectos de investigación. */
const RECENT_PREFERENCES: AgentId[] = ['gemini', 'codex', 'claude'];

// ---------- Disyuntor (estado de salud por IA) ----------

const PAUSE_DEFAULT_MS = 30 * 60_000;
const NETWORK_WINDOW_MS = 10 * 60_000;
const NETWORK_FAILURES = 3;

export interface Pause {
  until: string;
  reason: string;
}

export function pauseOf(db: Db, agent: AgentId, now = new Date()): Pause | null {
  const row = getRow<{ paused_until: string | null; reason: string | null }>(db, 'SELECT paused_until, reason FROM agent_health WHERE agent = ?', agent);
  if (!row?.paused_until || row.paused_until <= now.toISOString()) return null;
  return { until: row.paused_until, reason: row.reason ?? 'En pausa' };
}

function upsertHealth(db: Db, agent: AgentId, fields: { paused_until?: string | null; reason?: string | null; failures?: number; window_started?: string | null }): void {
  const cur = getRow<{ paused_until: string | null; reason: string | null; failures: number; window_started: string | null }>(db, 'SELECT * FROM agent_health WHERE agent = ?', agent);
  const next = { paused_until: null, reason: null, failures: 0, window_started: null, ...cur, ...fields };
  run(
    db,
    `INSERT INTO agent_health (agent, paused_until, reason, failures, window_started, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(agent) DO UPDATE SET paused_until = excluded.paused_until, reason = excluded.reason, failures = excluded.failures,
       window_started = excluded.window_started, updated_at = excluded.updated_at`,
    agent,
    next.paused_until,
    next.reason,
    next.failures,
    next.window_started,
    new Date().toISOString(),
  );
}

/** Registra un fallo y decide si la IA entra en pausa. Devuelve la pausa aplicada, si la hay. */
export function recordFailure(db: Db, agent: AgentId, kind: ErrorKind, now = new Date()): Pause | null {
  const name = AGENT_INFO[agent].name;
  if (kind === 'quota') {
    // Hasta que el proveedor renueve la cuota, si se conoce; si no, 30 minutos.
    const resets = (loadQuota(db, agent)?.windows ?? [])
      .filter((w) => w.resetsAt && w.resetsAt > now.toISOString() && (w.remainingPercent ?? 100) <= 5)
      .map((w) => w.resetsAt!)
      .sort()[0];
    const until = resets ?? new Date(now.getTime() + PAUSE_DEFAULT_MS).toISOString();
    upsertHealth(db, agent, { paused_until: until, reason: `${name} agotó su cuota` });
    return { until, reason: `${name} agotó su cuota` };
  }
  if (kind === 'auth' || kind === 'not_installed') {
    const until = new Date(now.getTime() + PAUSE_DEFAULT_MS).toISOString();
    const reason = kind === 'auth' ? `${name} no tiene la sesión iniciada` : `${AGENT_INFO[agent].tool} no está instalado`;
    upsertHealth(db, agent, { paused_until: until, reason });
    return { until, reason };
  }
  if (kind === 'network' || kind === 'timeout' || kind === 'other') {
    const cur = getRow<{ failures: number; window_started: string | null }>(db, 'SELECT failures, window_started FROM agent_health WHERE agent = ?', agent);
    const fresh = !cur?.window_started || now.getTime() - new Date(cur.window_started).getTime() > NETWORK_WINDOW_MS;
    const failures = fresh ? 1 : (cur?.failures ?? 0) + 1;
    if (failures >= NETWORK_FAILURES) {
      const until = new Date(now.getTime() + NETWORK_WINDOW_MS).toISOString();
      upsertHealth(db, agent, { paused_until: until, reason: `${name} falló ${failures} veces seguidas`, failures: 0, window_started: null });
      return { until, reason: `${name} falló ${failures} veces seguidas` };
    }
    upsertHealth(db, agent, { failures, window_started: fresh ? now.toISOString() : (cur?.window_started ?? now.toISOString()) });
  }
  return null;
}

export function recordSuccess(db: Db, agent: AgentId): void {
  if (getRow(db, 'SELECT 1 FROM agent_health WHERE agent = ?', agent)) upsertHealth(db, agent, { failures: 0, window_started: null });
}

export function clearPause(db: Db, agent: AgentId): void {
  upsertHealth(db, agent, { paused_until: null, reason: null, failures: 0, window_started: null });
}

// ---------- Disponibilidad y elección ----------

export interface Availability {
  ok: boolean;
  reason: string | null;
}

export function availability(db: Db, now = new Date()): Record<AgentId, Availability> {
  const disabled = getSetting(db, 'agents.disabled');
  const statuses = cachedAgentStatuses();
  const result = {} as Record<AgentId, Availability>;
  for (const id of AGENT_IDS) {
    const st = statuses?.find((s) => s.id === id);
    const pause = pauseOf(db, id, now);
    const exhausted = (loadQuota(db, id)?.windows ?? []).find((w) => w.remainingPercent !== null && w.remainingPercent <= 2 && (!w.resetsAt || w.resetsAt > now.toISOString()));
    let reason: string | null = null;
    if (disabled.includes(id)) reason = 'desactivada';
    else if (st && !st.installed) reason = 'no instalada';
    else if (st && st.signedIn === false) reason = 'sin sesión';
    else if (pause) reason = `${pause.reason} (en pausa)`;
    else if (exhausted) reason = `cuota ${exhausted.label.toLowerCase()} agotada`;
    result[id] = { ok: reason === null, reason };
  }
  return result;
}

/** Mediana de duración de respuestas correctas (para preferir la IA más rápida en preguntas). */
function medianDurations(db: Db): Partial<Record<AgentId, number>> {
  const out: Partial<Record<AgentId, number>> = {};
  for (const id of AGENT_IDS) {
    const ds = getRows<{ duration_ms: number }>(
      db,
      "SELECT duration_ms FROM agent_runs WHERE agent = ? AND status = 'succeeded' AND duration_ms IS NOT NULL ORDER BY started_at DESC LIMIT 20",
      id,
    )
      .map((r) => r.duration_ms)
      .sort((a, b) => a - b);
    if (ds.length >= 3) out[id] = ds[Math.floor(ds.length / 2)]!;
  }
  return out;
}

/** Papel de cada IA en el equipo. */
export type TeamRole = 'plan' | 'plan_web' | 'execute' | 'review' | 'review_strict';

const ROLE_PREFERENCES: Record<TeamRole, AgentId[]> = {
  plan: ['claude', 'codex', 'gemini'],
  /** Demo web: el plan sale de investigar el negocio en Internet. */
  plan_web: ['gemini', 'claude', 'codex'],
  execute: ['codex', 'claude', 'gemini'],
  review: ['gemini', 'claude', 'codex'],
  /** Cambios delicados y trabajos escritos importantes. */
  review_strict: ['claude', 'gemini', 'codex'],
};

/** Mejor IA disponible para un papel. `prefer` conserva a quien ya tiene el contexto. */
export function chooseForRole(db: Db, role: TeamRole, options: { exclude?: AgentId[]; prefer?: AgentId | null } = {}, now = new Date()): AgentId | null {
  const avail = availability(db, now);
  const order = ROLE_PREFERENCES[role].filter((a) => avail[a].ok && !(options.exclude ?? []).includes(a));
  return options.prefer && order.includes(options.prefer) ? options.prefer : (order[0] ?? null);
}

export interface RouteDecision {
  agent: AgentId;
  kind: RequestKind;
  reason: string;
}

const KIND_LABEL: Record<RequestKind, string> = { code: 'desarrollo', research: 'investigación o documentos', question: 'pregunta' };

export function chooseAgent(
  db: Db,
  input: { content: string; projectKind: string; hasFolder: boolean; exclude?: AgentId[] },
  now = new Date(),
): RouteDecision | null {
  const kind = classifyRequest(input.content, input.projectKind, input.hasFolder);
  const avail = availability(db, now);
  const recent = kind !== 'code' && needsWeb(input.content);
  const preferences = recent ? RECENT_PREFERENCES : PREFERENCES[kind];
  let order = preferences.filter((a) => avail[a].ok && !(input.exclude ?? []).includes(a));
  if (!order.length) return null;
  let reason = `Elegida automáticamente para ${recent ? 'buscar información reciente' : KIND_LABEL[kind]}`;
  // Las preguntas son de Gemini; si no está disponible, responde la más rápida de las demás.
  if (kind === 'question' && !recent && order[0] !== preferences[0]) {
    const med = medianDurations(db);
    const measured = order.filter((a) => med[a] !== undefined);
    if (measured.length >= 2) {
      order = [...measured.sort((a, b) => med[a]! - med[b]!), ...order.filter((a) => !measured.includes(a))];
      reason = 'Elegida automáticamente por ser la más rápida en tus respuestas recientes';
    }
  }
  const first = preferences[0]!;
  if (!avail[first].ok && !(input.exclude ?? []).includes(first)) reason += ` (${AGENT_INFO[first].name}: ${avail[first].reason})`;
  return { agent: order[0]!, kind, reason };
}

// ---------- Presupuesto preventivo (§52) ----------

function localDay(now: Date): { date: string; startIso: string } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const date = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  return { date, startIso: start.toISOString() };
}

export interface BudgetState {
  used: number;
  limit: number;
  exceeded: boolean;
  projectUsed: number;
  projectLimit: number;
  projectExceeded: boolean;
}

export function budgetState(db: Db, projectId: string | null, now = new Date()): BudgetState {
  const { date, startIso } = localDay(now);
  const extra = getSetting(db, 'budget.extraToday');
  const base = getSetting(db, 'budget.dailyRuns');
  const limit = base === 0 ? 0 : base + (extra.date === date ? extra.runs : 0);
  const used = getRow<{ n: number }>(db, "SELECT count(*) AS n FROM agent_runs WHERE started_at >= ? AND status <> 'cancelled'", startIso)?.n ?? 0;
  const projectLimit = getSetting(db, 'budget.projectDailyRuns');
  const projectUsed = projectId
    ? (getRow<{ n: number }>(db, "SELECT count(*) AS n FROM agent_runs WHERE started_at >= ? AND project_id = ? AND status <> 'cancelled'", startIso, projectId)?.n ?? 0)
    : 0;
  return {
    used,
    limit,
    exceeded: limit > 0 && used >= limit,
    projectUsed,
    projectLimit,
    projectExceeded: projectLimit > 0 && projectUsed >= projectLimit,
  };
}

/** El usuario amplía el presupuesto solo por hoy. */
export function extendBudgetToday(db: Db, runs: number, now = new Date()): void {
  const { date } = localDay(now);
  const cur = getSetting(db, 'budget.extraToday');
  setSetting(db, 'budget.extraToday', { date, runs: (cur.date === date ? cur.runs : 0) + runs });
}
