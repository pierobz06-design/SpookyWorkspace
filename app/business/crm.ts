import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { indexEntity, removeEntity } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { ProjectError } from '../workspace/projects.ts';

/**
 * Business Engine mínimo (§40–45): negocios independientes y CRM propio.
 * Base inicial vacía: nada de empresas, contactos ni oportunidades de ejemplo (§57).
 * Cumplimiento (§45): una oportunidad no puede pasar a "contactado" o a un estado posterior si la
 * empresa no tiene al menos un contacto con consentimiento registrado y sin baja.
 * Importes en céntimos (enteros) para no perder precisión; soles (PEN) por defecto.
 */

export const STAGES = [
  'identified',
  'research',
  'qualified',
  'contact_authorized',
  'contacted',
  'interested',
  'proposal',
  'negotiation',
  'meeting_pending',
  'accepted',
  'rejected',
  'active_client',
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  identified: 'Identificado',
  research: 'En investigación',
  qualified: 'Calificado',
  contact_authorized: 'Contacto autorizado',
  contacted: 'Contactado',
  interested: 'Interesado',
  proposal: 'Propuesta',
  negotiation: 'Negociación',
  meeting_pending: 'Reunión pendiente',
  accepted: 'Aceptado',
  rejected: 'Rechazado',
  active_client: 'Cliente activo',
};

/** Estados que implican haber contactado (o contactar) a una persona: requieren consentimiento. */
const NEEDS_CONSENT = new Set<Stage>(['contacted', 'interested', 'proposal', 'negotiation', 'meeting_pending', 'accepted', 'active_client']);

const now = () => new Date().toISOString();
const clean = (s: string | undefined, max: number) => (s ?? '').trim().slice(0, max);

function fail(status: number, message: string): never {
  throw new ProjectError(status, message);
}

// ---------- Negocios ----------

export interface Business {
  id: string;
  name: string;
  description: string;
  objectives: string;
  strategy: string;
  budgetCents: number;
  currency: string;
  status: 'active' | 'paused' | 'archived' | 'closed';
  createdAt: string;
  updatedAt: string;
  companies: number;
  openOpportunities: number;
  projects: number;
}

export function listBusinesses(db: Db): Business[] {
  return getRows<{
    id: string;
    name: string;
    description: string;
    objectives: string;
    strategy: string;
    budget_cents: number;
    currency: string;
    status: Business['status'];
    created_at: string;
    updated_at: string;
    companies: number;
    open_opps: number;
    projects: number;
  }>(
    db,
    `SELECT b.*,
            (SELECT count(*) FROM companies c WHERE c.business_id = b.id) AS companies,
            (SELECT count(*) FROM opportunities o WHERE o.business_id = b.id AND o.stage NOT IN ('rejected', 'active_client', 'accepted')) AS open_opps,
            (SELECT count(*) FROM projects p WHERE p.business_id = b.id) AS projects
       FROM businesses b ORDER BY b.status = 'active' DESC, b.updated_at DESC`,
  ).map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    objectives: r.objectives,
    strategy: r.strategy,
    budgetCents: r.budget_cents,
    currency: r.currency,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    companies: r.companies,
    openOpportunities: r.open_opps,
    projects: r.projects,
  }));
}

/** Solo se elimina un negocio vacío: sus empresas, proyectos y movimientos nunca se borran en cascada. */
export function deleteBusiness(db: Db, id: string): void {
  if (!getRow(db, 'SELECT 1 FROM businesses WHERE id = ?', id)) fail(404, 'El negocio no existe.');
  const used =
    getRow(db, 'SELECT 1 FROM companies WHERE business_id = ?', id) ??
    getRow(db, 'SELECT 1 FROM projects WHERE business_id = ?', id) ??
    getRow(db, 'SELECT 1 FROM opportunities WHERE business_id = ?', id) ??
    getRow(db, 'SELECT 1 FROM fin_entries WHERE business_id = ?', id);
  if (used) fail(409, 'El negocio tiene empresas, proyectos, oportunidades o movimientos: archívalo en lugar de eliminarlo.');
  run(db, 'DELETE FROM businesses WHERE id = ?', id);
  audit(db, { actor: 'usuario', action: 'crm.business.delete', target: id, outcome: 'ok' });
}

export interface BusinessInput {
  name?: string;
  description?: string;
  objectives?: string;
  strategy?: string;
  budgetCents?: number;
  currency?: string;
  status?: Business['status'];
}

export function saveBusiness(db: Db, input: BusinessInput & { id?: string }): Business {
  const t = now();
  try {
    if (input.id) {
      const cur = listBusinesses(db).find((b) => b.id === input.id) ?? fail(404, 'El negocio no existe.');
      run(
        db,
        'UPDATE businesses SET name = ?, description = ?, objectives = ?, strategy = ?, budget_cents = ?, currency = ?, status = ?, updated_at = ? WHERE id = ?',
        input.name !== undefined ? clean(input.name, 120) : cur.name,
        input.description !== undefined ? clean(input.description, 2000) : cur.description,
        input.objectives !== undefined ? clean(input.objectives, 4000) : cur.objectives,
        input.strategy !== undefined ? clean(input.strategy, 8000) : cur.strategy,
        input.budgetCents ?? cur.budgetCents,
        input.currency ?? cur.currency,
        input.status ?? cur.status,
        t,
        input.id,
      );
      if (input.status && input.status !== cur.status) audit(db, { actor: 'usuario', action: 'business.status', target: input.id, outcome: 'ok', details: { from: cur.status, to: input.status } });
      return listBusinesses(db).find((b) => b.id === input.id)!;
    }
    const id = randomUUID();
    run(
      db,
      'INSERT INTO businesses (id, name, description, objectives, strategy, budget_cents, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      clean(input.name, 120),
      clean(input.description, 2000),
      clean(input.objectives, 4000),
      clean(input.strategy, 8000),
      input.budgetCents ?? 0,
      input.currency ?? 'PEN',
      t,
      t,
    );
    audit(db, { actor: 'usuario', action: 'business.create', target: id, outcome: 'ok' });
    return listBusinesses(db).find((b) => b.id === id)!;
  } catch (e) {
    if (/UNIQUE/.test((e as Error).message)) fail(409, 'Ya existe un negocio con ese nombre.');
    if (/CHECK/.test((e as Error).message)) fail(400, 'Revisa los datos: el nombre debe tener entre 2 y 120 caracteres.');
    throw e;
  }
}

// ---------- Empresas y contactos ----------

export interface Contact {
  id: string;
  companyId: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  consentStatus: 'unknown' | 'granted' | 'denied' | 'withdrawn';
  consentBasis: string;
  consentAt: string | null;
  optOut: boolean;
  notes: string;
  /** Se le puede contactar: consentimiento registrado y sin baja. */
  contactable: boolean;
}

export interface Company {
  id: string;
  businessId: string | null;
  businessName: string | null;
  name: string;
  ruc: string | null;
  industry: string;
  city: string;
  website: string;
  source: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  contacts: Contact[];
}

interface ContactRow {
  id: string;
  company_id: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  consent_status: Contact['consentStatus'];
  consent_basis: string;
  consent_at: string | null;
  opt_out: number;
  notes: string;
}

const toContact = (r: ContactRow): Contact => ({
  id: r.id,
  companyId: r.company_id,
  name: r.name,
  role: r.role,
  email: r.email,
  phone: r.phone,
  consentStatus: r.consent_status,
  consentBasis: r.consent_basis,
  consentAt: r.consent_at,
  optOut: r.opt_out === 1,
  notes: r.notes,
  contactable: r.consent_status === 'granted' && r.opt_out === 0,
});

export function listCompanies(db: Db, filter: { q?: string; businessId?: string; id?: string } = {}, limit = 500): Company[] {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.id) {
    where.push('c.id = ?');
    params.push(filter.id);
  }
  if (filter.businessId) {
    where.push('c.business_id = ?');
    params.push(filter.businessId);
  }
  if (filter.q?.trim()) {
    const like = `%${filter.q.trim().replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    where.push("(c.name LIKE ? ESCAPE '\\' OR c.ruc LIKE ? ESCAPE '\\' OR c.industry LIKE ? ESCAPE '\\' OR c.city LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  const rows = getRows<{
    id: string;
    business_id: string | null;
    business_name: string | null;
    name: string;
    ruc: string | null;
    industry: string;
    city: string;
    website: string;
    source: string;
    notes: string;
    created_at: string;
    updated_at: string;
  }>(db, `SELECT c.*, b.name AS business_name FROM companies c LEFT JOIN businesses b ON b.id = c.business_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.updated_at DESC LIMIT ?`, ...params, limit);
  const contacts = new Map<string, Contact[]>();
  if (rows.length) {
    for (const c of getRows<ContactRow>(db, `SELECT * FROM contacts WHERE company_id IN (${rows.map(() => '?').join(', ')}) ORDER BY name`, ...rows.map((r) => r.id))) {
      contacts.set(c.company_id, [...(contacts.get(c.company_id) ?? []), toContact(c)]);
    }
  }
  return rows.map((r) => ({
    id: r.id,
    businessId: r.business_id,
    businessName: r.business_name,
    name: r.name,
    ruc: r.ruc,
    industry: r.industry,
    city: r.city,
    website: r.website,
    source: r.source,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    contacts: contacts.get(r.id) ?? [],
  }));
}

export function getCompany(db: Db, id: string): Company {
  return listCompanies(db, { id })[0] ?? fail(404, 'La empresa no existe.');
}

export interface CompanyInput {
  businessId?: string | null;
  name?: string;
  ruc?: string | null;
  industry?: string;
  city?: string;
  website?: string;
  source?: string;
  notes?: string;
}

export function saveCompany(db: Db, input: CompanyInput & { id?: string }): Company {
  const ruc = input.ruc === undefined ? undefined : input.ruc && input.ruc.trim() ? input.ruc.trim() : null;
  if (ruc && !/^(10|15|16|17|20)\d{9}$/.test(ruc)) fail(400, 'El RUC debe tener 11 dígitos y empezar por 10, 15, 16, 17 o 20.');
  if (input.website && input.website.trim() && !/^https?:\/\//i.test(input.website.trim())) fail(400, 'La web debe empezar por http:// o https://.');
  const t = now();
  try {
    let id = input.id;
    if (id) {
      const cur = getRow<{ id: string; business_id: string | null; name: string; ruc: string | null; industry: string; city: string; website: string; source: string; notes: string }>(db, 'SELECT * FROM companies WHERE id = ?', id) ?? fail(404, 'La empresa no existe.');
      run(
        db,
        'UPDATE companies SET business_id = ?, name = ?, ruc = ?, industry = ?, city = ?, website = ?, source = ?, notes = ?, updated_at = ? WHERE id = ?',
        input.businessId !== undefined ? input.businessId : cur.business_id,
        input.name !== undefined ? clean(input.name, 200) : cur.name,
        ruc !== undefined ? ruc : cur.ruc,
        input.industry !== undefined ? clean(input.industry, 120) : cur.industry,
        input.city !== undefined ? clean(input.city, 120) : cur.city,
        input.website !== undefined ? clean(input.website, 300) : cur.website,
        input.source !== undefined ? clean(input.source, 500) : cur.source,
        input.notes !== undefined ? clean(input.notes, 4000) : cur.notes,
        t,
        id,
      );
    } else {
      id = randomUUID();
      run(
        db,
        'INSERT INTO companies (id, business_id, name, ruc, industry, city, website, source, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        input.businessId ?? null,
        clean(input.name, 200),
        ruc ?? null,
        clean(input.industry, 120),
        clean(input.city, 120),
        clean(input.website, 300),
        clean(input.source, 500),
        clean(input.notes, 4000),
        t,
        t,
      );
      audit(db, { actor: 'usuario', action: 'crm.company.create', target: id, outcome: 'ok' });
    }
    const c = getCompany(db, id);
    indexEntity(db, 'company', c.id, c.name, [c.industry, c.city, c.notes, c.ruc ?? ''].join(' '));
    return c;
  } catch (e) {
    if (e instanceof ProjectError) throw e;
    if (/UNIQUE/.test((e as Error).message)) fail(409, 'Ya hay una empresa registrada con ese RUC.');
    if (/CHECK/.test((e as Error).message)) fail(400, 'Revisa los datos de la empresa (nombre de 2 a 200 caracteres).');
    if (/FOREIGN KEY/.test((e as Error).message)) fail(400, 'El negocio indicado no existe.');
    throw e;
  }
}

export function deleteCompany(db: Db, id: string): void {
  getCompany(db, id);
  transaction(db, () => {
    for (const o of getRows<{ id: string }>(db, 'SELECT id FROM opportunities WHERE company_id = ?', id)) removeEntity(db, 'opportunity', o.id);
    removeEntity(db, 'company', id);
    run(db, 'DELETE FROM companies WHERE id = ?', id);
    audit(db, { actor: 'usuario', action: 'crm.company.delete', target: id, outcome: 'ok' });
  });
}

export interface ContactInput {
  companyId?: string;
  name?: string;
  role?: string;
  email?: string;
  phone?: string;
  consentStatus?: Contact['consentStatus'];
  consentBasis?: string;
  optOut?: boolean;
  notes?: string;
}

/**
 * Guarda un contacto. Registrar consentimiento exige indicar su base (cómo y cuándo lo dio).
 * Una baja ("no contactar") anula cualquier consentimiento y no se puede revertir sin un
 * consentimiento nuevo y explícito.
 */
export function saveContact(db: Db, input: ContactInput & { id?: string }): Contact {
  if (input.email && input.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) fail(400, 'El correo no tiene un formato válido.');
  const t = now();
  let id = input.id;
  const cur = id ? (getRow<ContactRow>(db, 'SELECT * FROM contacts WHERE id = ?', id) ?? fail(404, 'El contacto no existe.')) : null;
  let consent = input.consentStatus ?? cur?.consent_status ?? 'unknown';
  const basis = input.consentBasis !== undefined ? clean(input.consentBasis, 500) : (cur?.consent_basis ?? '');
  let optOut = input.optOut ?? (cur ? cur.opt_out === 1 : false);
  if (consent === 'granted' && basis.length < 5) fail(400, 'Para registrar el consentimiento, indica cómo y cuándo lo dio (por ejemplo: "Formulario web, 03/12/2026").');
  if (optOut && input.consentStatus === 'granted' && cur?.opt_out === 1) {
    // Volver a autorizar tras una baja: solo con un consentimiento nuevo explícito.
    optOut = false;
  } else if (optOut) {
    consent = consent === 'granted' ? 'withdrawn' : consent;
  }
  const consentChanged = !cur || cur.consent_status !== consent || (cur.opt_out === 1) !== optOut;
  const companyId = input.companyId ?? cur?.company_id ?? fail(400, 'Indica la empresa del contacto.');
  if (!getRow(db, 'SELECT 1 FROM companies WHERE id = ?', companyId)) fail(404, 'La empresa no existe.');
  try {
    transaction(db, () => {
      if (cur) {
        run(
          db,
          'UPDATE contacts SET company_id = ?, name = ?, role = ?, email = ?, phone = ?, consent_status = ?, consent_basis = ?, consent_at = ?, opt_out = ?, notes = ?, updated_at = ? WHERE id = ?',
          companyId,
          input.name !== undefined ? clean(input.name, 160) : cur.name,
          input.role !== undefined ? clean(input.role, 120) : cur.role,
          input.email !== undefined ? clean(input.email, 200) : cur.email,
          input.phone !== undefined ? clean(input.phone, 40) : cur.phone,
          consent,
          basis,
          consentChanged ? t : cur.consent_at,
          optOut ? 1 : 0,
          input.notes !== undefined ? clean(input.notes, 2000) : cur.notes,
          t,
          cur.id,
        );
      } else {
        id = randomUUID();
        run(
          db,
          'INSERT INTO contacts (id, company_id, name, role, email, phone, consent_status, consent_basis, consent_at, opt_out, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          id,
          companyId,
          clean(input.name, 160),
          clean(input.role, 120),
          clean(input.email, 200),
          clean(input.phone, 40),
          consent,
          basis,
          consent === 'unknown' ? null : t,
          optOut ? 1 : 0,
          clean(input.notes, 2000),
          t,
          t,
        );
      }
      if (consentChanged) {
        const label = optOut ? 'pidió no ser contactado (baja)' : consent === 'granted' ? `dio su consentimiento (${basis})` : consent === 'denied' ? 'no dio su consentimiento' : consent === 'withdrawn' ? 'retiró su consentimiento' : 'sin consentimiento registrado';
        run(db, "INSERT INTO crm_activities (company_id, contact_id, type, summary, created_at) VALUES (?, ?, 'consent', ?, ?)", companyId, id!, `${clean(input.name, 160) || cur?.name}: ${label}`, t);
        audit(db, { actor: 'usuario', action: 'crm.consent', target: id!, outcome: 'ok', details: { consent, optOut } });
      }
    });
  } catch (e) {
    if (/CHECK/.test((e as Error).message)) fail(400, 'Revisa los datos del contacto (nombre de 2 a 160 caracteres).');
    throw e;
  }
  return toContact(getRow<ContactRow>(db, 'SELECT * FROM contacts WHERE id = ?', id!)!);
}

export function deleteContact(db: Db, id: string): void {
  run(db, 'DELETE FROM contacts WHERE id = ?', id);
  audit(db, { actor: 'usuario', action: 'crm.contact.delete', target: id, outcome: 'ok' });
}

// ---------- Oportunidades ----------

export interface Opportunity {
  id: string;
  businessId: string | null;
  businessName: string | null;
  companyId: string;
  companyName: string;
  title: string;
  need: string;
  stage: Stage;
  valueCents: number | null;
  currency: string;
  nextAction: string;
  nextActionAt: string | null;
  projectId: string | null;
  lostReason: string;
  createdAt: string;
  updatedAt: string;
}

interface OppRow {
  id: string;
  business_id: string | null;
  business_name: string | null;
  company_id: string;
  company_name: string;
  title: string;
  need: string;
  stage: Stage;
  value_cents: number | null;
  currency: string;
  next_action: string;
  next_action_at: string | null;
  project_id: string | null;
  lost_reason: string;
  created_at: string;
  updated_at: string;
}

const OPP_SELECT = `SELECT o.*, c.name AS company_name, b.name AS business_name FROM opportunities o
  JOIN companies c ON c.id = o.company_id LEFT JOIN businesses b ON b.id = o.business_id`;

const toOpp = (r: OppRow): Opportunity => ({
  id: r.id,
  businessId: r.business_id,
  businessName: r.business_name,
  companyId: r.company_id,
  companyName: r.company_name,
  title: r.title,
  need: r.need,
  stage: r.stage,
  valueCents: r.value_cents,
  currency: r.currency,
  nextAction: r.next_action,
  nextActionAt: r.next_action_at,
  projectId: r.project_id,
  lostReason: r.lost_reason,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function listOpportunities(db: Db, filter: { stage?: Stage; businessId?: string; companyId?: string; q?: string } = {}, limit = 500): Opportunity[] {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.stage) (where.push('o.stage = ?'), params.push(filter.stage));
  if (filter.businessId) (where.push('o.business_id = ?'), params.push(filter.businessId));
  if (filter.companyId) (where.push('o.company_id = ?'), params.push(filter.companyId));
  if (filter.q?.trim()) {
    const like = `%${filter.q.trim().replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    where.push("(o.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR o.need LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }
  return getRows<OppRow>(db, `${OPP_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY coalesce(o.next_action_at, '9999') ASC, o.updated_at DESC LIMIT ?`, ...params, limit).map(toOpp);
}

export function getOpportunity(db: Db, id: string): Opportunity {
  const r = getRow<OppRow>(db, `${OPP_SELECT} WHERE o.id = ?`, id);
  if (!r) fail(404, 'La oportunidad no existe.');
  return toOpp(r);
}

export interface OpportunityInput {
  businessId?: string | null;
  companyId?: string;
  title?: string;
  need?: string;
  stage?: Stage;
  valueCents?: number | null;
  currency?: string;
  nextAction?: string;
  nextActionAt?: string | null;
  projectId?: string | null;
  lostReason?: string;
}

/** ¿La empresa tiene a alguien a quien se pueda contactar legítimamente? */
export function hasContactableContact(db: Db, companyId: string): boolean {
  return Boolean(getRow(db, "SELECT 1 FROM contacts WHERE company_id = ? AND consent_status = 'granted' AND opt_out = 0", companyId));
}

export function saveOpportunity(db: Db, input: OpportunityInput & { id?: string }): Opportunity {
  const t = now();
  const cur = input.id ? getOpportunity(db, input.id) : null;
  const companyId = input.companyId ?? cur?.companyId ?? fail(400, 'Indica la empresa.');
  if (!getRow(db, 'SELECT 1 FROM companies WHERE id = ?', companyId)) fail(404, 'La empresa no existe.');
  const stage: Stage = input.stage ?? cur?.stage ?? 'identified';
  if (NEEDS_CONSENT.has(stage) && stage !== cur?.stage && !hasContactableContact(db, companyId)) {
    fail(409, `Para pasar a «${STAGE_LABELS[stage]}», la empresa necesita al menos un contacto con consentimiento registrado y sin baja (§45).`);
  }
  if (stage === 'rejected' && !(input.lostReason ?? cur?.lostReason ?? '').trim()) fail(400, 'Indica el motivo del rechazo: sirve para aprender y para no volver a insistir.');
  const id = cur?.id ?? randomUUID();
  try {
    transaction(db, () => {
      const values = {
        business_id: input.businessId !== undefined ? input.businessId : (cur?.businessId ?? null),
        title: input.title !== undefined ? clean(input.title, 200) : (cur?.title ?? ''),
        need: input.need !== undefined ? clean(input.need, 4000) : (cur?.need ?? ''),
        value_cents: input.valueCents !== undefined ? input.valueCents : (cur?.valueCents ?? null),
        currency: input.currency ?? cur?.currency ?? 'PEN',
        next_action: input.nextAction !== undefined ? clean(input.nextAction, 300) : (cur?.nextAction ?? ''),
        next_action_at: input.nextActionAt !== undefined ? input.nextActionAt : (cur?.nextActionAt ?? null),
        project_id: input.projectId !== undefined ? input.projectId : (cur?.projectId ?? null),
        lost_reason: input.lostReason !== undefined ? clean(input.lostReason, 1000) : (cur?.lostReason ?? ''),
      };
      if (cur) {
        run(
          db,
          `UPDATE opportunities SET business_id = ?, company_id = ?, title = ?, need = ?, stage = ?, value_cents = ?, currency = ?, next_action = ?,
             next_action_at = ?, project_id = ?, lost_reason = ?, updated_at = ? WHERE id = ?`,
          values.business_id,
          companyId,
          values.title,
          values.need,
          stage,
          values.value_cents,
          values.currency,
          values.next_action,
          values.next_action_at,
          values.project_id,
          values.lost_reason,
          t,
          id,
        );
      } else {
        run(
          db,
          `INSERT INTO opportunities (id, business_id, company_id, title, need, stage, value_cents, currency, next_action, next_action_at, project_id, lost_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          values.business_id,
          companyId,
          values.title,
          values.need,
          stage,
          values.value_cents,
          values.currency,
          values.next_action,
          values.next_action_at,
          values.project_id,
          values.lost_reason,
          t,
          t,
        );
      }
      if (!cur || cur.stage !== stage) {
        run(
          db,
          "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'stage_change', ?, ?)",
          companyId,
          id,
          cur ? `${STAGE_LABELS[cur.stage]} → ${STAGE_LABELS[stage]}` : `Oportunidad creada: ${STAGE_LABELS[stage]}`,
          t,
        );
      }
      // Próxima acción con fecha → seguimiento pendiente (aparece en Inicio cuando vence).
      const scheduled = Boolean(values.next_action && values.next_action_at);
      const changed = values.next_action !== (cur?.nextAction ?? '') || values.next_action_at !== (cur?.nextActionAt ?? null);
      // Al cambiarla o quitarla, el seguimiento anterior se cierra.
      if (changed && (scheduled || (cur?.nextAction && cur.nextActionAt))) run(db, "UPDATE crm_activities SET done_at = ? WHERE opportunity_id = ? AND type = 'follow_up' AND done_at IS NULL", t, id);
      if (changed && scheduled) {
        run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, due_at, created_at) VALUES (?, ?, 'follow_up', ?, ?, ?)", companyId, id, values.next_action, values.next_action_at, t);
      }
    });
  } catch (e) {
    if (e instanceof ProjectError) throw e;
    if (/CHECK/.test((e as Error).message)) fail(400, 'Revisa los datos de la oportunidad (título de 2 a 200 caracteres, importe positivo).');
    if (/FOREIGN KEY/.test((e as Error).message)) fail(400, 'El negocio o el proyecto indicado no existe.');
    throw e;
  }
  const o = getOpportunity(db, id);
  indexEntity(db, 'opportunity', o.id, `${o.title} · ${o.companyName}`, o.need);
  return o;
}

export function deleteOpportunity(db: Db, id: string): void {
  getOpportunity(db, id);
  removeEntity(db, 'opportunity', id);
  run(db, 'DELETE FROM opportunities WHERE id = ?', id);
}

// ---------- Actividades y seguimientos ----------

export interface Activity {
  id: number;
  companyId: string;
  opportunityId: string | null;
  contactId: string | null;
  type: 'note' | 'call' | 'meeting' | 'email' | 'proposal' | 'quote' | 'stage_change' | 'follow_up' | 'consent';
  summary: string;
  dueAt: string | null;
  doneAt: string | null;
  createdAt: string;
}

export function listActivities(db: Db, filter: { companyId?: string; opportunityId?: string }): Activity[] {
  const [col, val] = filter.opportunityId ? ['opportunity_id', filter.opportunityId] : ['company_id', filter.companyId ?? ''];
  return getRows<{ id: number; company_id: string; opportunity_id: string | null; contact_id: string | null; type: Activity['type']; summary: string; due_at: string | null; done_at: string | null; created_at: string }>(
    db,
    `SELECT * FROM crm_activities WHERE ${col} = ? ORDER BY id DESC LIMIT 200`,
    val,
  ).map((r) => ({ id: r.id, companyId: r.company_id, opportunityId: r.opportunity_id, contactId: r.contact_id, type: r.type, summary: r.summary, dueAt: r.due_at, doneAt: r.done_at, createdAt: r.created_at }));
}

export function addActivity(db: Db, input: { companyId?: string; opportunityId?: string; contactId?: string | null; type: Activity['type']; summary: string; dueAt?: string | null }): Activity {
  const companyId = input.companyId ?? (input.opportunityId ? getOpportunity(db, input.opportunityId).companyId : fail(400, 'Indica la empresa o la oportunidad.'));
  if (['call', 'meeting', 'email'].includes(input.type) && input.contactId) {
    const c = getRow<ContactRow>(db, 'SELECT * FROM contacts WHERE id = ?', input.contactId);
    if (!c || c.consent_status !== 'granted' || c.opt_out === 1) fail(409, 'Ese contacto no tiene consentimiento registrado o pidió no ser contactado (§45).');
  }
  const t = now();
  const id = Number(
    db
      .prepare('INSERT INTO crm_activities (company_id, opportunity_id, contact_id, type, summary, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(companyId, input.opportunityId ?? null, input.contactId ?? null, input.type, clean(input.summary, 2000), input.dueAt ?? null, t).lastInsertRowid,
  );
  run(db, 'UPDATE companies SET updated_at = ? WHERE id = ?', t, companyId);
  return listActivities(db, { companyId }).find((a) => a.id === id)!;
}

export function completeActivity(db: Db, id: number): void {
  run(db, 'UPDATE crm_activities SET done_at = ? WHERE id = ? AND done_at IS NULL', now(), id);
}

export interface DueFollowUp {
  id: number;
  summary: string;
  dueAt: string;
  companyId: string;
  companyName: string;
  opportunityId: string | null;
  opportunityTitle: string | null;
}

/** Seguimientos pendientes que vencen hasta el final de hoy (para Inicio). */
export function dueFollowUps(db: Db, until = new Date()): DueFollowUp[] {
  const end = new Date(until);
  end.setHours(23, 59, 59, 999);
  return getRows<{ id: number; summary: string; due_at: string; company_id: string; company_name: string; opportunity_id: string | null; title: string | null }>(
    db,
    `SELECT a.id, a.summary, a.due_at, a.company_id, c.name AS company_name, a.opportunity_id, o.title
       FROM crm_activities a JOIN companies c ON c.id = a.company_id LEFT JOIN opportunities o ON o.id = a.opportunity_id
      WHERE a.type = 'follow_up' AND a.done_at IS NULL AND a.due_at IS NOT NULL AND a.due_at <= ?
        AND (o.stage IS NULL OR o.stage NOT IN ('rejected'))
      ORDER BY a.due_at LIMIT 20`,
    end.toISOString(),
  ).map((r) => ({ id: r.id, summary: r.summary, dueAt: r.due_at, companyId: r.company_id, companyName: r.company_name, opportunityId: r.opportunity_id, opportunityTitle: r.title }));
}

// ---------- Exportación ----------

/** Celda de CSV. Un texto que Excel tomaría por fórmula se neutraliza con un apóstrofo (los teléfonos +51… no lo son). */
export function csvCell(v: string | number | null): string {
  const s = v === null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^\+[\d ]+$/.test(s) ? `'${s}` : s;
  return safe !== s || /[",;\n\r]/.test(s) ? `"${safe.replace(/"/g, '""')}"` : s;
}

function csv(rows: (string | number | null)[][]): string {
  return rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
}

/** CSV con separador ";" (lo abre bien Excel en español), con BOM para los acentos. */
export function exportCsv(db: Db, kind: 'companies' | 'contacts' | 'opportunities'): string {
  let rows: (string | number | null)[][];
  if (kind === 'companies') {
    rows = [['Empresa', 'RUC', 'Rubro', 'Ciudad', 'Web', 'Fuente', 'Negocio']];
    for (const c of listCompanies(db, {}, -1)) rows.push([c.name, c.ruc, c.industry, c.city, c.website, c.source, c.businessName]);
  } else if (kind === 'contacts') {
    rows = [['Empresa', 'Nombre', 'Cargo', 'Correo', 'Teléfono', 'Consentimiento', 'Base del consentimiento', 'Fecha', 'Baja']];
    for (const c of listCompanies(db, {}, -1)) for (const p of c.contacts) rows.push([c.name, p.name, p.role, p.email, p.phone, p.consentStatus, p.consentBasis, p.consentAt, p.optOut ? 'sí' : 'no']);
  } else {
    rows = [['Oportunidad', 'Empresa', 'Negocio', 'Estado', 'Importe', 'Moneda', 'Próxima acción', 'Fecha', 'Motivo de rechazo']];
    for (const o of listOpportunities(db, {}, -1)) rows.push([o.title, o.companyName, o.businessName, STAGE_LABELS[o.stage], o.valueCents === null ? null : (o.valueCents / 100).toFixed(2), o.currency, o.nextAction, o.nextActionAt, o.lostReason]);
  }
  return `﻿${csv(rows)}`;
}
