import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { ProjectError } from '../workspace/projects.ts';
import { csvCell, getOpportunity } from './crm.ts';
import { getQuote } from './quotes.ts';

/**
 * Finanzas (§49): solo dinero real registrado por el usuario.
 *  - Una venta potencial NUNCA cuenta como cobrada: lo aceptado se registra como «por cobrar»
 *    y pasa a ingreso solo cuando el usuario marca que lo cobró.
 *  - Sin conexión bancaria ni operaciones financieras: aquí solo se registra.
 *  - Importes en céntimos; soles por defecto; otras monedas se suman por separado
 *    (no se inventan tipos de cambio).
 */

export type EntryKind = 'income' | 'expense';
export type EntryStatus = 'pending' | 'paid';

export interface Entry {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  amountCents: number;
  currency: string;
  description: string;
  category: string;
  businessId: string | null;
  businessName: string | null;
  projectId: string | null;
  projectName: string | null;
  opportunityId: string | null;
  dueDate: string | null;
  paidAt: string | null;
  recurringId: string | null;
  createdAt: string;
}

interface EntryRow {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  amount_cents: number;
  currency: string;
  description: string;
  category: string;
  business_id: string | null;
  business_name: string | null;
  project_id: string | null;
  project_name: string | null;
  opportunity_id: string | null;
  due_date: string | null;
  paid_at: string | null;
  recurring_id: string | null;
  created_at: string;
}

const SELECT = `SELECT e.*, b.name AS business_name, p.name AS project_name FROM fin_entries e
  LEFT JOIN businesses b ON b.id = e.business_id LEFT JOIN projects p ON p.id = e.project_id`;

const toEntry = (r: EntryRow): Entry => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  amountCents: r.amount_cents,
  currency: r.currency,
  description: r.description,
  category: r.category,
  businessId: r.business_id,
  businessName: r.business_name,
  projectId: r.project_id,
  projectName: r.project_name,
  opportunityId: r.opportunity_id,
  dueDate: r.due_date,
  paidAt: r.paid_at,
  recurringId: r.recurring_id,
  createdAt: r.created_at,
});

const fail = (status: number, message: string): never => {
  throw new ProjectError(status, message);
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function getEntry(db: Db, id: string): Entry {
  return toEntry(getRow<EntryRow>(db, `${SELECT} WHERE e.id = ?`, id) ?? fail(404, 'El movimiento no existe.'));
}

export interface EntryInput {
  kind?: EntryKind;
  status?: EntryStatus;
  amountCents?: number;
  currency?: string;
  description?: string;
  category?: string;
  businessId?: string | null;
  projectId?: string | null;
  opportunityId?: string | null;
  dueDate?: string | null;
  paidAt?: string | null;
}

function checkRefs(db: Db, i: EntryInput): void {
  if (i.businessId && !getRow(db, 'SELECT 1 FROM businesses WHERE id = ?', i.businessId)) fail(404, 'El negocio no existe.');
  if (i.projectId && !getRow(db, 'SELECT 1 FROM projects WHERE id = ?', i.projectId)) fail(404, 'El proyecto no existe.');
  if (i.opportunityId) getOpportunity(db, i.opportunityId);
  if (i.dueDate && !DATE.test(i.dueDate)) fail(400, 'Fecha inválida (AAAA-MM-DD).');
  if (i.paidAt && !DATE.test(i.paidAt)) fail(400, 'Fecha de pago inválida (AAAA-MM-DD).');
}

export function saveEntry(db: Db, input: EntryInput & { id?: string }, actor = 'usuario'): Entry {
  checkRefs(db, input);
  const t = new Date().toISOString();
  if (input.id) {
    const c = getEntry(db, input.id);
    const status = input.status ?? c.status;
    const amount = input.amountCents ?? c.amountCents;
    if (!(amount > 0)) fail(400, 'El importe debe ser mayor que cero.');
    run(
      db,
      `UPDATE fin_entries SET kind = ?, status = ?, amount_cents = ?, currency = ?, description = ?, category = ?, business_id = ?, project_id = ?, opportunity_id = ?, due_date = ?, paid_at = ?, updated_at = ? WHERE id = ?`,
      input.kind ?? c.kind,
      status,
      amount,
      (input.currency ?? c.currency).toUpperCase(),
      (input.description ?? c.description).trim().slice(0, 300),
      (input.category ?? c.category).trim().slice(0, 80),
      input.businessId === undefined ? c.businessId : input.businessId,
      input.projectId === undefined ? c.projectId : input.projectId,
      input.opportunityId === undefined ? c.opportunityId : input.opportunityId,
      input.dueDate === undefined ? c.dueDate : input.dueDate,
      status === 'paid' ? (input.paidAt ?? c.paidAt ?? localDate()) : null,
      t,
      c.id,
    );
    audit(db, { actor, action: 'finance.update', target: c.id, outcome: 'ok', details: { kind: input.kind ?? c.kind, status, amount } });
    return getEntry(db, c.id);
  }
  if (!input.kind) fail(400, 'Indica si es ingreso o gasto.');
  if (!(input.amountCents! > 0)) fail(400, 'El importe debe ser mayor que cero.');
  if (!input.description?.trim()) fail(400, 'Describe el movimiento.');
  const status = input.status ?? 'paid';
  const id = randomUUID();
  run(
    db,
    `INSERT INTO fin_entries (id, kind, status, amount_cents, currency, description, category, business_id, project_id, opportunity_id, due_date, paid_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.kind!,
    status,
    input.amountCents!,
    (input.currency ?? 'PEN').toUpperCase(),
    input.description!.trim().slice(0, 300),
    (input.category ?? '').trim().slice(0, 80),
    input.businessId ?? null,
    input.projectId ?? null,
    input.opportunityId ?? null,
    input.dueDate ?? null,
    status === 'paid' ? (input.paidAt ?? localDate()) : null,
    t,
    t,
  );
  audit(db, { actor, action: 'finance.create', target: id, outcome: 'ok', details: { kind: input.kind, status, amount: input.amountCents } });
  return getEntry(db, id);
}

export function markPaid(db: Db, id: string, paidAt = localDate()): Entry {
  const e = getEntry(db, id);
  if (e.status === 'paid') fail(409, 'Ya está registrado como pagado.');
  return saveEntry(db, { id, status: 'paid', paidAt });
}

export function deleteEntry(db: Db, id: string): void {
  const e = getEntry(db, id);
  run(db, 'DELETE FROM fin_entries WHERE id = ?', id);
  audit(db, { actor: 'usuario', action: 'finance.delete', target: id, outcome: 'ok', details: { kind: e.kind, amount: e.amountCents, description: e.description } });
}

export function listEntries(db: Db, filter: { month?: string; businessId?: string; status?: EntryStatus; kind?: EntryKind } = {}, limit = 1000): Entry[] {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.month) {
    // Pagados: por fecha de pago. Pendientes: por vencimiento (o sin fecha).
    where.push("((e.status = 'paid' AND substr(e.paid_at, 1, 7) = ?) OR (e.status = 'pending' AND (e.due_date IS NULL OR substr(e.due_date, 1, 7) <= ?)))");
    params.push(filter.month, filter.month);
  }
  if (filter.businessId) (where.push('e.business_id = ?'), params.push(filter.businessId));
  if (filter.status) (where.push('e.status = ?'), params.push(filter.status));
  if (filter.kind) (where.push('e.kind = ?'), params.push(filter.kind));
  return getRows<EntryRow>(db, `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY coalesce(e.paid_at, e.due_date, substr(e.created_at, 1, 10)) DESC, e.created_at DESC LIMIT ?`, ...params, limit).map(toEntry);
}

// ---------- Recurrentes ----------

export interface Recurring {
  id: string;
  kind: EntryKind;
  amountCents: number;
  currency: string;
  description: string;
  category: string;
  businessId: string | null;
  every: 'monthly' | 'yearly';
  nextDate: string;
  /** Día del mes original (para no desplazar los fines de mes). */
  day: number;
  active: boolean;
}

export function listRecurring(db: Db): Recurring[] {
  return getRows<{ id: string; kind: EntryKind; amount_cents: number; currency: string; description: string; category: string; business_id: string | null; every: Recurring['every']; next_date: string; day: number; active: number }>(
    db,
    'SELECT * FROM fin_recurring ORDER BY active DESC, next_date ASC',
  ).map((r) => ({ id: r.id, kind: r.kind, amountCents: r.amount_cents, currency: r.currency, description: r.description, category: r.category, businessId: r.business_id, every: r.every, nextDate: r.next_date, day: r.day, active: r.active === 1 }));
}

export function saveRecurring(db: Db, input: Omit<Recurring, 'id' | 'active' | 'day'> & { id?: string; active?: boolean }): Recurring {
  if (!(input.amountCents > 0)) fail(400, 'El importe debe ser mayor que cero.');
  if (!DATE.test(input.nextDate)) fail(400, 'Indica la próxima fecha (AAAA-MM-DD).');
  if (!input.description.trim()) fail(400, 'Describe el movimiento recurrente.');
  checkRefs(db, { businessId: input.businessId });
  const t = new Date().toISOString();
  const id = input.id ?? randomUUID();
  run(
    db,
    `INSERT INTO fin_recurring (id, kind, amount_cents, currency, description, category, business_id, every, next_date, day, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, amount_cents = excluded.amount_cents, currency = excluded.currency, description = excluded.description,
       category = excluded.category, business_id = excluded.business_id, every = excluded.every, next_date = excluded.next_date, day = excluded.day, active = excluded.active, updated_at = excluded.updated_at`,
    id,
    input.kind,
    input.amountCents,
    input.currency.toUpperCase(),
    input.description.trim().slice(0, 300),
    input.category.trim().slice(0, 80),
    input.businessId,
    input.every,
    input.nextDate,
    Number(input.nextDate.slice(8, 10)),
    input.active === false ? 0 : 1,
    t,
    t,
  );
  return listRecurring(db).find((r) => r.id === id)!;
}

export function deleteRecurring(db: Db, id: string): void {
  run(db, 'DELETE FROM fin_recurring WHERE id = ?', id);
}

/** Siguiente fecha conservando el día original (31 → 30 de noviembre → 31 de diciembre). */
function addPeriod(date: string, every: Recurring['every'], day: number): string {
  const [y, m] = date.split('-').map(Number) as [number, number, number];
  const next = every === 'monthly' ? new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())) : new Date(y + 1, m - 1, Math.min(day, new Date(y + 1, m, 0).getDate()));
  return localDate(next);
}

/** Los recurrentes vencidos se convierten en movimientos PENDIENTES (el usuario confirma el pago). */
export function materializeRecurring(db: Db, today = localDate()): number {
  let created = 0;
  transaction(db, () => {
    for (const r of listRecurring(db).filter((x) => x.active)) {
      let next = r.nextDate;
      for (let guard = 0; next <= today && guard < 36; guard++) {
        const exists = getRow(db, 'SELECT 1 FROM fin_entries WHERE recurring_id = ? AND due_date = ?', r.id, next);
        if (!exists) {
          const t = new Date().toISOString();
          run(
            db,
            `INSERT INTO fin_entries (id, kind, status, amount_cents, currency, description, category, business_id, due_date, recurring_id, created_at, updated_at)
             VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            randomUUID(),
            r.kind,
            r.amountCents,
            r.currency,
            r.description,
            r.category,
            r.businessId,
            next,
            r.id,
            t,
            t,
          );
          created++;
        }
        next = addPeriod(next, r.every, r.day);
      }
      if (next !== r.nextDate) run(db, 'UPDATE fin_recurring SET next_date = ? WHERE id = ?', next, r.id);
    }
  });
  return created;
}

// ---------- Desde una cotización aceptada ----------

/** Cotización aceptada → cobro PENDIENTE (no es ingreso hasta cobrarlo). Un registro por cotización. */
export function receivableFromQuote(db: Db, quoteId: string, dueDate: string | null = null): Entry {
  const q = getQuote(db, quoteId);
  if (q.status !== 'accepted') fail(409, 'Solo una cotización aceptada por el cliente genera un cobro pendiente.');
  if (getRow(db, "SELECT 1 FROM fin_entries WHERE quote_id = ? OR (description LIKE ? AND opportunity_id = ? AND kind = 'income')", q.id, `%${q.code}%`, q.opportunityId)) fail(409, 'Esta cotización ya tiene su cobro registrado.');
  const opp = getOpportunity(db, q.opportunityId);
  return transaction(db, () => {
    const entry = saveEntry(db, {
      kind: 'income',
      status: 'pending',
      amountCents: q.totals.totalCents,
      currency: q.input.currency,
      description: `Cobro de ${q.code} · ${opp.companyName}`,
      category: 'Ventas',
      businessId: opp.businessId,
      projectId: opp.projectId,
      opportunityId: opp.id,
      dueDate,
    });
    run(db, 'UPDATE fin_entries SET quote_id = ? WHERE id = ?', q.id, entry.id);
    return entry;
  });
}

// ---------- Resumen ----------

export interface MoneyByCurrency {
  [currency: string]: number;
}

const add = (m: MoneyByCurrency, c: string, v: number) => ((m[c] = (m[c] ?? 0) + v), m);

export interface FinanceSummary {
  month: string;
  income: MoneyByCurrency;
  expense: MoneyByCurrency;
  net: MoneyByCurrency;
  receivable: MoneyByCurrency;
  payable: MoneyByCurrency;
  overdue: Entry[];
  upcoming: Entry[];
  projects: { projectId: string; name: string; income: number; expense: number; profit: number; currency: string }[];
  budgets: { businessId: string; name: string; budgetCents: number; spentCents: number }[];
  ai: { runs: number; estimatedUsd: number };
}

export function financeSummary(db: Db, month = localDate().slice(0, 7), today = localDate()): FinanceSummary {
  materializeRecurring(db, today);
  const paid = getRows<{ kind: EntryKind; currency: string; total: number }>(db, "SELECT kind, currency, sum(amount_cents) AS total FROM fin_entries WHERE status = 'paid' AND substr(paid_at, 1, 7) = ? GROUP BY kind, currency", month);
  const pending = getRows<{ kind: EntryKind; currency: string; total: number }>(db, "SELECT kind, currency, sum(amount_cents) AS total FROM fin_entries WHERE status = 'pending' GROUP BY kind, currency");
  const income: MoneyByCurrency = {};
  const expense: MoneyByCurrency = {};
  const receivable: MoneyByCurrency = {};
  const payable: MoneyByCurrency = {};
  for (const r of paid) add(r.kind === 'income' ? income : expense, r.currency, r.total);
  for (const r of pending) add(r.kind === 'income' ? receivable : payable, r.currency, r.total);
  const net: MoneyByCurrency = {};
  for (const c of new Set([...Object.keys(income), ...Object.keys(expense)])) net[c] = (income[c] ?? 0) - (expense[c] ?? 0);
  const in30 = localDate(new Date(new Date(`${today}T12:00:00`).getTime() + 30 * 86_400_000));
  const overdue = getRows<EntryRow>(db, `${SELECT} WHERE e.status = 'pending' AND e.due_date < ? ORDER BY e.due_date`, today).map(toEntry);
  const upcoming = getRows<EntryRow>(db, `${SELECT} WHERE e.status = 'pending' AND e.due_date >= ? AND e.due_date <= ? ORDER BY e.due_date`, today, in30).map(toEntry);
  const projects = getRows<{ project_id: string; name: string; currency: string; income: number; expense: number }>(
    db,
    `SELECT e.project_id, p.name, e.currency,
            sum(CASE WHEN e.kind = 'income' THEN e.amount_cents ELSE 0 END) AS income,
            sum(CASE WHEN e.kind = 'expense' THEN e.amount_cents ELSE 0 END) AS expense
       FROM fin_entries e JOIN projects p ON p.id = e.project_id
      WHERE e.status = 'paid' GROUP BY e.project_id, e.currency ORDER BY p.name`,
  ).map((r) => ({ projectId: r.project_id, name: r.name, income: r.income, expense: r.expense, profit: r.income - r.expense, currency: r.currency }));
  const budgets = getRows<{ id: string; name: string; budget_cents: number; spent: number }>(
    db,
    `SELECT b.id, b.name, b.budget_cents,
            coalesce((SELECT sum(e.amount_cents) FROM fin_entries e WHERE e.business_id = b.id AND e.kind = 'expense' AND e.status = 'paid' AND e.currency = b.currency AND substr(e.paid_at, 1, 7) = ?), 0) AS spent
       FROM businesses b WHERE b.budget_cents > 0 AND b.status = 'active' ORDER BY b.name`,
    month,
  ).map((r) => ({ businessId: r.id, name: r.name, budgetCents: r.budget_cents, spentCents: r.spent }));
  // Las ejecuciones se guardan en UTC: el mes se cuenta con la hora local.
  const [y, m] = month.split('-').map(Number) as [number, number];
  const aiRow = getRow<{ runs: number; usd: number | null }>(db, 'SELECT count(*) AS runs, sum(cost_usd_estimated) AS usd FROM agent_runs WHERE started_at >= ? AND started_at < ?', new Date(y, m - 1, 1).toISOString(), new Date(y, m, 1).toISOString());
  return { month, income, expense, net, receivable, payable, overdue, upcoming, projects, budgets, ai: { runs: aiRow?.runs ?? 0, estimatedUsd: Math.round((aiRow?.usd ?? 0) * 100) / 100 } };
}

export function exportEntriesCsv(db: Db): string {
  const rows = listEntries(db, {}, -1);
  const head = ['Tipo', 'Estado', 'Importe', 'Moneda', 'Descripción', 'Categoría', 'Negocio', 'Proyecto', 'Vence', 'Pagado el'];
  const lines = rows.map((e) =>
    [e.kind === 'income' ? 'Ingreso' : 'Gasto', e.status === 'paid' ? (e.kind === 'income' ? 'Cobrado' : 'Pagado') : e.kind === 'income' ? 'Por cobrar' : 'Por pagar', (e.amountCents / 100).toFixed(2).replace('.', ','), e.currency, e.description, e.category, e.businessName, e.projectName, e.dueDate, e.paidAt]
      .map(csvCell)
      .join(';'),
  );
  return `﻿${[head.join(';'), ...lines].join('\r\n')}\r\n`;
}
