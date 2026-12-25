import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { ProjectError } from '../workspace/projects.ts';
import { getOpportunity, hasContactableContact } from './crm.ts';

/**
 * Motor de precios y cotizaciones (§47), 100 % determinista: la IA nunca pone precios.
 *  - Costo = horas × costo interno por hora + costos directos (hosting, dominio, servicios…).
 *  - Recomendado = costo × (1 + contingencia) × (1 + margen).
 *  - Mínimo autorizado = lo fija el usuario (por defecto, costo × (1 + contingencia)).
 *  - Ofrecer por debajo del mínimo exige aprobación explícita del usuario antes de enviar.
 *  - IGV (18 % en Perú) opcional y mostrado aparte: la base imponible es el precio ofrecido.
 *  - Beneficio estimado = ofrecido − costo (no es un ingreso: nada se cobra hasta registrarlo).
 * Todo en céntimos enteros para no perder precisión.
 */

export const IGV_RATE = 0.18;

export interface QuoteItem {
  description: string;
  hours: number;
}

export interface QuoteCost {
  description: string;
  cents: number;
}

export interface QuoteInput {
  items: QuoteItem[];
  hourlyCostCents: number;
  directCosts: QuoteCost[];
  contingencyPct: number;
  marginPct: number;
  /** null = costo con contingencia. */
  minimumCents: number | null;
  /** null = recomendado. */
  offeredCents: number | null;
  applyIgv: boolean;
  maintenanceMonthlyCents: number;
  paymentTerms: string;
  scope: string;
  exclusions: string;
  validDays: number;
  currency: string;
}

export interface QuoteTotals {
  hours: number;
  laborCents: number;
  directCents: number;
  costCents: number;
  contingencyCents: number;
  minimumCents: number;
  recommendedCents: number;
  offeredCents: number;
  discountVsRecommendedPct: number;
  profitCents: number;
  igvCents: number;
  totalCents: number;
  needsApproval: boolean;
}

const r = (n: number) => Math.round(n);

export function computeQuote(q: QuoteInput): QuoteTotals {
  const hours = q.items.reduce((s, i) => s + (i.hours > 0 ? i.hours : 0), 0);
  const laborCents = r(hours * q.hourlyCostCents);
  const directCents = q.directCosts.reduce((s, c) => s + Math.max(0, r(c.cents)), 0);
  const costCents = laborCents + directCents;
  const contingencyCents = r(costCents * (q.contingencyPct / 100));
  const recommendedCents = r((costCents + contingencyCents) * (1 + q.marginPct / 100));
  const minimumCents = q.minimumCents ?? costCents + contingencyCents;
  const offeredCents = q.offeredCents ?? recommendedCents;
  const igvCents = q.applyIgv ? r(offeredCents * IGV_RATE) : 0;
  return {
    hours,
    laborCents,
    directCents,
    costCents,
    contingencyCents,
    minimumCents,
    recommendedCents,
    offeredCents,
    discountVsRecommendedPct: recommendedCents ? Math.round(((recommendedCents - offeredCents) / recommendedCents) * 1000) / 10 : 0,
    profitCents: offeredCents - costCents,
    igvCents,
    totalCents: offeredCents + igvCents,
    needsApproval: offeredCents < minimumCents,
  };
}

/** Reparte un total según las horas de cada partida. La suma siempre coincide con el total. */
export function splitCents(total: number, hours: number[]): number[] {
  const sum = hours.reduce((s, h) => s + h, 0);
  const weights = sum > 0 ? hours : hours.map(() => 1);
  const all = sum > 0 ? sum : hours.length;
  let acc = 0;
  let given = 0;
  return weights.map((w, i) => {
    acc += w;
    const upTo = i === weights.length - 1 ? total : Math.round((total * acc) / all);
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

export function validateQuote(q: QuoteInput): void {
  if (!q.items.length || q.items.some((i) => !i.description.trim() || !(i.hours >= 0) || i.hours > 5000)) throw new ProjectError(400, 'Cada partida necesita una descripción y horas válidas.');
  if (!(q.hourlyCostCents > 0)) throw new ProjectError(400, 'Indica tu costo interno por hora (lo que te cuesta a ti una hora de trabajo).');
  if (q.contingencyPct < 0 || q.contingencyPct > 100 || q.marginPct < 0 || q.marginPct > 500) throw new ProjectError(400, 'Contingencia (0–100 %) o margen (0–500 %) fuera de rango.');
  if ((q.minimumCents ?? 0) < 0 || (q.offeredCents ?? 0) < 0) throw new ProjectError(400, 'Los importes no pueden ser negativos.');
  if (!(q.validDays >= 1 && q.validDays <= 180)) throw new ProjectError(400, 'La validez debe estar entre 1 y 180 días.');
}

export interface Quote {
  id: string;
  code: string;
  opportunityId: string;
  status: 'draft' | 'approved' | 'sent' | 'accepted' | 'rejected';
  input: QuoteInput;
  totals: QuoteTotals;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface QuoteRow {
  id: string;
  code: string;
  opportunity_id: string;
  status: Quote['status'];
  data: string;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

const toQuote = (row: QuoteRow): Quote => {
  const input = JSON.parse(row.data) as QuoteInput;
  return { id: row.id, code: row.code, opportunityId: row.opportunity_id, status: row.status, input, totals: computeQuote(input), approvedAt: row.approved_at, createdAt: row.created_at, updatedAt: row.updated_at };
};

export function getQuote(db: Db, id: string): Quote {
  const row = getRow<QuoteRow>(db, 'SELECT * FROM quotes WHERE id = ?', id);
  if (!row) throw new ProjectError(404, 'La cotización no existe.');
  return toQuote(row);
}

export function listQuotes(db: Db, opportunityId: string): Quote[] {
  return getRows<QuoteRow>(db, 'SELECT * FROM quotes WHERE opportunity_id = ? ORDER BY created_at DESC', opportunityId).map(toQuote);
}

function nextCode(db: Db): string {
  const year = new Date().getFullYear();
  // El mayor número usado, no la cantidad: al borrar una cotización quedan huecos.
  const n = (getRow<{ n: number | null }>(db, 'SELECT max(CAST(substr(code, 10) AS INTEGER)) AS n FROM quotes WHERE code LIKE ?', `COT-${year}-%`)?.n ?? 0) + 1;
  return `COT-${year}-${String(n).padStart(4, '0')}`;
}

/** Crea o actualiza un borrador. Editar una cotización aprobada la devuelve a borrador. */
export function saveQuote(db: Db, opportunityId: string, input: QuoteInput, id?: string): Quote {
  validateQuote(input);
  getOpportunity(db, opportunityId);
  const totals = computeQuote(input);
  const t = new Date().toISOString();
  if (id) {
    const cur = getQuote(db, id);
    if (cur.status === 'sent' || cur.status === 'accepted') throw new ProjectError(409, 'Una cotización enviada no se modifica: crea una nueva versión.');
    run(
      db,
      `UPDATE quotes SET data = ?, status = 'draft', cost_cents = ?, minimum_cents = ?, recommended_cents = ?, offered_cents = ?, needs_approval = ?, approved_at = NULL, updated_at = ? WHERE id = ?`,
      JSON.stringify(input),
      totals.costCents,
      totals.minimumCents,
      totals.recommendedCents,
      totals.offeredCents,
      totals.needsApproval ? 1 : 0,
      t,
      id,
    );
    return getQuote(db, id);
  }
  const newId = randomUUID();
  const opp = getOpportunity(db, opportunityId);
  transaction(db, () => {
    run(
      db,
      `INSERT INTO quotes (id, opportunity_id, code, data, cost_cents, minimum_cents, recommended_cents, offered_cents, needs_approval, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId,
      opportunityId,
      nextCode(db),
      JSON.stringify(input),
      totals.costCents,
      totals.minimumCents,
      totals.recommendedCents,
      totals.offeredCents,
      totals.needsApproval ? 1 : 0,
      t,
      t,
    );
    run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'quote', ?, ?)", opp.companyId, opportunityId, 'Cotización creada (borrador)', t);
  });
  return getQuote(db, newId);
}

/** Desde qué estado se puede pasar a cada uno. */
const NEXT: Record<Quote['status'], readonly Quote['status'][]> = {
  draft: ['approved', 'sent'],
  approved: ['sent'],
  sent: ['accepted', 'rejected'],
  accepted: [],
  rejected: [],
};
const STATUS_LABELS: Record<Quote['status'], string> = { draft: 'en borrador', approved: 'aprobada', sent: 'enviada', accepted: 'aceptada por el cliente', rejected: 'rechazada' };

/**
 * Cambios de estado con controles (§47, §45):
 *  - aprobar: el usuario autoriza un precio por debajo del mínimo;
 *  - enviar: requiere estar aprobada si estaba por debajo del mínimo y un contacto autorizado.
 */
export function setQuoteStatus(db: Db, id: string, status: Quote['status']): Quote {
  const q = getQuote(db, id);
  const opp = getOpportunity(db, q.opportunityId);
  if (!NEXT[q.status].includes(status)) throw new ProjectError(409, `Una cotización ${STATUS_LABELS[q.status]} no puede pasar a ${STATUS_LABELS[status]}.`);
  const t = new Date().toISOString();
  if (status === 'approved') {
    run(db, "UPDATE quotes SET status = 'approved', approved_at = ?, updated_at = ? WHERE id = ?", t, t, id);
    audit(db, { actor: 'usuario', action: 'quote.approve', target: id, outcome: 'ok', details: { offered: q.totals.offeredCents, minimum: q.totals.minimumCents } });
  } else {
    if (status === 'sent') {
      if (q.totals.needsApproval && q.status !== 'approved') throw new ProjectError(409, 'El precio ofrecido está por debajo del mínimo autorizado: apruébala antes de enviarla.');
      if (!hasContactableContact(db, opp.companyId)) throw new ProjectError(409, 'Para enviarla, la empresa necesita un contacto con consentimiento registrado (§45).');
    }
    run(db, 'UPDATE quotes SET status = ?, updated_at = ? WHERE id = ?', status, t, id);
  }
  run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'quote', ?, ?)", opp.companyId, opp.id, `Cotización ${q.code} ${STATUS_LABELS[status]}`, t);
  return getQuote(db, id);
}

export function deleteQuote(db: Db, id: string): void {
  const q = getQuote(db, id);
  if (q.status === 'sent' || q.status === 'accepted') throw new ProjectError(409, 'No se elimina una cotización enviada: queda como registro.');
  run(db, 'DELETE FROM quotes WHERE id = ?', id);
}

/** Valores iniciales razonables para una web pequeña en Perú (el usuario los ajusta). */
export function defaultQuoteInput(): QuoteInput {
  return {
    items: [
      { description: 'Análisis de requisitos y diseño', hours: 6 },
      { description: 'Desarrollo e implementación', hours: 24 },
      { description: 'Pruebas, ajustes y publicación', hours: 6 },
    ],
    hourlyCostCents: 0,
    directCosts: [],
    contingencyPct: 15,
    marginPct: 30,
    minimumCents: null,
    offeredCents: null,
    applyIgv: false,
    maintenanceMonthlyCents: 0,
    paymentTerms: '50 % al aprobar la propuesta y 50 % a la entrega.',
    scope: '',
    exclusions: 'Contenido (textos e imágenes) a cargo del cliente. Cambios fuera del alcance se cotizan aparte.',
    validDays: 15,
    currency: 'PEN',
  };
}
