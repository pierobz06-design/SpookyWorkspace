import fs from 'node:fs';
import { applyTemplate, SOLUTION_TEMPLATES, templateInstructions, type SolutionTemplate } from './templates.ts';
import path from 'node:path';
import { run, transaction, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { createProject, getProject, projectGuard, ProjectError, type Project } from '../workspace/projects.ts';
import { getCompany, getOpportunity } from './crm.ts';
import { getQuote, splitCents, type Quote } from './quotes.ts';

/**
 * Primer flujo comercial (§41, §42, §46, §47):
 * empresa autorizada → oportunidad → demo privada (proyecto con carpeta) → pruebas → cotización → propuesta.
 * La demo es PRIVADA: nunca se publica ni se envía sin aprobación (§46).
 */

export function createDemoProject(db: Db, opportunityId: string, template: SolutionTemplate = 'none'): Project {
  if (!(template in SOLUTION_TEMPLATES)) throw new ProjectError(400, 'Plantilla no válida.');
  const opp = getOpportunity(db, opportunityId);
  if (opp.projectId) throw new ProjectError(409, 'Esta oportunidad ya tiene un proyecto vinculado.');
  const company = getCompany(db, opp.companyId);
  const instructions = [
    `Demo PRIVADA para la oportunidad «${opp.title}» de ${company.name}.`,
    opp.need ? `Necesidad detectada: ${opp.need}` : '',
    'Reglas: no publiques, no despliegues y no envíes nada a terceros. No uses datos personales reales del cliente:',
    'usa textos de relleno claramente marcados como provisionales. Prioriza una solución simple, rápida de mostrar y fácil de mantener.',
    'Al terminar, deja un README con cómo ejecutar la demo y una lista de pruebas realizadas.',
    templateInstructions(template),
  ]
    .filter(Boolean)
    .join('\n');
  const project = createProject(db, {
    name: `Demo ${company.name} - ${opp.title}`.slice(0, 120),
    kind: 'software',
    description: `Demo privada vinculada a la oportunidad «${opp.title}».`,
    instructions,
    createFolder: true,
  });
  if (project.path) applyTemplate(project.path, template, { company: company.name, opportunity: opp.title, need: opp.need });
  const t = new Date().toISOString();
  transaction(db, () => {
    run(db, 'UPDATE projects SET business_id = ? WHERE id = ?', opp.businessId, project.id);
    run(db, 'UPDATE opportunities SET project_id = ?, updated_at = ? WHERE id = ?', project.id, t, opp.id);
    run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'note', ?, ?)", opp.companyId, opp.id, `Demo privada creada: ${project.name}`, t);
    audit(db, { actor: 'usuario', action: 'crm.demo.create', target: opp.id, outcome: 'ok', details: { project: project.id } });
  });
  return getProject(db, project.id);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (cents: number, currency: string) => new Intl.NumberFormat('es-PE', { style: 'currency', currency }).format(cents / 100);
const para = (s: string) =>
  esc(s)
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');

/**
 * Documento de propuesta para el cliente (HTML autocontenido, listo para imprimir a PDF).
 * Solo muestra lo que el cliente debe ver: alcance, partidas, precio, condiciones.
 * Nunca incluye costos internos, margen ni el precio mínimo.
 */
export function proposalHtml(db: Db, quoteId: string, seller = ''): { html: string; quote: Quote; fileName: string } {
  const quote = getQuote(db, quoteId);
  const opp = getOpportunity(db, quote.opportunityId);
  const company = getCompany(db, opp.companyId);
  const { input: q, totals } = quote;
  const cur = q.currency;
  const issued = new Date(quote.createdAt);
  const validUntil = new Date(issued.getTime() + q.validDays * 86_400_000);
  const date = (d: Date) => d.toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' });
  const amounts = splitCents(totals.offeredCents, q.items.map((i) => i.hours));
  const rows = q.items
    .map((i, n) => `<tr><td>${esc(i.description)}</td><td class="n">${money(amounts[n]!, cur)}</td></tr>`)
    .join('');
  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>Propuesta ${esc(quote.code)} · ${esc(company.name)}</title>
<style>
body{font:15px/1.55 -apple-system,"Segoe UI",system-ui,sans-serif;color:#1d1d1f;max-width:760px;margin:40px auto;padding:0 28px}
h1{font-size:28px;letter-spacing:-.02em;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}
.muted{color:#6e6e73}.box{background:#f5f5f7;border-radius:12px;padding:14px 18px}
table{width:100%;border-collapse:collapse;margin-top:6px}td,th{padding:9px 4px;border-bottom:1px solid #e5e5ea;text-align:left}
.n{text-align:right;white-space:nowrap}tfoot td{font-weight:600;border-bottom:0}
@media print{body{margin:0}}
</style></head><body>
<p class="muted">${esc(quote.code)} · ${date(issued)}</p>
<h1>Propuesta: ${esc(opp.title)}</h1>
<p>Para <strong>${esc(company.name)}</strong>${seller ? ` · De ${esc(seller)}` : ''}</p>
${opp.need ? `<h2>Necesidad</h2>${para(opp.need)}` : ''}
${q.scope ? `<h2>Alcance</h2>${para(q.scope)}` : ''}
<h2>Detalle</h2>
<table><tbody>${rows}</tbody><tfoot>
<tr><td>Subtotal</td><td class="n">${money(totals.offeredCents, cur)}</td></tr>
${q.applyIgv ? `<tr><td>IGV (18 %)</td><td class="n">${money(totals.igvCents, cur)}</td></tr>` : ''}
<tr><td>Total${q.applyIgv ? '' : ' (no incluye IGV)'}</td><td class="n">${money(totals.totalCents, cur)}</td></tr>
</tfoot></table>
${q.maintenanceMonthlyCents ? `<p>Mantenimiento opcional: <strong>${money(q.maintenanceMonthlyCents, cur)} al mes</strong>.</p>` : ''}
${q.exclusions ? `<h2>No incluye</h2>${para(q.exclusions)}` : ''}
${q.paymentTerms ? `<h2>Forma de pago</h2>${para(q.paymentTerms)}` : ''}
<p class="box">Propuesta válida hasta el ${date(validUntil)}.</p>
</body></html>`;
  const slug = company.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'cliente';
  return { html, quote, fileName: `${quote.code}-${slug}.html` };
}

/** Guarda la propuesta dentro de la carpeta del proyecto vinculado (subcarpeta propuestas/). */
export function saveProposalToProject(db: Db, quoteId: string, seller = ''): string {
  const { html, quote, fileName } = proposalHtml(db, quoteId, seller);
  const opp = getOpportunity(db, quote.opportunityId);
  if (!opp.projectId) throw new ProjectError(409, 'La oportunidad no tiene un proyecto vinculado: crea primero la demo o descarga la propuesta.');
  const project = getProject(db, opp.projectId);
  if (!project.path) throw new ProjectError(409, 'El proyecto vinculado no tiene carpeta.');
  const target = projectGuard(project).resolve(path.join(project.path, 'propuestas', fileName));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html, 'utf8');
  run(db, "INSERT INTO crm_activities (company_id, opportunity_id, type, summary, created_at) VALUES (?, ?, 'proposal', ?, ?)", opp.companyId, opp.id, `Propuesta ${quote.code} guardada en el proyecto`, new Date().toISOString());
  return target;
}
