import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { saveBusiness, saveCompany, saveContact, saveOpportunity, listActivities } from '../app/business/crm.ts';
import { createDemoProject, proposalHtml, saveProposalToProject } from '../app/business/flow.ts';
import { computeQuote, defaultQuoteInput, deleteQuote, listQuotes, saveQuote, setQuoteStatus, splitCents, type QuoteInput } from '../app/business/quotes.ts';
import { getRow } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { ProjectError } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const rejects = (fn: () => unknown, status: number, re?: RegExp) => assert.throws(fn, (e: unknown) => e instanceof ProjectError && e.statusCode === status && (!re || re.test(e.message)));

const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  ...defaultQuoteInput(),
  items: [{ description: 'Desarrollo', hours: 10 }],
  hourlyCostCents: 2_000, // S/ 20 la hora
  directCosts: [{ description: 'Dominio .pe (1 año)', cents: 10_000 }],
  ...over,
});

function setup() {
  const dir = makeTempDir('quotes');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const business = saveBusiness(db, { name: 'Agencia web' });
  const company = saveCompany(db, { name: 'Clínica <Sonrisa>', businessId: business.id });
  const opp = saveOpportunity(db, { companyId: company.id, businessId: business.id, title: 'Web con reservas', need: 'No tienen web ni reservas en línea.' });
  return { db, dir, business, company, opp };
}

test('motor de precios: costo, contingencia, margen, mínimo, IGV y beneficio en céntimos (§47)', () => {
  const t = computeQuote(input());
  assert.equal(t.laborCents, 20_000);
  assert.equal(t.costCents, 30_000);
  assert.equal(t.contingencyCents, 4_500); // 15 %
  assert.equal(t.minimumCents, 34_500);
  assert.equal(t.recommendedCents, 44_850); // (30 000 + 4 500) × 1,30
  assert.equal(t.offeredCents, 44_850);
  assert.equal(t.profitCents, 14_850);
  assert.equal(t.needsApproval, false);
  const igv = computeQuote(input({ applyIgv: true, offeredCents: 100_000 }));
  assert.equal(igv.igvCents, 18_000);
  assert.equal(igv.totalCents, 118_000);
  assert.equal(igv.discountVsRecommendedPct, -123); // por encima del recomendado
  const low = computeQuote(input({ offeredCents: 30_000 }));
  assert.equal(low.needsApproval, true);
  assert.equal(low.profitCents, 0);
});

test('propuesta: las partidas siempre suman el total ofrecido', () => {
  assert.deepEqual(splitCents(10000, [1, 1, 1]), [3333, 3334, 3333]);
  assert.deepEqual(splitCents(100, [0, 0]), [50, 50]);
  for (const total of [1, 99999, 123457]) assert.equal(splitCents(total, [6, 24, 6.5, 0]).reduce((s, n) => s + n, 0), total);
});

test('validación: sin costo por hora o con partidas vacías no se cotiza', () => {
  const { db, opp } = setup();
  rejects(() => saveQuote(db, opp.id, input({ hourlyCostCents: 0 })), 400, /costo interno/);
  rejects(() => saveQuote(db, opp.id, input({ items: [] })), 400);
  rejects(() => saveQuote(db, opp.id, input({ items: [{ description: ' ', hours: 2 }] })), 400);
  rejects(() => saveQuote(db, '00000000-0000-4000-8000-000000000000', input()), 404);
  db.close();
});

test('precio bajo el mínimo exige aprobación; enviar exige contacto con consentimiento (§45, §47)', () => {
  const { db, opp, company } = setup();
  const q = saveQuote(db, opp.id, input({ offeredCents: 20_000 }));
  assert.match(q.code, /^COT-\d{4}-0001$/);
  assert.equal(q.status, 'draft');
  rejects(() => setQuoteStatus(db, q.id, 'sent'), 409, /mínimo/);
  setQuoteStatus(db, q.id, 'approved');
  rejects(() => setQuoteStatus(db, q.id, 'sent'), 409, /consentimiento/);
  saveContact(db, { companyId: company.id, name: 'Ana Pérez', consentStatus: 'granted', consentBasis: 'Pidió información por formulario, 05/12/2026' });
  assert.equal(setQuoteStatus(db, q.id, 'sent').status, 'sent');
  rejects(() => saveQuote(db, opp.id, input(), q.id), 409);
  rejects(() => deleteQuote(db, q.id), 409);
  assert.ok(getRow(db, "SELECT 1 FROM audit_log WHERE action = 'quote.approve'"));
  assert.ok(listActivities(db, { opportunityId: opp.id }).some((a) => a.summary.includes('enviada')));
  db.close();
});

test('editar una cotización aprobada la devuelve a borrador; numeración correlativa', () => {
  const { db, opp } = setup();
  const a = saveQuote(db, opp.id, input());
  setQuoteStatus(db, a.id, 'approved');
  assert.equal(saveQuote(db, opp.id, input({ marginPct: 40 }), a.id).status, 'draft');
  const b = saveQuote(db, opp.id, input());
  assert.match(b.code, /-0002$/);
  assert.equal(listQuotes(db, opp.id).length, 2);
  deleteQuote(db, a.id);
  assert.equal(listQuotes(db, opp.id).length, 1);
  assert.match(saveQuote(db, opp.id, input()).code, /-0003$/, 'borrar una anterior no repite el código');
  db.close();
});

test('los estados siguen su orden: sin enviar no se acepta y lo aceptado no vuelve atrás', () => {
  const { db, opp, company } = setup();
  saveContact(db, { companyId: company.id, name: 'Ana Pérez', consentStatus: 'granted', consentBasis: 'Formulario web' });
  const q = saveQuote(db, opp.id, input({ offeredCents: 20_000 }));
  rejects(() => setQuoteStatus(db, q.id, 'accepted'), 409, /en borrador no puede pasar a aceptada/);
  setQuoteStatus(db, q.id, 'approved');
  setQuoteStatus(db, q.id, 'sent');
  rejects(() => setQuoteStatus(db, q.id, 'approved'), 409);
  setQuoteStatus(db, q.id, 'accepted');
  rejects(() => setQuoteStatus(db, q.id, 'draft'), 409);
  rejects(() => deleteQuote(db, q.id), 409);
  db.close();
});

test('demo privada: crea proyecto con carpeta, lo vincula al negocio y a la oportunidad', () => {
  const { db, opp, business } = setup();
  const p = createDemoProject(db, opp.id);
  assert.ok(p.path && fs.existsSync(p.path));
  assert.match(p.instructions, /PRIVADA/);
  assert.equal(getRow<{ business_id: string }>(db, 'SELECT business_id FROM projects WHERE id = ?', p.id)?.business_id, business.id);
  assert.equal(getRow<{ project_id: string }>(db, 'SELECT project_id FROM opportunities WHERE id = ?', opp.id)?.project_id, p.id);
  rejects(() => createDemoProject(db, opp.id), 409);
  db.close();
});

test('propuesta: escapa HTML, oculta costos internos y se guarda en el proyecto', () => {
  const { db, opp } = setup();
  const q = saveQuote(db, opp.id, input({ applyIgv: true, scope: 'Web de 5 páginas <script>alert(1)</script>' }));
  const { html, fileName } = proposalHtml(db, q.id);
  assert.match(fileName, /^COT-\d{4}-0001-Clinica-Sonrisa\.html$/);
  assert.ok(html.includes('Clínica &lt;Sonrisa&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('IGV (18 %)'));
  for (const secret of ['Dominio', 'margen', 'mínimo', 'costo']) assert.ok(!html.toLowerCase().includes(secret.toLowerCase()), `no debe mostrar ${secret}`);
  rejects(() => saveProposalToProject(db, q.id), 409, /demo/);
  createDemoProject(db, opp.id);
  const file = saveProposalToProject(db, q.id);
  assert.ok(fs.existsSync(file) && file.includes(`${path.sep}propuestas${path.sep}`));
  db.close();
});
