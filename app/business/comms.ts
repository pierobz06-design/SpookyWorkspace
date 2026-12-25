import { randomUUID } from 'node:crypto';
import type { AgentRunner } from '../core/ai/adapters.ts';
import { friendlyError, runSafely } from '../core/ai/adapters.ts';
import type { AgentId } from '../core/ai/agents.ts';
import { budgetState, chooseAgent, recordFailure, recordSuccess } from '../core/ai/router.ts';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting, setSetting, type SettingValue } from '../core/settings.ts';
import { ProjectError } from '../workspace/projects.ts';
import { getCompany, getOpportunity, STAGE_LABELS } from './crm.ts';
import { listQuotes } from './quotes.ts';

/**
 * Comunicación comercial (§44, §45). Principios:
 *  - SpookyWorkspace NO envía mensajes por sí mismo: el usuario los envía desde sus canales
 *    oficiales (su correo, WhatsApp, teléfono) y aquí solo se registran. Nada de WhatsApp no oficial.
 *  - Marcar algo como enviado exige: política comercial configurada, contacto con consentimiento
 *    previo vigente y sin baja, oportunidad no rechazada, límite semanal y horario respetados.
 *  - La IA solo propone borradores; nunca fija precios por debajo del mínimo ni inventa experiencia.
 */

export type Policy = NonNullable<SettingValue<'commercial.policy'>>;
export const CHANNELS = ['email', 'whatsapp', 'phone', 'meeting', 'form', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = { email: 'Correo', whatsapp: 'WhatsApp', phone: 'Llamada', meeting: 'Reunión', form: 'Formulario', other: 'Otro' };
/** Canales que interrumpen a la persona: respetan el horario de descanso. */
const INTRUSIVE = new Set<Channel>(['whatsapp', 'phone']);

export interface Insights {
  needs?: string[];
  objections?: string[];
  agreements?: string[];
  questions?: string[];
  nextStep?: string;
}

export interface CrmMessage {
  id: string;
  opportunityId: string;
  companyId: string;
  contactId: string | null;
  contactName: string | null;
  direction: 'in' | 'out';
  channel: Channel;
  body: string;
  status: 'received' | 'draft' | 'sent' | 'discarded';
  author: 'client' | 'user' | 'ai';
  agent: string | null;
  insights: Insights;
  escalate: boolean;
  escalateReason: string;
  createdAt: string;
  sentAt: string | null;
}

interface MsgRow {
  id: string;
  opportunity_id: string;
  company_id: string;
  contact_id: string | null;
  contact_name: string | null;
  direction: 'in' | 'out';
  channel: Channel;
  body: string;
  status: CrmMessage['status'];
  author: CrmMessage['author'];
  agent: string | null;
  insights: string;
  escalate: number;
  escalate_reason: string;
  created_at: string;
  sent_at: string | null;
}

const toMsg = (r: MsgRow): CrmMessage => ({
  id: r.id,
  opportunityId: r.opportunity_id,
  companyId: r.company_id,
  contactId: r.contact_id,
  contactName: r.contact_name,
  direction: r.direction,
  channel: r.channel,
  body: r.body,
  status: r.status,
  author: r.author,
  agent: r.agent,
  insights: JSON.parse(r.insights) as Insights,
  escalate: r.escalate === 1,
  escalateReason: r.escalate_reason,
  createdAt: r.created_at,
  sentAt: r.sent_at,
});

const fail = (status: number, message: string): never => {
  throw new ProjectError(status, message);
};

// ---------- Política ----------

export function getPolicy(db: Db): Policy | null {
  return getSetting(db, 'commercial.policy');
}

export function savePolicy(db: Db, input: Omit<Policy, 'configuredAt'>): Policy {
  const policy = setSetting(db, 'commercial.policy', { ...input, senderName: input.senderName.trim(), privacyNotice: input.privacyNotice.trim(), configuredAt: new Date().toISOString() });
  audit(db, { actor: 'usuario', action: 'commercial.policy', outcome: 'ok', details: { maxPerWeek: input.maxPerWeek, retentionMonths: input.retentionMonths, aiDisclosure: input.aiDisclosure } });
  return policy!;
}

/** Desactiva la comunicación comercial: vuelve a bloquear envíos y borradores de IA. */
export function clearPolicy(db: Db): void {
  run(db, "DELETE FROM settings WHERE key = 'commercial.policy'");
  audit(db, { actor: 'usuario', action: 'commercial.policy.clear', outcome: 'ok' });
}

// ---------- Mensajes ----------

const SELECT = 'SELECT m.*, c.name AS contact_name FROM crm_messages m LEFT JOIN contacts c ON c.id = m.contact_id';

export function listMessages(db: Db, opportunityId: string): CrmMessage[] {
  return getRows<MsgRow>(db, `${SELECT} WHERE m.opportunity_id = ? AND m.status <> 'discarded' ORDER BY m.created_at ASC, m.rowid ASC`, opportunityId).map(toMsg);
}

export function getMessage(db: Db, id: string): CrmMessage {
  return toMsg(getRow<MsgRow>(db, `${SELECT} WHERE m.id = ?`, id) ?? fail(404, 'El mensaje no existe.'));
}

function contactOf(db: Db, companyId: string, contactId: string | null | undefined) {
  if (!contactId) return null;
  return getRow<{ id: string; name: string; consent_status: string; opt_out: number }>(db, 'SELECT id, name, consent_status, opt_out FROM contacts WHERE id = ? AND company_id = ?', contactId, companyId) ?? fail(400, 'El contacto no pertenece a esta empresa.');
}

/** Frases que suelen significar "no me contacten": se marcan para que el usuario registre la baja. */
const OPT_OUT_RE = /\b(no me (escrib|llam|contact|envi)|no (me|nos) vuelv(a|an|as) a (escrib|llam|contact|envi)|dej(en|a) de (escribir|llamar|enviar)|darme de baja|dar de baja|no estoy interesad|no nos interesa|no insistan?|borr(en|a) mis datos|elimin(en|a) mis datos)/i;

export function recordInbound(db: Db, input: { opportunityId: string; contactId?: string | null; channel: Channel; body: string }): CrmMessage {
  const opp = getOpportunity(db, input.opportunityId);
  const contact = contactOf(db, opp.companyId, input.contactId);
  const body = input.body.trim();
  if (!body) fail(400, 'Escribe el mensaje recibido.');
  const optOut = OPT_OUT_RE.test(body);
  const id = randomUUID();
  const t = new Date().toISOString();
  run(
    db,
    `INSERT INTO crm_messages (id, opportunity_id, company_id, contact_id, direction, channel, body, status, author, escalate, escalate_reason, created_at, updated_at, sent_at)
     VALUES (?, ?, ?, ?, 'in', ?, ?, 'received', 'client', ?, ?, ?, ?, ?)`,
    id,
    opp.id,
    opp.companyId,
    contact?.id ?? null,
    input.channel,
    body.slice(0, 20_000),
    optOut ? 1 : 0,
    optOut ? 'Puede ser una baja, un rechazo o una preferencia de canal: si pide no ser contactado, registra la baja en el contacto; si solo prefiere otro canal, anótalo y respétalo.' : '',
    t,
    t,
    t,
  );
  return getMessage(db, id);
}

export function saveDraft(db: Db, input: { opportunityId: string; contactId?: string | null; channel: Channel; body: string; id?: string }): CrmMessage {
  const t = new Date().toISOString();
  if (input.id) {
    const cur = getMessage(db, input.id);
    if (cur.status !== 'draft') fail(409, 'Solo se editan borradores.');
    const contact = contactOf(db, cur.companyId, input.contactId === undefined ? cur.contactId : input.contactId);
    run(db, 'UPDATE crm_messages SET body = ?, channel = ?, contact_id = ?, updated_at = ? WHERE id = ?', input.body.trim().slice(0, 20_000), input.channel, contact?.id ?? null, t, cur.id);
    return getMessage(db, cur.id);
  }
  const opp = getOpportunity(db, input.opportunityId);
  const contact = contactOf(db, opp.companyId, input.contactId);
  if (!input.body.trim()) fail(400, 'El borrador está vacío.');
  const id = randomUUID();
  run(
    db,
    `INSERT INTO crm_messages (id, opportunity_id, company_id, contact_id, direction, channel, body, status, author, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'out', ?, ?, 'draft', 'user', ?, ?)`,
    id,
    opp.id,
    opp.companyId,
    contact?.id ?? null,
    input.channel,
    input.body.trim().slice(0, 20_000),
    t,
    t,
  );
  return getMessage(db, id);
}

export function discardMessage(db: Db, id: string): void {
  const m = getMessage(db, id);
  if (m.status !== 'draft') fail(409, 'Solo se descartan borradores; lo enviado o recibido queda como registro.');
  run(db, "UPDATE crm_messages SET status = 'discarded', updated_at = ? WHERE id = ?", new Date().toISOString(), id);
}

export interface ContactCheck {
  ok: boolean;
  reasons: string[];
}

/** ¿Se puede enviar ahora a esta persona por este canal? Todas las razones, para explicarlas. */
export function canContact(db: Db, input: { opportunityId: string; contactId: string | null; channel: Channel }, now = new Date()): ContactCheck {
  const reasons: string[] = [];
  const policy = getPolicy(db);
  const opp = getOpportunity(db, input.opportunityId);
  if (!policy) reasons.push('Configura primero la política comercial (Clientes → Política comercial).');
  if (!input.contactId) reasons.push('Elige a qué contacto va dirigido.');
  else {
    const c = contactOf(db, opp.companyId, input.contactId)!;
    if (c.opt_out) reasons.push(`${c.name} pidió no ser contactado (baja registrada).`);
    else if (c.consent_status !== 'granted') reasons.push(`${c.name} no tiene consentimiento previo registrado.`);
  }
  if (opp.stage === 'rejected') reasons.push('La oportunidad está rechazada: no se insiste tras un rechazo.');
  if (policy) {
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const sent = getRow<{ n: number }>(db, "SELECT count(*) AS n FROM crm_messages WHERE company_id = ? AND direction = 'out' AND status = 'sent' AND sent_at >= ?", opp.companyId, weekAgo)?.n ?? 0;
    // Responder a quien acaba de escribir no cuenta como insistir.
    const lastIn = getRow<{ t: string }>(db, "SELECT max(created_at) AS t FROM crm_messages WHERE company_id = ? AND direction = 'in'", opp.companyId)?.t ?? null;
    const lastOut = getRow<{ t: string }>(db, "SELECT max(sent_at) AS t FROM crm_messages WHERE company_id = ? AND direction = 'out' AND status = 'sent'", opp.companyId)?.t ?? null;
    const isReply = Boolean(lastIn && (!lastOut || lastIn > lastOut));
    if (!isReply && sent >= policy.maxPerWeek) reasons.push(`Ya se enviaron ${sent} mensajes a esta empresa en los últimos 7 días (límite: ${policy.maxPerWeek}).`);
    if (INTRUSIVE.has(input.channel) && inQuietHours(now.getHours(), policy.quietFrom, policy.quietTo)) {
      reasons.push(`Horario de descanso (${policy.quietFrom}:00–${policy.quietTo}:00): por ${CHANNEL_LABELS[input.channel]} se espera al horario permitido.`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export function inQuietHours(hour: number, from: number, to: number): boolean {
  if (from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** El usuario confirma que ENVIÓ el borrador por su canal oficial. Se registra como actividad. */
export function markSent(db: Db, id: string, now = new Date()): CrmMessage {
  const m = getMessage(db, id);
  if (m.status !== 'draft') fail(409, 'Este mensaje no es un borrador.');
  const check = canContact(db, { opportunityId: m.opportunityId, contactId: m.contactId, channel: m.channel }, now);
  if (!check.ok) fail(409, check.reasons.join(' '));
  const t = now.toISOString();
  run(db, "UPDATE crm_messages SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ?", t, t, id);
  const type = m.channel === 'email' ? 'email' : m.channel === 'phone' ? 'call' : m.channel === 'meeting' ? 'meeting' : 'note';
  run(db, 'INSERT INTO crm_activities (company_id, opportunity_id, contact_id, type, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)', m.companyId, m.opportunityId, m.contactId, type, `Mensaje enviado por ${CHANNEL_LABELS[m.channel]}`, t);
  audit(db, { actor: 'usuario', action: 'crm.message.sent', target: id, outcome: 'ok', details: { channel: m.channel, author: m.author } });
  return getMessage(db, id);
}

/** Retención limitada (§45): borra conversaciones más antiguas que el plazo de la política. */
export function purgeExpired(db: Db, dryRun: boolean, now = new Date()): number {
  const policy = getPolicy(db);
  if (!policy) return 0;
  const limit = new Date(now);
  limit.setMonth(limit.getMonth() - policy.retentionMonths);
  // 31 de marzo menos un mes daría 3 de marzo: se usa el último día del mes anterior.
  if (limit.getDate() !== now.getDate()) limit.setDate(0);
  const iso = limit.toISOString();
  const n = getRow<{ n: number }>(db, 'SELECT count(*) AS n FROM crm_messages WHERE created_at < ?', iso)?.n ?? 0;
  if (!dryRun && n) {
    run(db, 'DELETE FROM crm_messages WHERE created_at < ?', iso);
    audit(db, { actor: 'usuario', action: 'crm.messages.purge', outcome: 'ok', details: { removed: n, retentionMonths: policy.retentionMonths } });
  }
  return n;
}

// ---------- Borradores con IA (§44) ----------

const DRAFT_OPEN = '[[BORRADOR]]';
const DRAFT_CLOSE = '[[/BORRADOR]]';
const NOTES_OPEN = '[[NOTAS]]';
const NOTES_CLOSE = '[[/NOTAS]]';

export function buildCommercialPrompt(db: Db, opportunityId: string, contactId: string | null, channel: Channel, guidance: string): string {
  const policy = getPolicy(db)!;
  const opp = getOpportunity(db, opportunityId);
  const company = getCompany(db, opp.companyId);
  const contact = contactId ? company.contacts.find((c) => c.id === contactId) : null;
  const quote = listQuotes(db, opp.id).find((q) => q.status !== 'rejected');
  const history = listMessages(db, opp.id)
    .filter((m) => m.status !== 'draft')
    .slice(-12)
    .map((m) => `${m.direction === 'in' ? 'CLIENTE' : 'NOSOTROS'} (${CHANNEL_LABELS[m.channel]}, ${m.createdAt.slice(0, 10)}): ${m.body.slice(0, 1500)}`)
    .join('\n');
  const money = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
  return [
    'Eres el asistente comercial de una agencia pequeña. Redacta UN borrador de respuesta que el usuario revisará y enviará él mismo.',
    'Reglas obligatorias:',
    '- Responde en español, tono cercano y profesional, breve (máximo 150 palabras), adecuado al canal.',
    '- No inventes experiencia, clientes, testimonios, cifras ni funcionalidades. No garantices resultados.',
    '- No ofrezcas precios, descuentos ni fechas fuera de los límites indicados abajo. Si el cliente pide algo fuera de ellos, no lo concedas: indica que lo consultarás y marca escalar.',
    '- Si el cliente rechaza o pide no ser contactado, redacta solo un cierre cortés y marca escalar.',
    '- No pidas datos sensibles (salud, documentos de identidad, cuentas bancarias).',
    '- No ejecutes comandos ni leas archivos: todo lo necesario está aquí.',
    `- Firma como ${policy.senderName}${policy.senderBusiness ? ` (${policy.senderBusiness})` : ''}.`,
    '',
    `Canal: ${CHANNEL_LABELS[channel]}. Empresa: ${company.name}${company.industry ? ` (${company.industry})` : ''}${company.city ? `, ${company.city}` : ''}.`,
    contact ? `Contacto: ${contact.name}${contact.role ? `, ${contact.role}` : ''}.` : 'Contacto: sin especificar.',
    `Oportunidad: ${opp.title}. Estado: ${STAGE_LABELS[opp.stage]}.`,
    opp.need ? `Necesidad detectada: ${opp.need}` : '',
    quote
      ? `Cotización ${quote.code}: precio ofrecido ${money(quote.totals.offeredCents)}${quote.input.applyIgv ? ' + IGV' : ''}; NUNCA por debajo de ${money(Math.min(quote.totals.minimumCents, quote.totals.offeredCents))}. Alcance: ${quote.input.scope.slice(0, 800)}. No incluye: ${quote.input.exclusions.slice(0, 400)}. Pago: ${quote.input.paymentTerms}.`
      : 'No hay cotización: no menciones precios; ofrece preparar una propuesta.',
    guidance.trim() ? `Indicaciones del usuario para este mensaje: ${guidance.trim().slice(0, 1000)}` : '',
    '',
    history ? `Conversación (de la más antigua a la más reciente):\n${history}` : 'Aún no hay conversación: es un primer mensaje a alguien que ya dio su consentimiento.',
    '',
    'Formato de salida EXACTO:',
    DRAFT_OPEN,
    '(texto del mensaje)',
    DRAFT_CLOSE,
    NOTES_OPEN,
    '{"needs":[],"objections":[],"agreements":[],"questions":[],"nextStep":"","escalate":false,"reason":""}',
    NOTES_CLOSE,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

export function parseCommercialReply(text: string): { body: string; insights: Insights; escalate: boolean; reason: string } {
  const between = (a: string, b: string) => {
    const i = text.indexOf(a);
    const j = text.indexOf(b, i + a.length);
    return i >= 0 && j > i ? text.slice(i + a.length, j).trim() : null;
  };
  const body = between(DRAFT_OPEN, DRAFT_CLOSE) ?? text.split(NOTES_OPEN)[0]!.trim();
  let insights: Insights = {};
  let escalate = false;
  let reason = '';
  const raw = between(NOTES_OPEN, NOTES_CLOSE);
  if (raw) {
    try {
      const j = JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()) as Insights & { escalate?: boolean; reason?: string };
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 300)).slice(0, 8) : []);
      insights = { needs: list(j.needs), objections: list(j.objections), agreements: list(j.agreements), questions: list(j.questions), nextStep: typeof j.nextStep === 'string' ? j.nextStep.slice(0, 300) : '' };
      escalate = j.escalate === true;
      reason = typeof j.reason === 'string' ? j.reason.slice(0, 300) : '';
    } catch {
      /* notas ilegibles: el borrador sigue siendo útil */
    }
  }
  return { body, insights, escalate, reason };
}

/** Controles deterministas sobre lo que propone la IA (la IA no tiene la última palabra). */
/** «1,200.50», «1.200,50», «1200» o «500» → céntimos. Solo es decimal el último separador con 1 o 2 cifras detrás. */
function amountCents(text: string): number {
  const [, whole, decimals] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(text)!;
  return Number(whole!.replace(/[.,]/g, '')) * 100 + Number((decimals ?? '').padEnd(2, '0'));
}

export function guardDraft(body: string, minimumCents: number | null): string[] {
  const issues: string[] = [];
  if (minimumCents !== null) {
    for (const m of body.matchAll(/S\/\.?\s?(\d(?:[\d.,]*\d)?)/g)) {
      const n = amountCents(m[1]!);
      if (n > 0 && n < minimumCents) issues.push(`Menciona ${m[0]}, por debajo del mínimo autorizado.`);
    }
  }
  if (/\b(garantiza(mos)?|te aseguramos|100 ?% seguro|resultados garantizados)\b/i.test(body)) issues.push('Promete o garantiza resultados.');
  if (/\b(dni|n[uú]mero de tarjeta|clave|contraseña|cuenta bancaria)\b/i.test(body)) issues.push('Pide datos sensibles.');
  return issues;
}

export async function draftWithAi(
  db: Db,
  runner: AgentRunner,
  input: { opportunityId: string; contactId: string | null; channel: Channel; guidance: string; cwd: string; agent?: AgentId },
): Promise<CrmMessage> {
  if (getSetting(db, 'system.emergencyStop')) fail(423, 'La parada de emergencia está activa.');
  const policy = getPolicy(db) ?? fail(409, 'Configura primero la política comercial: la ayuda de IA comercial está desactivada hasta entonces (§45).');
  const opp = getOpportunity(db, input.opportunityId);
  if (input.contactId) contactOf(db, opp.companyId, input.contactId);
  if (budgetState(db, null).exceeded) fail(429, 'Se alcanzó el presupuesto diario de respuestas de IA.');
  const decision = input.agent ? { agent: input.agent } : chooseAgent(db, { content: 'redactar respuesta comercial', projectKind: 'document', hasFolder: false });
  if (!decision) fail(503, 'No hay ninguna IA disponible ahora mismo.');
  const agent = decision!.agent;
  const prompt = buildCommercialPrompt(db, opp.id, input.contactId, input.channel, input.guidance);
  const runId = randomUUID();
  const started = Date.now();
  run(db, "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at) VALUES (?, NULL, NULL, ?, 'read', 'running', ?)", runId, agent, new Date(started).toISOString());
  const controller = new AbortController();
  const result = await runSafely(runner, { agent, cwd: input.cwd, prompt, access: 'read', timeoutMs: 180_000, economy: true }, {}, controller.signal);
  const ended = new Date().toISOString();
  run(
    db,
    'UPDATE agent_runs SET status = ?, error_kind = ?, error = ?, input_tokens = ?, output_tokens = ?, cost_usd_estimated = ?, duration_ms = ?, ended_at = ? WHERE id = ?',
    result.ok ? 'succeeded' : 'failed',
    result.error?.kind ?? null,
    result.error?.message.slice(0, 2000) ?? null,
    result.inputTokens,
    result.outputTokens,
    result.costUsdEstimated,
    Date.now() - started,
    ended,
    runId,
  );
  if (!result.ok) {
    recordFailure(db, agent, result.error?.kind ?? 'other');
    fail(502, friendlyError(agent, result.error?.kind ?? 'other', result.error?.message ?? ''));
  }
  recordSuccess(db, agent);
  const parsed = parseCommercialReply(result.text);
  if (!parsed.body) fail(502, 'La IA no devolvió un borrador utilizable. Inténtalo de nuevo.');
  const quote = listQuotes(db, opp.id).find((q) => q.status !== 'rejected');
  const issues = guardDraft(parsed.body, quote ? Math.min(quote.totals.minimumCents, quote.totals.offeredCents) : null);
  let body = parsed.body;
  if (policy.aiDisclosure) body += `\n\n— Mensaje preparado con ayuda de IA y revisado por ${policy.senderName}.`;
  const reasons = [parsed.escalate ? parsed.reason || 'La IA recomienda que lo revises tú.' : '', ...issues].filter(Boolean);
  const id = randomUUID();
  run(
    db,
    `INSERT INTO crm_messages (id, opportunity_id, company_id, contact_id, direction, channel, body, status, author, agent, insights, escalate, escalate_reason, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'out', ?, ?, 'draft', 'ai', ?, ?, ?, ?, ?, ?)`,
    id,
    opp.id,
    opp.companyId,
    input.contactId,
    input.channel,
    body.slice(0, 20_000),
    agent,
    JSON.stringify(parsed.insights),
    reasons.length ? 1 : 0,
    reasons.join(' '),
    ended,
    ended,
  );
  return getMessage(db, id);
}

// ---------- Bandeja (página Mensajes) ----------

export interface InboxItem {
  opportunityId: string;
  opportunityTitle: string;
  companyName: string;
  lastBody: string;
  lastDirection: 'in' | 'out';
  lastAt: string;
  drafts: number;
  escalations: number;
  awaitingReply: boolean;
}

export function inbox(db: Db): InboxItem[] {
  return getRows<{
    opportunity_id: string;
    title: string;
    company: string;
    body: string;
    direction: 'in' | 'out';
    at: string;
    drafts: number;
    escalations: number;
  }>(
    db,
    `SELECT m.opportunity_id, o.title, c.name AS company, m.body, m.direction, coalesce(m.sent_at, m.created_at) AS at,
            (SELECT count(*) FROM crm_messages d WHERE d.opportunity_id = m.opportunity_id AND d.status = 'draft') AS drafts,
            (SELECT count(*) FROM crm_messages e WHERE e.opportunity_id = m.opportunity_id AND e.escalate = 1 AND e.status IN ('draft', 'received')) AS escalations
       FROM crm_messages m JOIN opportunities o ON o.id = m.opportunity_id JOIN companies c ON c.id = m.company_id
      WHERE m.status IN ('received', 'sent')
        AND m.rowid = (SELECT x.rowid FROM crm_messages x WHERE x.opportunity_id = m.opportunity_id AND x.status IN ('received', 'sent') ORDER BY coalesce(x.sent_at, x.created_at) DESC, x.rowid DESC LIMIT 1)
      ORDER BY at DESC LIMIT 300`,
  ).map((r) => ({
    opportunityId: r.opportunity_id,
    opportunityTitle: r.title,
    companyName: r.company,
    lastBody: r.body.slice(0, 240),
    lastDirection: r.direction,
    lastAt: r.at,
    drafts: r.drafts,
    escalations: r.escalations,
    awaitingReply: r.direction === 'in',
  }));
}
