import { AGENT_INFO, type AgentId } from './ai/agents.ts';
import { budgetState } from './ai/router.ts';
import { dueFollowUps } from '../business/crm.ts';
import { getRows, type Db } from './db/database.ts';
import { TaskQueue, type Task } from './queue/taskQueue.ts';
import { isEmergencyStopped } from './system.ts';
import { nightReport } from '../workspace/autonomy.ts';
import { listCloudRuns } from '../workspace/cloud.ts';
import { upcomingDeliveries } from '../workspace/academic.ts';

/**
 * Resumen de la pantalla de Inicio (§30), calculado SOLO con datos reales.
 * Si no hay nada, las listas vienen vacías y la interfaz muestra estados vacíos útiles.
 */

export interface AttentionItem {
  id: string;
  type: 'emergency_stop' | 'task_review' | 'task_failed' | 'budget_exceeded' | 'follow_up' | 'finance_overdue' | 'night_report' | 'cloud_result' | 'academic_due';
  /** Para seguimientos del CRM: actividad y oportunidad. */
  activityId?: number;
  opportunityId?: string | null;
  companyId?: string;
  title: string;
  detail: string | null;
  taskId?: string;
  /** Para entregas académicas: proyecto al que pertenece. */
  projectId?: string;
  at: string;
}

export interface WorkItem {
  /** 'task': tarea de la cola (agentes). 'command': comando del proyecto en ejecución. */
  kind: 'task' | 'command';
  taskId: string;
  projectId: string | null;
  title: string;
  worker: string | null;
  state: 'running' | 'stopping' | 'waiting';
  detail: string | null;
}

export interface ResultItem {
  taskId: string;
  title: string;
  finishedAt: string;
}

export interface HomeSummary {
  attention: AttentionItem[];
  inProgress: WorkItem[];
  pendingCount: number;
  recent: ResultItem[];
}

export function taskTitle(task: Task): string {
  const p = task.payload as { title?: unknown } | null;
  return p && typeof p === 'object' && typeof p.title === 'string' && p.title.trim() ? p.title.trim().slice(0, 200) : task.kind;
}

const FAILED_WINDOW_MS = 7 * 24 * 3600_000;

function agentName(agent: unknown): string | null {
  return typeof agent === 'string' && agent in AGENT_INFO ? AGENT_INFO[agent as AgentId].name : null;
}

export function homeSummary(db: Db, now = new Date()): HomeSummary {
  const queue = new TaskQueue(db);
  const attention: AttentionItem[] = [];

  if (isEmergencyStopped(db)) {
    attention.push({
      id: 'emergency-stop',
      type: 'emergency_stop',
      title: 'Parada de emergencia activa',
      detail: 'Ninguna tarea se ejecutará hasta que la reanudes en Configuración.',
      at: now.toISOString(),
    });
  }
  const budget = budgetState(db, null, now);
  if (budget.exceeded && queue.counts().pending > 0) {
    attention.push({
      id: 'budget',
      type: 'budget_exceeded',
      title: 'Presupuesto diario de IA alcanzado',
      detail: `Se usaron ${budget.used} de ${budget.limit} respuestas hoy. Las tareas esperan en la cola hasta mañana o hasta que amplíes el límite.`,
      at: now.toISOString(),
    });
  }
  for (const f of dueFollowUps(db, now)) {
    attention.push({
      id: `follow-${f.id}`,
      type: 'follow_up',
      title: `Seguimiento: ${f.companyName}${f.opportunityTitle ? ` · ${f.opportunityTitle}` : ''}`,
      detail: `${f.summary} (${new Date(f.dueAt) < new Date(new Date(now).setHours(0, 0, 0, 0)) ? 'vencido' : 'hoy'})`,
      activityId: f.id,
      opportunityId: f.opportunityId,
      companyId: f.companyId,
      at: f.dueAt,
    });
  }
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  for (const e of getRows<{ id: string; kind: string; amount_cents: number; currency: string; description: string; due_date: string }>(
    db,
    "SELECT id, kind, amount_cents, currency, description, due_date FROM fin_entries WHERE status = 'pending' AND due_date <= ? ORDER BY due_date LIMIT 10",
    today,
  )) {
    const amount = new Intl.NumberFormat('es-PE', { style: 'currency', currency: e.currency }).format(e.amount_cents / 100);
    attention.push({
      id: `fin-${e.id}`,
      type: 'finance_overdue',
      title: `${e.kind === 'income' ? 'Cobro' : 'Pago'} ${e.due_date < today ? 'vencido' : 'para hoy'}: ${e.description}`,
      detail: `${amount} · vence el ${e.due_date}`,
      at: `${e.due_date}T00:00:00.000Z`,
    });
  }
  const night = nightReport(db, now);
  if (night.runs.length || night.pausedJobs.length) {
    const c = night.counts;
    const parts = [c.done && `${c.done} terminadas`, c.review && `${c.review} esperan tu decisión`, c.failed && `${c.failed} con error`, c.pending && `${c.pending} en curso`, c.cancelled && `${c.cancelled} canceladas`].filter(Boolean);
    attention.push({
      id: `night-${night.since}`,
      type: 'night_report',
      title: `Informe del trabajo nocturno: ${parts.join(', ') || 'sin ejecuciones'}`,
      detail: [...night.runs.map((r) => `${r.jobTitle} (${r.projectName}): ${r.status === 'succeeded' ? 'terminada' : r.status === 'needs_review' ? 'espera tu decisión' : r.status === 'failed' ? `error${r.error ? ` — ${r.error.slice(0, 120)}` : ''}` : r.status === 'cancelled' ? 'cancelada' : 'en curso'}`), ...night.pausedJobs.map((j) => `En pausa: ${j.title} — ${j.reason}`)].join(' · '),
      at: night.since,
    });
  }
  // Entregas académicas (§37): vencidas o en los próximos 3 días.
  for (const d of upcomingDeliveries(db, now)) {
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    attention.push({
      id: `academic-${d.id}`,
      type: 'academic_due',
      title: `${d.dueDate < today ? 'Entrega vencida' : d.dueDate === today ? 'Entrega hoy' : 'Entrega próxima'}: ${d.title}`,
      detail: `${d.projectName} · ${d.dueDate}`,
      projectId: d.projectId,
      at: `${d.dueDate}T00:00:00.000Z`,
    });
  }
  // Trabajo en la nube (Fase 15): resultados listos o con error, hasta que el usuario los marque revisados.
  for (const c of listCloudRuns(db, { unreviewedOnly: true }).filter((c) => c.status !== 'sent')) {
    const who = c.agent === 'claude' ? 'Claude' : 'Codex';
    attention.push({
      id: `cloud-${c.id}`,
      type: 'cloud_result',
      title: c.status === 'ready' ? `Resultado en la nube: ${c.title}` : `Error en la nube: ${c.title}`,
      detail: [`${c.projectName} · ${who}`, c.branches.length ? `ramas: ${c.branches.map((b) => b.name).join(', ')}` : '', c.error ?? (c.status === 'error' ? c.remoteStatus : '')].filter(Boolean).join(' · '),
      at: c.checkedAt ?? c.createdAt,
    });
  }
  for (const t of queue.list({ status: 'needs_review', limit: 20 })) {
    attention.push({ id: `review-${t.id}`, type: 'task_review', title: taskTitle(t), detail: t.lastError, taskId: t.id, at: t.updatedAt });
  }
  const since = new Date(now.getTime() - FAILED_WINDOW_MS).toISOString();
  for (const t of queue.list({ status: 'failed', limit: 10 }).filter((t) => (t.finishedAt ?? t.updatedAt) >= since)) {
    attention.push({ id: `failed-${t.id}`, type: 'task_failed', title: taskTitle(t), detail: t.lastError, taskId: t.id, at: t.finishedAt ?? t.updatedAt });
  }

  // Quién trabaja de verdad en cada tarea: con «automático», la tarea no lo dice.
  const active = new Map(getRows<{ task: string; agent: string; project: string }>(db, "SELECT r.task_id AS task, r.agent, p.name AS project FROM agent_runs r JOIN projects p ON p.id = r.project_id WHERE r.status = 'running'").map((r) => [r.task, `${agentName(r.agent) ?? r.agent}, ${r.project}`]));
  const inProgress: WorkItem[] = queue.list({ status: 'running', limit: 20 }).map((t) => ({
    kind: 'task' as const,
    taskId: t.id,
    projectId: typeof (t.payload as { projectId?: unknown } | null)?.projectId === 'string' ? (t.payload as { projectId: string }).projectId : null,
    title: taskTitle(t),
    worker: active.get(t.id) ?? agentName((t.payload as { agent?: unknown } | null)?.agent) ?? (t.leaseOwner?.startsWith('respuestas-') ? 'Preparando' : t.leaseOwner),
    state: t.cancelRequested ? 'stopping' : 'running',
    detail: null,
  }));

  for (const r of getRows<{ id: string; project_id: string; command: string; project: string }>(
    db,
    `SELECT r.id, r.project_id, r.command, p.name AS project FROM command_runs r JOIN projects p ON p.id = r.project_id
      WHERE r.status = 'running' ORDER BY r.started_at DESC LIMIT 10`,
  )) {
    inProgress.push({ kind: 'command', taskId: r.id, projectId: r.project_id, title: r.command, worker: r.project, state: 'running', detail: null });
  }

  const recent: ResultItem[] = queue
    .list({ status: 'succeeded', limit: 10 })
    .map((t) => ({ taskId: t.id, title: taskTitle(t), finishedAt: t.finishedAt ?? t.updatedAt }));

  return { attention, inProgress, pendingCount: queue.counts().pending, recent };
}
