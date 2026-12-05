import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  addActivity,
  deleteBusiness,
  completeActivity,
  deleteCompany,
  deleteContact,
  deleteOpportunity,
  exportCsv,
  getCompany,
  getOpportunity,
  listActivities,
  listBusinesses,
  listCompanies,
  listOpportunities,
  saveBusiness,
  saveCompany,
  saveContact,
  saveOpportunity,
  STAGES,
} from '../../business/crm.ts';
import { createDemoProject, proposalHtml, saveProposalToProject } from '../../business/flow.ts';
import { defaultQuoteInput, deleteQuote, getQuote, listQuotes, saveQuote, setQuoteStatus } from '../../business/quotes.ts';
import fs from 'node:fs';
import { buildPackage, deleteMeeting, getMeeting, listMeetings, prepareWithAi, rehearse, saveMeeting } from '../../business/meetings.ts';
import { openInExplorer } from '../../workspace/desktop.ts';
import { deleteEntry, deleteRecurring, exportEntriesCsv, financeSummary, listEntries, listRecurring, markPaid, receivableFromQuote, saveEntry, saveRecurring } from '../../business/finances.ts';
import { SOLUTION_TEMPLATES, type SolutionTemplate } from '../../business/templates.ts';
import { analyzeCompanyWebsite } from '../../business/prospect.ts';
import { RESEARCH_KINDS, startResearch, type ResearchKind } from '../../business/research.ts';
import { addWorkLog, deleteWorkLog, listWorkLogs, projectEstimates } from '../../business/estimates.ts';
import { CHANNELS, clearPolicy, inbox, canContact, discardMessage, draftWithAi, getPolicy, listMessages, markSent, purgeExpired, recordInbound, saveDraft, savePolicy } from '../../business/comms.ts';
import type { AgentRunner } from '../../core/ai/adapters.ts';
import { AGENT_IDS } from '../../core/ai/agents.ts';
import { ProjectError } from '../../workspace/projects.ts';
import type { Db } from '../../core/db/database.ts';

const id = z.object({ id: z.uuid() });
const isoDate = z.iso.datetime({ offset: true }).nullable();
const strip = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> };

const businessBody = z
  .object({
    name: z.string().min(2).max(120),
    description: z.string().max(2000),
    objectives: z.string().max(4000),
    strategy: z.string().max(8000),
    budgetCents: z.number().int().min(0).max(100_000_000_00),
    currency: z.string().length(3),
    status: z.enum(['active', 'paused', 'archived', 'closed']),
  })
  .partial()
  .strict();
const companyBody = z
  .object({
    businessId: z.uuid().nullable(),
    name: z.string().min(2).max(200),
    ruc: z.string().max(11).nullable(),
    industry: z.string().max(120),
    city: z.string().max(120),
    website: z.string().max(300),
    source: z.string().max(500),
    notes: z.string().max(4000),
  })
  .partial()
  .strict();
const contactBody = z
  .object({
    companyId: z.uuid(),
    name: z.string().min(2).max(160),
    role: z.string().max(120),
    email: z.string().max(200),
    phone: z.string().max(40),
    consentStatus: z.enum(['unknown', 'granted', 'denied', 'withdrawn']),
    consentBasis: z.string().max(500),
    optOut: z.boolean(),
    notes: z.string().max(2000),
  })
  .partial()
  .strict();
const oppBody = z
  .object({
    businessId: z.uuid().nullable(),
    companyId: z.uuid(),
    title: z.string().min(2).max(200),
    need: z.string().max(4000),
    stage: z.enum(STAGES),
    valueCents: z.number().int().min(0).max(100_000_000_00).nullable(),
    currency: z.string().length(3),
    nextAction: z.string().max(300),
    nextActionAt: isoDate,
    projectId: z.uuid().nullable(),
    lostReason: z.string().max(1000),
  })
  .partial()
  .strict();

const cents = z.number().int().min(0).max(100_000_000_00);
const quoteBody = z
  .object({
    items: z.array(z.object({ description: z.string().min(1).max(300), hours: z.number().min(0).max(5000) }).strict()).min(1).max(60),
    hourlyCostCents: cents,
    directCosts: z.array(z.object({ description: z.string().min(1).max(300), cents }).strict()).max(40),
    contingencyPct: z.number().min(0).max(100),
    marginPct: z.number().min(0).max(500),
    minimumCents: cents.nullable(),
    offeredCents: cents.nullable(),
    applyIgv: z.boolean(),
    maintenanceMonthlyCents: cents,
    paymentTerms: z.string().max(2000),
    scope: z.string().max(8000),
    exclusions: z.string().max(4000),
    validDays: z.number().int().min(1).max(180),
    currency: z.string().length(3),
  })
  .strict();

const policyBody = z
  .object({
    senderName: z.string().trim().min(2).max(120),
    senderBusiness: z.string().max(160),
    privacyNotice: z.string().trim().min(20).max(2000),
    maxPerWeek: z.number().int().min(1).max(14),
    quietFrom: z.number().int().min(0).max(23),
    quietTo: z.number().int().min(0).max(23),
    retentionMonths: z.number().int().min(1).max(120),
    aiDisclosure: z.boolean(),
  })
  .strict();

export function registerBusinessRoutes(app: FastifyInstance, db: Db, options: { runner: AgentRunner | null; workDir: string; attachmentsDir: string } = { runner: null, workDir: '', attachmentsDir: '' }): void {
  // ---------- Investigación de negocios (Fase 17, §39) ----------
  app.post('/api/research', async (req, reply) => {
    const b = z
      .object({
        topic: z.string().trim().min(3).max(300),
        kind: z.enum(Object.keys(RESEARCH_KINDS) as [ResearchKind, ...ResearchKind[]]),
        context: z.string().max(2000).optional(),
        businessId: z.uuid().nullable().optional(),
        agent: z.enum(['auto', 'claude', 'codex', 'gemini']).optional(),
      })
      .strict()
      .parse(req.body ?? {});
    const r = startResearch(db, { topic: b.topic, kind: b.kind, ...(b.context ? { context: b.context } : {}), ...(b.businessId ? { businessId: b.businessId } : {}), ...(b.agent ? { agent: b.agent } : {}) }, options.attachmentsDir);
    return reply.code(201).send({ projectId: r.project.id, conversationId: r.conversationId });
  });
  app.get('/api/businesses', async () => ({ businesses: listBusinesses(db) }));
  app.post('/api/businesses', async (req, reply) => reply.code(201).send(saveBusiness(db, strip(businessBody.extend({ name: z.string().min(2).max(120) }).parse(req.body ?? {})))));
  app.patch('/api/businesses/:id', async (req) => saveBusiness(db, { ...strip(businessBody.parse(req.body ?? {})), id: id.parse(req.params).id }));

  app.delete('/api/businesses/:id', async (req) => {
    deleteBusiness(db, id.parse(req.params).id);
    return { removed: true };
  });

  app.get('/api/companies', async (req) => {
    const q = z.object({ q: z.string().max(120).optional(), businessId: z.uuid().optional() }).parse(req.query ?? {});
    return { companies: listCompanies(db, strip(q)) };
  });
  app.get('/api/companies/:id', async (req) => {
    const c = getCompany(db, id.parse(req.params).id);
    return { company: c, opportunities: listOpportunities(db, { companyId: c.id }), activities: listActivities(db, { companyId: c.id }) };
  });
  /** Una visita a la web pública de la empresa; queda como nota con fuente y fecha (§42). */
  app.post('/api/companies/:id/analyze-web', async (req) => analyzeCompanyWebsite(db, id.parse(req.params).id));
  app.post('/api/companies', async (req, reply) => reply.code(201).send(saveCompany(db, strip(companyBody.extend({ name: z.string().min(2).max(200) }).parse(req.body ?? {})))));
  app.patch('/api/companies/:id', async (req) => saveCompany(db, { ...strip(companyBody.parse(req.body ?? {})), id: id.parse(req.params).id }));
  app.delete('/api/companies/:id', async (req) => {
    deleteCompany(db, id.parse(req.params).id);
    return { removed: true };
  });

  app.post('/api/contacts', async (req, reply) => reply.code(201).send(saveContact(db, strip(contactBody.extend({ companyId: z.uuid(), name: z.string().min(2).max(160) }).parse(req.body ?? {})))));
  app.patch('/api/contacts/:id', async (req) => saveContact(db, { ...strip(contactBody.parse(req.body ?? {})), id: id.parse(req.params).id }));
  app.delete('/api/contacts/:id', async (req) => {
    deleteContact(db, id.parse(req.params).id);
    return { removed: true };
  });

  app.get('/api/opportunities', async (req) => {
    const q = z.object({ q: z.string().max(120).optional(), stage: z.enum(STAGES).optional(), businessId: z.uuid().optional() }).parse(req.query ?? {});
    return { opportunities: listOpportunities(db, strip(q)) };
  });
  app.get('/api/opportunities/:id', async (req) => {
    const o = getOpportunity(db, id.parse(req.params).id);
    return { opportunity: o, activities: listActivities(db, { opportunityId: o.id }), company: getCompany(db, o.companyId) };
  });
  app.post('/api/opportunities', async (req, reply) =>
    reply.code(201).send(saveOpportunity(db, strip(oppBody.extend({ companyId: z.uuid(), title: z.string().min(2).max(200) }).parse(req.body ?? {})))),
  );
  app.patch('/api/opportunities/:id', async (req) => saveOpportunity(db, { ...strip(oppBody.parse(req.body ?? {})), id: id.parse(req.params).id }));
  app.delete('/api/opportunities/:id', async (req) => {
    deleteOpportunity(db, id.parse(req.params).id);
    return { removed: true };
  });

  app.post('/api/opportunities/:id/demo', async (req, reply) => {
    const { template } = z.object({ template: z.enum(Object.keys(SOLUTION_TEMPLATES) as [SolutionTemplate, ...SolutionTemplate[]]).optional() }).strict().parse(req.body ?? {});
    return reply.code(201).send(createDemoProject(db, id.parse(req.params).id, template ?? 'none'));
  });
  app.get('/api/solution-templates', async () => ({ templates: Object.entries(SOLUTION_TEMPLATES).map(([id, t]) => ({ id, ...t })) }));
  app.get('/api/opportunities/:id/quotes', async (req) => {
    const o = getOpportunity(db, id.parse(req.params).id);
    return { quotes: listQuotes(db, o.id), defaults: defaultQuoteInput() };
  });
  app.post('/api/opportunities/:id/quotes', async (req, reply) => reply.code(201).send(saveQuote(db, id.parse(req.params).id, quoteBody.parse(req.body ?? {}))));
  app.patch('/api/quotes/:id', async (req) => {
    const q = getQuote(db, id.parse(req.params).id);
    return saveQuote(db, q.opportunityId, quoteBody.parse(req.body ?? {}), q.id);
  });
  app.post('/api/quotes/:id/status', async (req) => {
    const { status } = z.object({ status: z.enum(['approved', 'sent', 'accepted', 'rejected']) }).strict().parse(req.body ?? {});
    return setQuoteStatus(db, id.parse(req.params).id, status);
  });
  app.delete('/api/quotes/:id', async (req) => {
    deleteQuote(db, id.parse(req.params).id);
    return { removed: true };
  });
  app.get('/api/quotes/:id/proposal', async (req, reply) => {
    const { html, fileName } = proposalHtml(db, id.parse(req.params).id);
    reply.header('content-disposition', `attachment; filename="${fileName}"`);
    return reply.type('text/html; charset=utf-8').send(html);
  });
  app.post('/api/quotes/:id/proposal', async (req) => ({ path: saveProposalToProject(db, id.parse(req.params).id) }));

  // ---------- Comunicación (Fase 11) ----------
  app.get('/api/commercial/policy', async () => ({ policy: getPolicy(db), expiredMessages: purgeExpired(db, true) }));
  app.put('/api/commercial/policy', async (req) => ({ policy: savePolicy(db, policyBody.parse(req.body ?? {})) }));
  app.delete('/api/commercial/policy', async () => {
    clearPolicy(db);
    return { cleared: true };
  });
  app.post('/api/commercial/purge', async () => ({ removed: purgeExpired(db, false) }));
  app.get('/api/opportunities/:id/messages', async (req) => {
    const o = getOpportunity(db, id.parse(req.params).id);
    return { messages: listMessages(db, o.id), policy: getPolicy(db), aiAvailable: options.runner !== null };
  });
  const msgBody = z.object({ contactId: z.uuid().nullable().optional(), channel: z.enum(CHANNELS), body: z.string().min(1).max(20_000) }).strict();
  app.post('/api/opportunities/:id/messages/inbound', async (req, reply) => reply.code(201).send(recordInbound(db, { opportunityId: id.parse(req.params).id, ...strip(msgBody.parse(req.body ?? {})) })));
  app.post('/api/opportunities/:id/messages/draft', async (req, reply) => reply.code(201).send(saveDraft(db, { opportunityId: id.parse(req.params).id, ...strip(msgBody.parse(req.body ?? {})) })));
  app.post('/api/opportunities/:id/messages/ai-draft', async (req, reply) => {
    if (!options.runner) throw new ProjectError(503, 'La ayuda de IA no está disponible en este entorno.');
    const body = z.object({ contactId: z.uuid().nullable(), channel: z.enum(CHANNELS), guidance: z.string().max(1000), agent: z.enum(AGENT_IDS).optional() }).strict().parse(req.body ?? {});
    fs.mkdirSync(options.workDir, { recursive: true });
    return reply.code(201).send(await draftWithAi(db, options.runner, { opportunityId: id.parse(req.params).id, ...strip(body), contactId: body.contactId, cwd: options.workDir }));
  });
  app.get('/api/opportunities/:id/can-contact', async (req) => {
    const q = z.object({ contactId: z.uuid().optional(), channel: z.enum(CHANNELS) }).parse(req.query ?? {});
    return canContact(db, { opportunityId: id.parse(req.params).id, contactId: q.contactId ?? null, channel: q.channel });
  });
  app.patch('/api/messages/:id', async (req) => {
    const body = z.object({ contactId: z.uuid().nullable().optional(), channel: z.enum(CHANNELS), body: z.string().min(1).max(20_000) }).strict().parse(req.body ?? {});
    return saveDraft(db, { opportunityId: '', id: id.parse(req.params).id, ...strip(body) });
  });
  app.post('/api/messages/:id/sent', async (req) => markSent(db, id.parse(req.params).id));
  app.delete('/api/messages/:id', async (req) => {
    discardMessage(db, id.parse(req.params).id);
    return { removed: true };
  });

  app.get('/api/inbox', async () => ({ items: inbox(db) }));

  // ---------- Reuniones (Fase 12) ----------
  const meetingBody = z
    .object({
      opportunityId: z.uuid(),
      scheduledAt: isoDate,
      objective: z.string().max(2000),
      demoUrl: z.string().max(300),
      status: z.enum(['planned', 'done', 'cancelled']),
      outcome: z.string().max(4000),
    })
    .partial()
    .strict();
  const needRunner = () => options.runner ?? (() => { throw new ProjectError(503, 'La ayuda de IA no está disponible en este entorno.'); })();
  const workDir = () => (fs.mkdirSync(options.workDir, { recursive: true }), options.workDir);
  app.get('/api/meetings', async (req) => {
    const q = z.object({ opportunityId: z.uuid().optional() }).parse(req.query ?? {});
    return { meetings: listMeetings(db, strip(q)) };
  });
  app.get('/api/meetings/:id', async (req) => getMeeting(db, id.parse(req.params).id));
  app.post('/api/meetings', async (req, reply) => reply.code(201).send(saveMeeting(db, strip(meetingBody.extend({ opportunityId: z.uuid() }).parse(req.body ?? {})))));
  app.patch('/api/meetings/:id', async (req) => saveMeeting(db, { ...strip(meetingBody.omit({ opportunityId: true }).parse(req.body ?? {})), id: id.parse(req.params).id }));
  app.delete('/api/meetings/:id', async (req) => {
    deleteMeeting(db, id.parse(req.params).id);
    return { removed: true };
  });
  app.post('/api/meetings/:id/prepare', async (req) => prepareWithAi(db, needRunner(), id.parse(req.params).id, workDir()));
  app.post('/api/meetings/:id/package', async (req) => {
    const body = z.object({ capture: z.boolean().optional() }).strict().parse(req.body ?? {});
    return buildPackage(db, id.parse(req.params).id, strip(body));
  });
  app.post('/api/meetings/:id/open', async (req) => {
    const m = getMeeting(db, id.parse(req.params).id);
    if (!m.packageDir || !fs.existsSync(m.packageDir)) throw new ProjectError(404, 'Aún no se generó el paquete de esta reunión.');
    openInExplorer(m.packageDir);
    return { opened: true };
  });
  app.post('/api/meetings/:id/rehearse', async (req) => {
    const body = z.object({ history: z.array(z.object({ role: z.enum(['client', 'me']), text: z.string().min(1).max(4000) }).strict()).max(40) }).strict().parse(req.body ?? {});
    return rehearse(db, needRunner(), id.parse(req.params).id, body.history, workDir());
  });

  // ---------- Finanzas (Fase 13) ----------
  const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const entryBody = z
    .object({
      kind: z.enum(['income', 'expense']),
      status: z.enum(['pending', 'paid']),
      amountCents: z.number().int().min(1).max(100_000_000_00),
      currency: z.string().regex(/^[A-Za-z]{3}$/),
      description: z.string().min(1).max(300),
      category: z.string().max(80),
      businessId: z.uuid().nullable(),
      projectId: z.uuid().nullable(),
      opportunityId: z.uuid().nullable(),
      dueDate: ymd.nullable(),
      paidAt: ymd.nullable(),
    })
    .partial()
    .strict();
  // ---------- Estimado frente a real y horas trabajadas (Fase 17, §47) ----------
  app.get('/api/finances/estimates', async () => ({ estimates: projectEstimates(db) }));
  app.get('/api/projects/:id/worklogs', async (req) => ({ logs: listWorkLogs(db, id.parse(req.params).id) }));
  app.post('/api/projects/:id/worklogs', async (req, reply) => {
    const b = z.object({ date: ymd.optional(), minutes: z.number().int().min(1).max(1440), note: z.string().max(300).optional() }).strict().parse(req.body ?? {});
    return reply.code(201).send(addWorkLog(db, { projectId: id.parse(req.params).id, minutes: b.minutes, ...(b.date ? { date: b.date } : {}), ...(b.note ? { note: b.note } : {}) }));
  });
  app.delete('/api/worklogs/:id', async (req) => {
    deleteWorkLog(db, id.parse(req.params).id);
    return { removed: true };
  });
  app.get('/api/finances/summary', async (req) => {
    const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(req.query ?? {});
    return financeSummary(db, q.month);
  });
  app.get('/api/finances/entries', async (req) => {
    const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), businessId: z.uuid().optional(), status: z.enum(['pending', 'paid']).optional(), kind: z.enum(['income', 'expense']).optional() }).parse(req.query ?? {});
    return { entries: listEntries(db, strip(q)) };
  });
  app.post('/api/finances/entries', async (req, reply) => reply.code(201).send(saveEntry(db, strip(entryBody.parse(req.body ?? {})))));
  app.patch('/api/finances/entries/:id', async (req) => saveEntry(db, { ...strip(entryBody.parse(req.body ?? {})), id: id.parse(req.params).id }));
  app.post('/api/finances/entries/:id/paid', async (req) => {
    const b = z.object({ paidAt: ymd.optional() }).strict().parse(req.body ?? {});
    return markPaid(db, id.parse(req.params).id, b.paidAt);
  });
  app.delete('/api/finances/entries/:id', async (req) => {
    deleteEntry(db, id.parse(req.params).id);
    return { removed: true };
  });
  app.get('/api/finances/recurring', async () => ({ recurring: listRecurring(db) }));
  const recurringBody = z
    .object({
      kind: z.enum(['income', 'expense']),
      amountCents: z.number().int().min(1).max(100_000_000_00),
      currency: z.string().regex(/^[A-Za-z]{3}$/),
      description: z.string().min(1).max(300),
      category: z.string().max(80),
      businessId: z.uuid().nullable(),
      every: z.enum(['monthly', 'yearly']),
      nextDate: ymd,
      active: z.boolean().optional(),
    })
    .strict();
  app.post('/api/finances/recurring', async (req, reply) => reply.code(201).send(saveRecurring(db, strip(recurringBody.parse(req.body ?? {})))));
  app.delete('/api/finances/recurring/:id', async (req) => {
    deleteRecurring(db, id.parse(req.params).id);
    return { removed: true };
  });
  app.post('/api/quotes/:id/receivable', async (req, reply) => {
    const b = z.object({ dueDate: ymd.nullable().optional() }).strict().parse(req.body ?? {});
    return reply.code(201).send(receivableFromQuote(db, id.parse(req.params).id, b.dueDate ?? null));
  });
  app.get('/api/finances/export', async (_req, reply) => {
    reply.header('content-disposition', 'attachment; filename="finanzas-spookyworkspace.csv"');
    return reply.type('text/csv; charset=utf-8').send(exportEntriesCsv(db));
  });

  app.post('/api/activities', async (req, reply) => {
    const body = z
      .object({
        companyId: z.uuid().optional(),
        opportunityId: z.uuid().optional(),
        contactId: z.uuid().nullable().optional(),
        type: z.enum(['note', 'call', 'meeting', 'email', 'proposal', 'quote', 'follow_up']),
        summary: z.string().min(1).max(2000),
        dueAt: isoDate.optional(),
      })
      .strict()
      .parse(req.body ?? {});
    return reply.code(201).send(addActivity(db, strip(body)));
  });
  app.post('/api/activities/:id/done', async (req) => {
    completeActivity(db, z.object({ id: z.coerce.number().int().positive() }).parse(req.params).id);
    return { done: true };
  });

  app.get('/api/crm-export/:kind', async (req, reply) => {
    const { kind } = z.object({ kind: z.enum(['companies', 'contacts', 'opportunities']) }).parse(req.params);
    const names = { companies: 'empresas', contacts: 'contactos', opportunities: 'oportunidades' };
    reply.header('content-disposition', `attachment; filename="${names[kind]}-spookyworkspace.csv"`);
    return reply.type('text/csv; charset=utf-8').send(exportCsv(db, kind));
  });
}
