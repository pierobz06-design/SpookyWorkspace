import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { getProject, ProjectError } from '../workspace/projects.ts';
import { localDate } from './finances.ts';
import { getQuote, IGV_RATE } from './quotes.ts';

/**
 * Costo estimado frente a real por proyecto (§47, §49). Lo estimado sale de la cotización
 * ACEPTADA de la oportunidad vinculada al proyecto; lo real, de las horas registradas y de los
 * movimientos PAGADOS de Finanzas. Nunca se inventa nada: sin cotización aceptada no hay estimado.
 * El IGV cobrado no es ingreso propio: el beneficio se compara sin IGV.
 */

// ---------- Horas trabajadas ----------

export interface WorkLog {
  id: string;
  projectId: string;
  date: string;
  minutes: number;
  note: string;
}

export function listWorkLogs(db: Db, projectId: string): WorkLog[] {
  return getRows<{ id: string; project_id: string; work_date: string; minutes: number; note: string }>(
    db,
    'SELECT * FROM work_logs WHERE project_id = ? ORDER BY work_date DESC, created_at DESC LIMIT 500',
    projectId,
  ).map((r) => ({ id: r.id, projectId: r.project_id, date: r.work_date, minutes: r.minutes, note: r.note }));
}

export function addWorkLog(db: Db, input: { projectId: string; date?: string; minutes: number; note?: string }): WorkLog {
  getProject(db, input.projectId);
  const date = input.date ?? localDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ProjectError(400, 'Fecha no válida.');
  if (date > localDate()) throw new ProjectError(400, 'No se pueden registrar horas en una fecha futura.');
  if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 1440) throw new ProjectError(400, 'Indica entre 1 minuto y 24 horas.');
  const id = randomUUID();
  run(db, 'INSERT INTO work_logs (id, project_id, work_date, minutes, note, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, input.projectId, date, input.minutes, (input.note ?? '').trim().slice(0, 300), new Date().toISOString());
  audit(db, { actor: 'usuario', action: 'worklog.add', target: input.projectId, outcome: 'ok', details: { minutes: input.minutes, date } });
  return listWorkLogs(db, input.projectId).find((l) => l.id === id)!;
}

export function deleteWorkLog(db: Db, id: string): void {
  if (!getRow(db, 'SELECT 1 FROM work_logs WHERE id = ?', id)) throw new ProjectError(404, 'El registro de horas no existe.');
  run(db, 'DELETE FROM work_logs WHERE id = ?', id);
}

// ---------- Comparación ----------

export interface ProjectEstimate {
  projectId: string;
  projectName: string;
  quoteCode: string;
  currency: string;
  hourlyCostCents: number;
  igv: boolean;
  estimated: { hours: number; laborCents: number; directCents: number; costCents: number; priceCents: number; profitCents: number };
  real: { hours: number; laborCents: number; directCents: number; costCents: number; collectedCents: number; collectedNetCents: number; pendingCents: number; profitCents: number };
  /** Desviación en %, positiva si lo real supera lo estimado. null si no hay base. */
  deviation: { hoursPct: number | null; costPct: number | null };
  /** Proyecto terminado de cobrar (sin cobros pendientes y con algo cobrado). */
  settled: boolean;
}

const pct = (real: number, est: number) => (est > 0 ? Math.round(((real - est) / est) * 1000) / 10 : null);

export function projectEstimates(db: Db): ProjectEstimate[] {
  const rows = getRows<{ project_id: string; project_name: string; quote_id: string }>(
    db,
    `SELECT o.project_id, p.name AS project_name,
            (SELECT q.id FROM quotes q WHERE q.opportunity_id = o.id AND q.status = 'accepted' ORDER BY q.updated_at DESC LIMIT 1) AS quote_id
       FROM opportunities o JOIN projects p ON p.id = o.project_id
      WHERE o.project_id IS NOT NULL`,
  ).filter((r) => r.quote_id);
  const seen = new Set<string>();
  const out: ProjectEstimate[] = [];
  for (const r of rows) {
    if (seen.has(r.project_id)) continue;
    seen.add(r.project_id);
    const q = getQuote(db, r.quote_id);
    const { input, totals } = q;
    const currency = input.currency;
    const minutes = getRow<{ m: number | null }>(db, 'SELECT sum(minutes) AS m FROM work_logs WHERE project_id = ?', r.project_id)?.m ?? 0;
    const realHours = Math.round((minutes / 60) * 100) / 100;
    const money = getRow<{ inc: number | null; exp: number | null; pend: number | null }>(
      db,
      `SELECT sum(CASE WHEN kind = 'income' AND status = 'paid' THEN amount_cents END) AS inc,
              sum(CASE WHEN kind = 'expense' AND status = 'paid' THEN amount_cents END) AS exp,
              sum(CASE WHEN kind = 'income' AND status = 'pending' THEN amount_cents END) AS pend
         FROM fin_entries WHERE project_id = ? AND currency = ?`,
      r.project_id,
      currency,
    );
    const realLabor = Math.round((minutes / 60) * input.hourlyCostCents);
    const realDirect = money?.exp ?? 0;
    const collected = money?.inc ?? 0;
    const collectedNet = input.applyIgv ? Math.round(collected / (1 + IGV_RATE)) : collected;
    const realCost = realLabor + realDirect;
    out.push({
      projectId: r.project_id,
      projectName: r.project_name,
      quoteCode: q.code,
      currency,
      hourlyCostCents: input.hourlyCostCents,
      igv: input.applyIgv,
      estimated: { hours: totals.hours, laborCents: totals.laborCents, directCents: totals.directCents, costCents: totals.costCents, priceCents: totals.offeredCents, profitCents: totals.profitCents },
      real: { hours: realHours, laborCents: realLabor, directCents: realDirect, costCents: realCost, collectedCents: collected, collectedNetCents: collectedNet, pendingCents: money?.pend ?? 0, profitCents: collectedNet - realCost },
      deviation: { hoursPct: pct(realHours, totals.hours), costPct: pct(realCost, totals.costCents) },
      settled: collected > 0 && !(money?.pend ?? 0),
    });
  }
  return out.sort((a, b) => a.projectName.localeCompare(b.projectName, 'es'));
}
