import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunner } from '../core/ai/adapters.ts';
import { friendlyError, runSafely } from '../core/ai/adapters.ts';
import { budgetState, chooseAgent, recordFailure, recordSuccess } from '../core/ai/router.ts';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { buildDocx, type DocBlock } from '../core/docs/docx.ts';
import { htmlToPdf, isLocalUrl, screenshot } from '../core/docs/edge.ts';
import { buildPptx, type Slide } from '../core/docs/pptx.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { getProject, projectGuard, ProjectError } from '../workspace/projects.ts';
import { listMessages, getPolicy } from './comms.ts';
import { getCompany, getOpportunity, STAGE_LABELS } from './crm.ts';
import { localDate } from './finances.ts';
import { proposalHtml } from './flow.ts';
import { listQuotes, type Quote } from './quotes.ts';

/**
 * Reuniones (§48): paquete real en la carpeta de la demo:
 *  presentacion.pptx (editable) · guion.docx (por diapositiva) · cotizacion.pdf ·
 *  preparacion-PRIVADA.docx (resumen del cliente, explicación técnica, preguntas difíciles,
 *  estrategia de negociación con el precio mínimo: nunca se comparte con el cliente).
 * Sin IA se genera un paquete honesto con los datos registrados; con IA se enriquece.
 * Nada inventa ventajas: lo no construido se marca como «propuesta futura».
 */

export interface MeetingPrep {
  slides: { title: string; bullets: string[]; future?: boolean; speech?: string }[];
  qa: { question: string; answer: string; difficult?: boolean }[];
  technical: string;
  clientSummary: string;
  negotiation: { concessions: string[]; redLines: string[]; tactics: string[] };
  risks: string[];
}

export interface Meeting {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  companyName: string;
  scheduledAt: string | null;
  objective: string;
  demoUrl: string;
  status: 'planned' | 'done' | 'cancelled';
  prep: MeetingPrep | null;
  prepAgent: string | null;
  packageDir: string | null;
  files: string[];
  outcome: string;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  opportunity_id: string;
  opportunity_title: string;
  company_name: string;
  scheduled_at: string | null;
  objective: string;
  demo_url: string;
  status: Meeting['status'];
  prep: string | null;
  prep_agent: string | null;
  package_dir: string | null;
  files: string;
  outcome: string;
  created_at: string;
  updated_at: string;
}

const SELECT = `SELECT m.*, o.title AS opportunity_title, c.name AS company_name FROM meetings m
  JOIN opportunities o ON o.id = m.opportunity_id JOIN companies c ON c.id = o.company_id`;

const toMeeting = (r: Row): Meeting => ({
  id: r.id,
  opportunityId: r.opportunity_id,
  opportunityTitle: r.opportunity_title,
  companyName: r.company_name,
  scheduledAt: r.scheduled_at,
  objective: r.objective,
  demoUrl: r.demo_url,
  status: r.status,
  prep: r.prep ? (JSON.parse(r.prep) as MeetingPrep) : null,
  prepAgent: r.prep_agent,
  packageDir: r.package_dir,
  files: JSON.parse(r.files) as string[],
  outcome: r.outcome,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const fail = (status: number, message: string): never => {
  throw new ProjectError(status, message);
};

export function getMeeting(db: Db, id: string): Meeting {
  return toMeeting(getRow<Row>(db, `${SELECT} WHERE m.id = ?`, id) ?? fail(404, 'La reunión no existe.'));
}

export function listMeetings(db: Db, filter: { opportunityId?: string } = {}): Meeting[] {
  const rows = filter.opportunityId
    ? getRows<Row>(db, `${SELECT} WHERE m.opportunity_id = ? ORDER BY coalesce(m.scheduled_at, m.created_at) DESC`, filter.opportunityId)
    : getRows<Row>(db, `${SELECT} ORDER BY (m.status = 'planned') DESC, coalesce(m.scheduled_at, '9999') ASC, m.created_at DESC LIMIT 300`);
  return rows.map(toMeeting);
}

export interface MeetingInput {
  opportunityId?: string;
  scheduledAt?: string | null;
  objective?: string;
  demoUrl?: string;
  status?: Meeting['status'];
  outcome?: string;
}

export function saveMeeting(db: Db, input: MeetingInput & { id?: string }): Meeting {
  const t = new Date().toISOString();
  if (input.demoUrl && !isLocalUrl(input.demoUrl)) fail(400, 'La dirección de la demo debe ser local (http://localhost:…), para capturarla de verdad.');
  if (input.id) {
    const cur = getMeeting(db, input.id);
    run(
      db,
      'UPDATE meetings SET scheduled_at = ?, objective = ?, demo_url = ?, status = ?, outcome = ?, updated_at = ? WHERE id = ?',
      input.scheduledAt === undefined ? cur.scheduledAt : input.scheduledAt,
      (input.objective ?? cur.objective).trim().slice(0, 2000),
      (input.demoUrl ?? cur.demoUrl).trim(),
      input.status ?? cur.status,
      (input.outcome ?? cur.outcome).trim().slice(0, 4000),
      t,
      cur.id,
    );
    if (input.status === 'done' && cur.status !== 'done') {
      const opp = getOpportunity(db, cur.opportunityId);
      run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'meeting', ?, ?)", opp.companyId, opp.id, `Reunión realizada${input.outcome ? `: ${input.outcome.slice(0, 300)}` : ''}`, t);
    }
    return getMeeting(db, cur.id);
  }
  const opp = getOpportunity(db, input.opportunityId ?? fail(400, 'Indica la oportunidad.'));
  const id = randomUUID();
  run(
    db,
    `INSERT INTO meetings (id, opportunity_id, scheduled_at, objective, demo_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    opp.id,
    input.scheduledAt ?? null,
    (input.objective ?? '').trim().slice(0, 2000),
    (input.demoUrl ?? '').trim(),
    t,
    t,
  );
  return getMeeting(db, id);
}

export function deleteMeeting(db: Db, id: string): void {
  getMeeting(db, id);
  run(db, 'DELETE FROM meetings WHERE id = ?', id);
}

// ---------- Contenido ----------

const money = (cents: number, currency = 'PEN') => new Intl.NumberFormat('es-PE', { style: 'currency', currency }).format(cents / 100);

function activeQuote(db: Db, opportunityId: string): Quote | null {
  return listQuotes(db, opportunityId).find((q) => q.status !== 'rejected') ?? null;
}

/** Lo que de verdad está construido: el README de la demo (si existe). */
function demoFacts(db: Db, projectId: string | null): string {
  if (!projectId) return '';
  try {
    const p = getProject(db, projectId);
    if (!p.path) return '';
    const guard = projectGuard(p);
    for (const name of ['README.md', 'readme.md', 'LEEME.md']) {
      const file = guard.resolve(path.join(p.path, name));
      if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').slice(0, 6000);
    }
  } catch {
    /* sin carpeta accesible */
  }
  return '';
}

/** Preparación honesta sin IA: solo con lo registrado. */
export function basicPrep(db: Db, meeting: Meeting): MeetingPrep {
  const opp = getOpportunity(db, meeting.opportunityId);
  const quote = activeQuote(db, opp.id);
  const insights = listMessages(db, opp.id).flatMap((m) => m.insights.objections ?? []);
  return {
    slides: [
      { title: 'Lo que entendimos', bullets: [opp.need || 'Necesidad por confirmar en la reunión'], speech: 'Confirma con el cliente que entendiste bien su necesidad antes de mostrar nada.' },
      ...(quote?.input.scope ? [{ title: 'Propuesta', bullets: quote.input.scope.split(/\n+/).filter(Boolean).slice(0, 6), speech: 'Explica qué incluye, en palabras simples.' }] : []),
      { title: 'Siguientes pasos', bullets: ['Resolver dudas', 'Confirmar alcance y fechas', 'Aprobación de la propuesta'], speech: 'Acuerda un siguiente paso concreto con fecha.' },
    ],
    qa: insights.map((o) => ({ question: o, answer: 'Prepara tu respuesta con datos reales de tu trabajo.', difficult: true })),
    technical: '',
    clientSummary: `${opp.companyName}. Estado: ${STAGE_LABELS[opp.stage]}.${opp.need ? ` Necesidad: ${opp.need}` : ''}`,
    negotiation: { concessions: [], redLines: quote ? [`No bajar de ${money(Math.min(quote.totals.minimumCents, quote.totals.offeredCents), quote.input.currency)} sin revisar costos.`] : [], tactics: [] },
    risks: [],
  };
}

const PREP_OPEN = '[[PREPARACION]]';
const PREP_CLOSE = '[[/PREPARACION]]';

export function buildPrepPrompt(db: Db, meeting: Meeting): string {
  const opp = getOpportunity(db, meeting.opportunityId);
  const company = getCompany(db, opp.companyId);
  const quote = activeQuote(db, opp.id);
  const facts = demoFacts(db, opp.projectId);
  const convo = listMessages(db, opp.id)
    .filter((m) => m.status !== 'draft')
    .slice(-10)
    .map((m) => `${m.direction === 'in' ? 'CLIENTE' : 'NOSOTROS'}: ${m.body.slice(0, 800)}`)
    .join('\n');
  return [
    'Prepara una reunión comercial. El usuario es principiante: explica todo de forma simple. Responde solo con el JSON pedido.',
    'Reglas: no inventes experiencia, clientes, cifras, testimonios ni resultados. Lo que NO esté en «Lo construido» va con "future": true.',
    'No prometas fechas ni precios fuera de la cotización. No ejecutes comandos ni leas archivos: todo está aquí.',
    `Empresa: ${company.name}${company.industry ? ` (${company.industry})` : ''}${company.city ? `, ${company.city}` : ''}. Oportunidad: ${opp.title}. Necesidad: ${opp.need || 'sin registrar'}.`,
    `Objetivo de la reunión: ${meeting.objective || 'presentar la propuesta y acordar el siguiente paso'}.`,
    quote
      ? `Cotización ${quote.code}: ${money(quote.totals.offeredCents, quote.input.currency)}${quote.input.applyIgv ? ' + IGV' : ''}; mínimo interno ${money(Math.min(quote.totals.minimumCents, quote.totals.offeredCents), quote.input.currency)} (PRIVADO, solo para la estrategia). Alcance: ${quote.input.scope.slice(0, 1500)}. No incluye: ${quote.input.exclusions.slice(0, 500)}. Pago: ${quote.input.paymentTerms}.`
      : 'Sin cotización: no menciones precios.',
    facts ? `Lo construido (README de la demo):\n${facts}` : 'Lo construido: no hay README de la demo; trata toda funcionalidad como propuesta futura.',
    convo ? `Conversación reciente:\n${convo}` : '',
    'Formato EXACTO:',
    PREP_OPEN,
    '{"slides":[{"title":"","bullets":[""],"future":false,"speech":"qué decir en esta diapositiva"}],"qa":[{"question":"","answer":"","difficult":true}],"technical":"explicación técnica sencilla","clientSummary":"","negotiation":{"concessions":[],"redLines":[],"tactics":[]},"risks":[]}',
    PREP_CLOSE,
    'Entre 4 y 8 diapositivas (sin portada ni cierre: se añaden solas), máximo 5 viñetas cortas cada una. Al menos 6 preguntas, incluidas las más difíciles (precio, plazos, mantenimiento, seguridad de datos).',
  ]
    .filter(Boolean)
    .join('\n');
}

const str = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strs = (v: unknown, n = 8, max = 300) => (Array.isArray(v) ? v.map((s) => str(s, max)).filter(Boolean).slice(0, n) : []);

export function parsePrep(text: string): MeetingPrep | null {
  const i = text.indexOf(PREP_OPEN);
  const j = text.indexOf(PREP_CLOSE, i + 1);
  let raw = i >= 0 && j > i ? text.slice(i + PREP_OPEN.length, j) : text;
  raw = raw.replace(/^\s*```(json)?/, '').replace(/```\s*$/, '').trim();
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const j2 = JSON.parse(raw.slice(a, b + 1)) as Record<string, unknown>;
    const neg = (j2['negotiation'] ?? {}) as Record<string, unknown>;
    const slides = (Array.isArray(j2['slides']) ? j2['slides'] : [])
      .map((s: Record<string, unknown>) => ({ title: str(s['title'], 120), bullets: strs(s['bullets'], 6, 200), future: s['future'] === true, speech: str(s['speech'], 1500) }))
      .filter((s) => s.title)
      .slice(0, 10);
    if (!slides.length) return null;
    return {
      slides,
      qa: (Array.isArray(j2['qa']) ? j2['qa'] : [])
        .map((q: Record<string, unknown>) => ({ question: str(q['question'], 400), answer: str(q['answer'], 1500), difficult: q['difficult'] === true }))
        .filter((q) => q.question)
        .slice(0, 20),
      technical: str(j2['technical'], 4000),
      clientSummary: str(j2['clientSummary'], 2000),
      negotiation: { concessions: strs(neg['concessions']), redLines: strs(neg['redLines']), tactics: strs(neg['tactics']) },
      risks: strs(j2['risks']),
    };
  } catch {
    return null;
  }
}

export async function prepareWithAi(db: Db, runner: AgentRunner, meetingId: string, cwd: string): Promise<Meeting> {
  if (getSetting(db, 'system.emergencyStop')) fail(423, 'La parada de emergencia está activa.');
  const meeting = getMeeting(db, meetingId);
  if (budgetState(db, null).exceeded) fail(429, 'Se alcanzó el presupuesto diario de respuestas de IA.');
  const decision = chooseAgent(db, { content: 'preparar presentación y documento de reunión', projectKind: 'document', hasFolder: false }) ?? fail(503, 'No hay ninguna IA disponible ahora mismo.');
  const agent = decision.agent;
  const runId = randomUUID();
  const started = Date.now();
  run(db, "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at) VALUES (?, NULL, NULL, ?, 'read', 'running', ?)", runId, agent, new Date(started).toISOString());
  const result = await runSafely(runner, { agent, cwd, prompt: buildPrepPrompt(db, meeting), access: 'read', timeoutMs: 300_000, economy: true }, {}, new AbortController().signal);
  const prep = result.ok ? parsePrep(result.text) : null;
  run(
    db,
    'UPDATE agent_runs SET status = ?, error_kind = ?, error = ?, input_tokens = ?, output_tokens = ?, cost_usd_estimated = ?, duration_ms = ?, ended_at = ? WHERE id = ?',
    prep ? 'succeeded' : 'failed',
    result.error?.kind ?? (prep ? null : 'other'),
    result.error?.message.slice(0, 2000) ?? (prep ? null : 'Respuesta sin el formato esperado'),
    result.inputTokens,
    result.outputTokens,
    result.costUsdEstimated,
    Date.now() - started,
    new Date().toISOString(),
    runId,
  );
  if (!result.ok) {
    recordFailure(db, agent, result.error?.kind ?? 'other');
    fail(502, friendlyError(agent, result.error?.kind ?? 'other', result.error?.message ?? ''));
  }
  recordSuccess(db, agent);
  if (!prep) fail(502, 'La IA no devolvió la preparación en el formato esperado. Inténtalo de nuevo.');
  run(db, 'UPDATE meetings SET prep = ?, prep_agent = ?, updated_at = ? WHERE id = ?', JSON.stringify(prep), agent, new Date().toISOString(), meetingId);
  return getMeeting(db, meetingId);
}

// ---------- Paquete de archivos ----------

function slug(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'reunion';
}

export async function buildPackage(db: Db, meetingId: string, options: { capture?: boolean } = {}): Promise<Meeting> {
  const meeting = getMeeting(db, meetingId);
  const opp = getOpportunity(db, meeting.opportunityId);
  if (!opp.projectId) fail(409, 'Crea primero la demo privada de esta oportunidad: el paquete se guarda en su carpeta.');
  const project = getProject(db, opp.projectId!);
  const guard = projectGuard(project);
  const company = getCompany(db, opp.companyId);
  const quote = activeQuote(db, opp.id);
  const prep = meeting.prep ?? basicPrep(db, meeting);
  const policy = getPolicy(db);
  const seller = policy?.senderBusiness || policy?.senderName || '';
  const day = localDate(new Date(meeting.scheduledAt ?? Date.now()));
  const dir = guard.resolve(path.join(project.path!, 'reuniones', `${day}-${slug(company.name)}`));
  fs.mkdirSync(dir, { recursive: true });
  const dateLabel = new Date(meeting.scheduledAt ?? Date.now()).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' });
  const files: string[] = [];
  const warnings: string[] = [];

  // Captura real de la demo, si está en ejecución.
  let shot: Buffer | null = null;
  if (options.capture !== false && meeting.demoUrl) {
    const file = path.join(dir, 'captura-demo.png');
    try {
      await screenshot(meeting.demoUrl, file);
      shot = fs.readFileSync(file);
      files.push(file);
    } catch {
      warnings.push(`No se pudo capturar ${meeting.demoUrl}: ¿la demo está en ejecución?`);
    }
  }

  // 1. Presentación (para el cliente: sin costos internos).
  const slides: Slide[] = [{ kind: 'title', title: opp.title, subtitle: `${company.name}\n${dateLabel}${seller ? ` · ${seller}` : ''}` }];
  // La diapositiva de inversión la arma el sistema con la cotización real; los datos internos nunca van al cliente.
  const minimum = quote ? money(Math.min(quote.totals.minimumCents, quote.totals.offeredCents), quote.input.currency) : null;
  // La IA puede escribir el importe con espacio normal o duro. Si se ofrece justo el mínimo, el precio sí es público.
  const plain = (t: string) => t.replace(/\s/g, ' ');
  const secret = quote && quote.totals.minimumCents < quote.totals.offeredCents ? plain(minimum!) : null;
  const internal = (t: string) => /m[ií]nimo|costo interno|margen/i.test(t) || (secret !== null && plain(t).includes(secret));
  const clientSlides = prep.slides.filter((s) => !(quote && /inversi[oó]n|precio|cotizaci[oó]n|presupuesto/i.test(s.title)));
  for (const s of clientSlides) {
    const bullets = s.bullets.filter((b) => !internal(b));
    slides.push({ kind: 'content', title: s.title, bullets, ...(s.future ? { badge: 'PROPUESTA FUTURA — aún no construido' } : {}) });
  }
  if (shot) slides.push({ kind: 'image', title: 'Demo en funcionamiento', image: shot, bullets: ['Captura real de la demo privada'] });
  if (quote) {
    slides.push({
      kind: 'content',
      title: 'Inversión',
      bullets: [
        `${money(quote.totals.offeredCents, quote.input.currency)}${quote.input.applyIgv ? ` + IGV (${money(quote.totals.igvCents, quote.input.currency)})` : ' (no incluye IGV)'}`,
        ...(quote.input.maintenanceMonthlyCents ? [`Mantenimiento opcional: ${money(quote.input.maintenanceMonthlyCents, quote.input.currency)} al mes`] : []),
        quote.input.paymentTerms,
        `Propuesta ${quote.code}, válida ${quote.input.validDays} días`,
      ].filter(Boolean),
    });
  }
  slides.push({ kind: 'section', title: 'Gracias', subtitle: '¿Preguntas?' });
  const pptx = path.join(dir, 'presentacion.pptx');
  fs.writeFileSync(pptx, buildPptx(slides, { title: opp.title, author: policy?.senderName ?? '', footer: `${seller ? `${seller} · ` : ''}${company.name}` }));
  files.push(pptx);

  // 2. Guion por diapositiva + preguntas y respuestas.
  const script: DocBlock[] = [{ type: 'title', text: `Guion: ${opp.title}` }, { type: 'p', text: `${company.name} · ${dateLabel}`, muted: true }];
  if (meeting.objective) script.push({ type: 'p', text: `Objetivo: ${meeting.objective}`, bold: true });
  script.push({ type: 'h1', text: 'Diapositiva 1 · Portada' }, { type: 'p', text: 'Saluda, preséntate y confirma cuánto tiempo tienen. Pregunta qué esperan de la reunión.' });
  clientSlides.forEach((s, i) => {
    script.push({ type: 'h1', text: `Diapositiva ${i + 2} · ${s.title}${s.future ? ' (propuesta futura)' : ''}` });
    if (s.bullets.length) script.push({ type: 'bullets', items: s.bullets });
    script.push({ type: 'p', text: s.speech || 'Explícalo con tus palabras y pregunta si tiene sentido para ellos.' });
    if (s.future) script.push({ type: 'p', text: 'Aclara que esto aún no está construido: es una propuesta.', muted: true });
  });
  if (prep.qa.length) {
    script.push({ type: 'h1', text: 'Preguntas probables' });
    for (const q of prep.qa) script.push({ type: 'h2', text: `${q.difficult ? '⚠ ' : ''}${q.question}` }, { type: 'p', text: q.answer });
  }
  const guion = path.join(dir, 'guion.docx');
  fs.writeFileSync(guion, buildDocx(script, { title: `Guion ${opp.title}`, author: policy?.senderName ?? '' }));
  files.push(guion);

  // 3. Cotización PDF (la misma propuesta que se descarga, sin costos internos).
  if (quote) {
    const pdf = path.join(dir, `cotizacion-${quote.code}.pdf`);
    try {
      await htmlToPdf(proposalHtml(db, quote.id, seller).html, pdf);
      files.push(pdf);
    } catch (e) {
      warnings.push(`No se generó el PDF: ${(e as Error).message}`);
    }
  }

  // 4. Preparación PRIVADA (no compartir).
  const priv: DocBlock[] = [
    { type: 'title', text: 'Preparación privada' },
    { type: 'p', text: 'NO COMPARTIR CON EL CLIENTE: contiene tu estrategia y tu precio mínimo.', bold: true },
    { type: 'h1', text: 'Resumen del cliente' },
    { type: 'p', text: prep.clientSummary || `${company.name}.` },
  ];
  if (prep.technical) priv.push({ type: 'h1', text: 'Explicación técnica (a tu nivel)' }, { type: 'p', text: prep.technical });
  if (quote) {
    priv.push(
      { type: 'h1', text: 'Números internos' },
      {
        type: 'table',
        header: ['Concepto', 'Importe'],
        rows: [
          ['Costo estimado', money(quote.totals.costCents, quote.input.currency)],
          ['Mínimo autorizado', money(Math.min(quote.totals.minimumCents, quote.totals.offeredCents), quote.input.currency)],
          ['Recomendado', money(quote.totals.recommendedCents, quote.input.currency)],
          ['Ofrecido', money(quote.totals.offeredCents, quote.input.currency)],
          ['Beneficio estimado', money(quote.totals.profitCents, quote.input.currency)],
        ],
      },
    );
  }
  priv.push({ type: 'h1', text: 'Estrategia de negociación' });
  if (prep.negotiation.redLines.length) priv.push({ type: 'h2', text: 'Límites (no cruzar)' }, { type: 'bullets', items: prep.negotiation.redLines });
  if (prep.negotiation.concessions.length) priv.push({ type: 'h2', text: 'Concesiones posibles (a cambio de algo)' }, { type: 'bullets', items: prep.negotiation.concessions });
  if (prep.negotiation.tactics.length) priv.push({ type: 'h2', text: 'Cómo conducir la conversación' }, { type: 'bullets', items: prep.negotiation.tactics });
  if (prep.risks.length) priv.push({ type: 'h1', text: 'Riesgos' }, { type: 'bullets', items: prep.risks });
  const difficult = prep.qa.filter((q) => q.difficult);
  if (difficult.length) {
    priv.push({ type: 'h1', text: 'Preguntas difíciles' });
    for (const q of difficult) priv.push({ type: 'h2', text: q.question }, { type: 'p', text: q.answer });
  }
  const privFile = path.join(dir, 'preparacion-PRIVADA.docx');
  fs.writeFileSync(privFile, buildDocx(priv, { title: 'Preparación privada', author: policy?.senderName ?? '' }));
  files.push(privFile);

  run(db, 'UPDATE meetings SET package_dir = ?, files = ?, updated_at = ? WHERE id = ?', dir, JSON.stringify(files.map((f) => path.basename(f))), new Date().toISOString(), meetingId);
  run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'meeting', ?, ?)", opp.companyId, opp.id, `Paquete de reunión generado (${files.length} archivos)`, new Date().toISOString());
  audit(db, { actor: 'usuario', action: 'meeting.package', target: meetingId, outcome: 'ok', details: { files: files.length, warnings } });
  const result = getMeeting(db, meetingId);
  return Object.assign(result, { warnings });
}

// ---------- Ensayo con la IA como cliente (§48) ----------

export interface RehearsalTurn {
  role: 'client' | 'me';
  text: string;
}

export async function rehearse(db: Db, runner: AgentRunner, meetingId: string, history: RehearsalTurn[], cwd: string): Promise<{ reply: string; feedback: string; agent: string }> {
  if (getSetting(db, 'system.emergencyStop')) fail(423, 'La parada de emergencia está activa.');
  if (budgetState(db, null).exceeded) fail(429, 'Se alcanzó el presupuesto diario de respuestas de IA.');
  const meeting = getMeeting(db, meetingId);
  const opp = getOpportunity(db, meeting.opportunityId);
  const company = getCompany(db, opp.companyId);
  const quote = activeQuote(db, opp.id);
  const decision = chooseAgent(db, { content: 'ensayo de conversación', projectKind: 'general', hasFolder: false }) ?? fail(503, 'No hay ninguna IA disponible ahora mismo.');
  const transcript = history
    .slice(-16)
    .map((t) => `${t.role === 'client' ? 'CLIENTE' : 'YO'}: ${t.text.slice(0, 1200)}`)
    .join('\n');
  const prompt = [
    `Ensayo de reunión. Actúa como el representante de ${company.name}${company.industry ? ` (${company.industry})` : ''}, un cliente realista y algo exigente pero educado.`,
    `Contexto: ${opp.title}. Necesidad: ${opp.need || 'por descubrir'}. ${quote ? `Te ofrecieron ${money(quote.totals.offeredCents, quote.input.currency)}${quote.input.applyIgv ? ' + IGV' : ''}.` : 'Aún no hay precio.'}`,
    'Haz UNA pregunta u objeción a la vez (precio, plazos, mantenimiento, confianza, seguridad de datos, comparación con otros). No inventes datos del vendedor.',
    'Después, como coach, da una retroalimentación breve (máx. 2 frases) sobre la última respuesta de YO: qué estuvo bien y qué mejorar. Si aún no respondió, deja la retroalimentación vacía.',
    'No ejecutes comandos ni leas archivos.',
    transcript ? `Conversación:\n${transcript}` : 'Empieza tú con la primera pregunta.',
    'Formato EXACTO:\n[[CLIENTE]]tu siguiente intervención[[/CLIENTE]]\n[[COACH]]retroalimentación[[/COACH]]',
  ].join('\n');
  const runId = randomUUID();
  const started = Date.now();
  run(db, "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at) VALUES (?, NULL, NULL, ?, 'read', 'running', ?)", runId, decision.agent, new Date(started).toISOString());
  const result = await runSafely(runner, { agent: decision.agent, cwd, prompt, access: 'read', timeoutMs: 120_000, economy: true }, {}, new AbortController().signal);
  run(db, 'UPDATE agent_runs SET status = ?, error_kind = ?, input_tokens = ?, output_tokens = ?, duration_ms = ?, ended_at = ? WHERE id = ?', result.ok ? 'succeeded' : 'failed', result.error?.kind ?? null, result.inputTokens, result.outputTokens, Date.now() - started, new Date().toISOString(), runId);
  if (!result.ok) {
    recordFailure(db, decision.agent, result.error?.kind ?? 'other');
    fail(502, friendlyError(decision.agent, result.error?.kind ?? 'other', result.error?.message ?? ''));
  }
  recordSuccess(db, decision.agent);
  const pick = (tag: string) => {
    const m = new RegExp(`\\[\\[${tag}\\]\\]([\\s\\S]*?)\\[\\[/${tag}\\]\\]`).exec(result.text);
    return m ? m[1]!.trim() : '';
  };
  const reply = pick('CLIENTE') || result.text.trim().slice(0, 2000);
  return { reply: reply.slice(0, 2000), feedback: pick('COACH').slice(0, 1000), agent: decision.agent };
}
