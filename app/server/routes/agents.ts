import { spawn } from 'node:child_process';
import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AGENT_IDS, agentStatuses, findBinary } from '../../core/ai/agents.ts';
import { availability, budgetState, clearPause, extendBudgetToday, pauseOf } from '../../core/ai/router.ts';
import type { Db } from '../../core/db/database.ts';
import { audit } from '../../core/security/audit.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { deleteJob, getJob, listJobs, nightReport, saveJob } from '../../workspace/autonomy.ts';
import { checkCloudRun, CLOUD_AGENTS, cloudReadiness, launchCloudRun, listCloudRuns, markCloudReviewed, type CloudAgent, type CloudDeps } from '../../workspace/cloud.ts';
import { approveProposal } from '../../workspace/conversations.ts';
import { ProjectError } from '../../workspace/projects.ts';
import { agentStats } from '../../workspace/memory.ts';
import { recentAgentRuns } from '../../workspace/replies.ts';
import { teamStats } from '../../workspace/team.ts';

export function registerAgentRoutes(app: FastifyInstance, db: Db, cloudDeps: CloudDeps): void {
  // ---------- Trabajo en la nube con la PC apagada (Fase 15, §51) ----------
  const cloudBody = z.object({ jobId: z.uuid(), agent: z.enum(CLOUD_AGENTS as [CloudAgent, ...CloudAgent[]]), env: z.string().trim().max(120).optional() }).strict();
  const cloudId = z.object({ id: z.uuid() });
  app.get('/api/cloud', async () => ({ runs: listCloudRuns(db) }));
  app.post('/api/cloud/readiness', async (req) => {
    const b = cloudBody.omit({ env: true }).parse(req.body ?? {});
    const { heads: _heads, ...ready } = await cloudReadiness(db, getJob(db, b.jobId).projectId, b.agent, cloudDeps);
    return ready;
  });
  app.post('/api/cloud/runs', async (req, reply) => {
    const b = cloudBody.parse(req.body ?? {});
    return reply.code(201).send(await launchCloudRun(db, { jobId: b.jobId, agent: b.agent, ...(b.env ? { env: b.env } : {}) }, cloudDeps));
  });
  app.post('/api/cloud/runs/:id/check', async (req) => checkCloudRun(db, cloudId.parse(req.params).id, cloudDeps));
  app.post('/api/cloud/runs/:id/reviewed', async (req) => markCloudReviewed(db, cloudId.parse(req.params).id));

  // ---------- Trabajo nocturno (Fase 14, §50) ----------
  const jobId = z.object({ id: z.uuid() });
  const jobBody = z
    .object({
      projectId: z.uuid(),
      title: z.string().trim().min(2).max(120),
      instructions: z.string().trim().min(10).max(8000),
      // La IA local no hace trabajo nocturno: no tiene herramientas ni acceso a archivos.
      agent: z.enum(['auto', 'claude', 'codex', 'gemini']),
      priority: z.number().int().min(-10).max(10),
      maxRunsPerNight: z.number().int().min(1).max(10),
      status: z.enum(['active', 'paused']),
    })
    .partial()
    .strict();
  app.get('/api/autonomy', async () => ({ enabled: getSetting(db, 'autonomy.enabled'), window: getSetting(db, 'autonomy.window'), jobs: listJobs(db), report: nightReport(db) }));
  app.put('/api/autonomy/settings', async (req) => {
    const b = z.object({ enabled: z.boolean(), window: z.object({ from: z.number().int().min(0).max(23), to: z.number().int().min(0).max(23) }).strict() }).strict().parse(req.body ?? {});
    setSetting(db, 'autonomy.enabled', b.enabled);
    setSetting(db, 'autonomy.window', b.window);
    audit(db, { actor: 'usuario', action: b.enabled ? 'autonomy.enable' : 'autonomy.disable', outcome: 'ok', details: b.window });
    return { enabled: b.enabled, window: b.window };
  });
  app.post('/api/autonomy/jobs', async (req, reply) => {
    const b = jobBody.extend({ projectId: z.uuid(), title: z.string().trim().min(2).max(120), instructions: z.string().trim().min(10).max(8000) }).parse(req.body ?? {});
    return reply.code(201).send(saveJob(db, Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined))));
  });
  app.patch('/api/autonomy/jobs/:id', async (req) => {
    const b = jobBody.omit({ projectId: true }).parse(req.body ?? {});
    return saveJob(db, { ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)), id: jobId.parse(req.params).id });
  });
  app.delete('/api/autonomy/jobs/:id', async (req) => {
    deleteJob(db, jobId.parse(req.params).id);
    return { removed: true };
  });

  /** Estado de cada IA (instalada, versión, sesión, cuota) y uso reciente. No consume cuota. */
  app.get('/api/agents', async (req) => {
    const { refresh } = z.object({ refresh: z.enum(['0', '1']).default('0') }).parse(req.query ?? {});
    const disabled = getSetting(db, 'agents.disabled');
    const statuses = await agentStatuses(db, refresh === '1');
    const avail = availability(db);
    return {
      agents: statuses.map((s) => ({ ...s, enabled: !disabled.includes(s.id), available: avail[s.id].ok, unavailableReason: avail[s.id].reason, pause: pauseOf(db, s.id) })),
      failover: getSetting(db, 'agents.failover'),
      budget: budgetState(db, null),
      default: getSetting(db, 'agents.default'),
      maxConcurrency: getSetting(db, 'agents.maxConcurrency'),
      runs: recentAgentRuns(db),
      stats: agentStats(db),
      teamStats: teamStats(db),
    };
  });

  /**
   * Abre Antigravity CLI en una ventana de consola para que el usuario inicie sesión él mismo (§8).
   * La aplicación nunca ve ni guarda las credenciales.
   */
  app.post('/api/agents/gemini/sign-in', async () => {
    const bin = findBinary('gemini');
    if (!bin) throw new ProjectError(404, 'Antigravity CLI no está instalado.');
    spawn(bin, [], { cwd: os.homedir(), detached: true, stdio: 'ignore' }).unref();
    audit(db, { actor: 'usuario', action: 'agent.sign_in_window', target: 'gemini', outcome: 'ok' });
    return { opened: true };
  });

  /** Quitar la pausa del disyuntor de una IA (p. ej. tras renovar la suscripción o iniciar sesión). */
  app.post('/api/agents/:id/resume', async (req) => {
    const { id } = z.object({ id: z.enum(AGENT_IDS) }).parse(req.params);
    clearPause(db, id);
    audit(db, { actor: 'usuario', action: 'agent.resume', target: id, outcome: 'ok' });
    return { resumed: true };
  });

  /** Ampliar el presupuesto solo por hoy (decisión del usuario, §52). */
  app.post('/api/budget/extend', async (req) => {
    const { runs } = z.object({ runs: z.number().int().min(1).max(500) }).strict().parse(req.body ?? {});
    extendBudgetToday(db, runs);
    audit(db, { actor: 'usuario', action: 'budget.extend', outcome: 'ok', details: { runs } });
    return budgetState(db, null);
  });

  /** Aprobar una propuesta de cambios (modos Supervisado y Aprendizaje). */
  app.post('/api/messages/:id/approve', async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const message = approveProposal(db, id);
    audit(db, { actor: 'usuario', action: 'agent.approve', target: id, outcome: 'ok' });
    return reply.code(201).send(message);
  });
}
