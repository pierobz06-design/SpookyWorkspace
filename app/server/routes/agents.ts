import { spawn } from 'node:child_process';
import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AGENT_IDS, agentStatuses, findBinary } from '../../core/ai/agents.ts';
import { availability, budgetState, clearPause, extendBudgetToday, pauseOf } from '../../core/ai/router.ts';
import type { Db } from '../../core/db/database.ts';
import { audit } from '../../core/security/audit.ts';
import { getSetting } from '../../core/settings.ts';
import { approveProposal } from '../../workspace/conversations.ts';
import { ProjectError } from '../../workspace/projects.ts';
import { agentStats } from '../../workspace/memory.ts';
import { recentAgentRuns } from '../../workspace/replies.ts';

export function registerAgentRoutes(app: FastifyInstance, db: Db): void {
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
